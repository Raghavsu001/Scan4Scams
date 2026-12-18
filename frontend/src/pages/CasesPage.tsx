import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Search, UserCheck } from 'lucide-react';
import { ApiError } from '@/api/client';
import { casesApi } from '@/api/endpoints';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { CaseListItem, CaseStatus } from '@/types/api';
import {
  Button,
  Card,
  DataTable,
  Drawer,
  ErrorState,
  Modal,
  MoneyText,
  RiskTierBadge,
  Select,
  Skeleton,
  SlaTimer,
  StatusBadge,
  Textarea,
  type DataColumn,
} from '@/components/ui';
import { formatLocalDateTime } from '@/utils/format';

export function CasesPage() {
  const { user, hasRole } = useAuth();
  const { notifySuccess, notifyError } = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedCaseId, setSelectedCaseId] = useState<number | null>(null);
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [closeNote, setCloseNote] = useState('');
  const [caseNote, setCaseNote] = useState('');

  const canAct = hasRole('ADMIN', 'ANALYST');

  const statusFilter = searchParams.get('status') || '';
  const severityFilter = searchParams.get('severity') || '';
  const search = searchParams.get('search') || '';
  const page = Number(searchParams.get('page') || '1');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['cases', { statusFilter, severityFilter, search, page }],
    queryFn: () =>
      casesApi.list({
        status: statusFilter || undefined,
        severity: severityFilter || undefined,
        search: search || undefined,
        page,
        page_size: 20,
      }),
  });

  const detailQuery = useQuery({
    queryKey: ['case-detail', selectedCaseId],
    queryFn: () => casesApi.detail(selectedCaseId!),
    enabled: selectedCaseId !== null,
  });

  const updateMutation = useMutation({
    mutationFn: (payload: { assigned_to?: number | null; unassign?: boolean; status?: CaseStatus; note?: string }) =>
      casesApi.update(selectedCaseId!, payload),
    onSuccess: async (updated) => {
      notifySuccess(`Case ${updated.case_ref} updated`);
      setCloseModalOpen(false);
      setCloseNote('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['cases'] }),
        queryClient.invalidateQueries({ queryKey: ['case-detail', selectedCaseId] }),
        queryClient.invalidateQueries({ queryKey: ['metrics'] }),
      ]);
    },
    onError: (err) => notifyError(err, 'Unable to update case'),
  });

  const addNoteMutation = useMutation({
    mutationFn: (body: string) => casesApi.addNote(selectedCaseId!, body),
    onSuccess: async () => {
      notifySuccess('Case note added');
      setCaseNote('');
      await queryClient.invalidateQueries({ queryKey: ['case-detail', selectedCaseId] });
    },
    onError: (err) => notifyError(err, 'Unable to add case note'),
  });

  function updateParam(key: string, val: string) {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    if (key !== 'page') next.set('page', '1');
    setSearchParams(next);
  }

  const columns: DataColumn<CaseListItem>[] = [
    {
      key: 'case_ref',
      header: 'Case Ref',
      render: (row) => <span className="font-mono text-xs font-semibold text-ink">{row.case_ref}</span>,
    },
    {
      key: 'customer',
      header: 'Customer',
      render: (row) => (
        <div className="min-w-0 max-w-[180px]">
          <p className="truncate font-medium text-ink" title={row.customer_name}>
            {row.customer_name}
          </p>
          <p className="truncate font-mono text-[11px] text-ink-subtle">{row.customer_code}</p>
        </div>
      ),
    },
    {
      key: 'severity',
      header: 'Severity',
      render: (row) => <RiskTierBadge tier={row.severity} />,
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'sla',
      header: 'SLA',
      render: (row) => (
        <SlaTimer
          dueAt={row.sla_due_at}
          initialRemainingSeconds={row.sla_remaining_seconds}
          initialBreached={row.sla_breached}
          status={row.status}
        />
      ),
    },
    {
      key: 'assignee',
      header: 'Assignee',
      render: (row) => (
        <span className="text-xs text-ink-muted">{row.assignee_name || 'Unassigned'}</span>
      ),
    },
    {
      key: 'txn_count',
      header: 'Txns',
      align: 'right',
      render: (row) => <span className="tabular-money font-medium text-ink">{row.txn_count}</span>,
    },
    {
      key: 'total_amount_paise',
      header: 'Total Exposure',
      align: 'right',
      render: (row) => <MoneyText paise={row.total_amount_paise} />,
    },
  ];

  const apiErr = error instanceof ApiError ? error : null;
  const detail = detailQuery.data;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Cases</h1>
        <p className="mt-0.5 text-sm text-ink-muted">
          Correlated customer alerts automatically grouped within 24-hour SLA windows.
        </p>
      </div>

      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="sm:col-span-2">
            <label htmlFor="case-search" className="mb-1 block text-xs font-medium text-ink">
              Search
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
              <input
                id="case-search"
                type="search"
                value={search}
                onChange={(e) => updateParam('search', e.target.value)}
                placeholder="Case ref, customer name, title…"
                className="w-full rounded-lg border border-line bg-white py-2 pl-9 pr-3 text-sm text-ink"
              />
            </div>
          </div>

          <Select
            label="Status"
            value={statusFilter}
            onChange={(e) => updateParam('status', e.target.value)}
          >
            <option value="">All statuses</option>
            <option value="OPEN">Open</option>
            <option value="IN_REVIEW">In Review</option>
            <option value="CLOSED">Closed</option>
          </Select>

          <Select
            label="Severity"
            value={severityFilter}
            onChange={(e) => updateParam('severity', e.target.value)}
          >
            <option value="">All severities</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
          </Select>
        </div>
      </Card>

      <Card>
        <DataTable
          columns={columns}
          data={data?.items ?? []}
          loading={isLoading}
          error={error ? { message: apiErr?.message ?? 'Failed to load cases.', requestId: apiErr?.requestId } : null}
          onRetry={() => void refetch()}
          onRowClick={(row) => setSelectedCaseId(row.id)}
          page={page}
          pageSize={20}
          total={data?.total ?? 0}
          onPageChange={(p) => updateParam('page', String(p))}
          emptyTitle="No cases found"
          emptyDescription="Cases are automatically generated when transactions score MEDIUM or higher."
        />
      </Card>

      <Drawer
        open={selectedCaseId !== null}
        onClose={() => setSelectedCaseId(null)}
        title={detail ? `${detail.case_ref} · ${detail.customer_name}` : 'Case Details'}
        subtitle={
          detail ? (
            <div className="flex flex-wrap items-center gap-2">
              <RiskTierBadge tier={detail.severity} />
              <StatusBadge status={detail.status} />
              <SlaTimer
                dueAt={detail.sla_due_at}
                initialRemainingSeconds={detail.sla_remaining_seconds}
                initialBreached={detail.sla_breached}
                status={detail.status}
              />
            </div>
          ) : undefined
        }
        footer={
          canAct && detail ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                variant="secondary"
                size="sm"
                loading={updateMutation.isPending}
                onClick={() => updateMutation.mutate({ assigned_to: user?.id })}
              >
                <UserCheck className="h-4 w-4" />
                {detail.assigned_to === user?.id ? 'Assigned to you' : 'Assign to me'}
              </Button>
              <div className="flex items-center gap-2">
                {detail.status === 'OPEN' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={updateMutation.isPending}
                    onClick={() => updateMutation.mutate({ status: 'IN_REVIEW' })}
                  >
                    Mark In Review
                  </Button>
                )}
                {detail.status !== 'CLOSED' && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setCloseNote('');
                      setCloseModalOpen(true);
                    }}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Close Case
                  </Button>
                )}
              </div>
            </div>
          ) : undefined
        }
      >
        {detailQuery.isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : detailQuery.error ? (
          <ErrorState
            message={detailQuery.error instanceof ApiError ? detailQuery.error.message : 'Failed to load case.'}
            onRetry={() => void detailQuery.refetch()}
          />
        ) : detail ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-3 rounded-card border border-line bg-slate-50 p-4 text-xs sm:grid-cols-2">
              <div className="min-w-0">
                <span className="text-ink-muted">Total Exposure</span>
                <p className="mt-0.5 truncate text-lg font-bold text-ink">
                  <MoneyText paise={detail.total_amount_paise} />
                </p>
              </div>
              <div className="min-w-0">
                <span className="text-ink-muted">Customer Baseline Avg</span>
                <p className="mt-0.5 truncate text-lg font-bold text-ink">
                  <MoneyText paise={detail.customer.avg_txn_paise} />
                </p>
              </div>
              <div className="min-w-0">
                <span className="text-ink-muted">Opened At</span>
                <p className="mt-0.5 break-words font-medium text-ink">{formatLocalDateTime(detail.opened_at)}</p>
              </div>
              <div className="min-w-0">
                <span className="text-ink-muted">Assignee</span>
                <p className="mt-0.5 break-words font-medium text-ink">{detail.assignee_name || 'Unassigned'}</p>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Linked Transactions ({detail.transactions.length})
              </h3>
              <div className="mt-2 divide-y divide-line rounded-lg border border-line">
                {detail.transactions.map((t) => (
                  <div key={t.id} className="flex items-center justify-between gap-3 px-3.5 py-3 text-xs">
                    <div className="min-w-0">
                      <p className="font-mono font-semibold text-ink">{t.txn_ref}</p>
                      <p className="truncate text-ink-muted">
                        {t.merchant_name} ({t.merchant_category}) · {t.city}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <MoneyText paise={t.amount_paise} />
                      <RiskTierBadge tier={t.risk_tier} />
                      <StatusBadge status={t.status} />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Case Investigation Notes
              </h3>
              {canAct && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!caseNote.trim()) return;
                    addNoteMutation.mutate(caseNote.trim());
                  }}
                  className="mt-2 space-y-2"
                >
                  <Textarea
                    rows={3}
                    placeholder="Record case findings or customer contact outcome…"
                    value={caseNote}
                    onChange={(e) => setCaseNote(e.target.value)}
                  />
                  <Button type="submit" size="sm" disabled={!caseNote.trim()} loading={addNoteMutation.isPending}>
                    Add Note
                  </Button>
                </form>
              )}
              <div className="mt-3 space-y-2">
                {detail.notes.length === 0 ? (
                  <p className="text-xs text-ink-subtle">No notes on this case yet.</p>
                ) : (
                  detail.notes.map((n) => (
                    <div key={n.id} className="rounded-lg border border-line bg-slate-50 p-3 text-xs">
                      <div className="flex justify-between">
                        <span className="font-semibold text-ink">{n.author_name}</span>
                        <span className="text-ink-subtle">{formatLocalDateTime(n.created_at)}</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-ink-muted">{n.body}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : null}
      </Drawer>

      <Modal
        open={closeModalOpen}
        onClose={() => setCloseModalOpen(false)}
        title="Close Risk Case"
        description="Provide a closing resolution summary (minimum 10 characters)."
        footer={
          <>
            <Button variant="secondary" onClick={() => setCloseModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={closeNote.trim().length < 10}
              loading={updateMutation.isPending}
              onClick={() => updateMutation.mutate({ status: 'CLOSED', note: closeNote.trim() })}
            >
              Confirm Close
            </Button>
          </>
        }
      >
        <Textarea
          label="Resolution summary"
          rows={4}
          value={closeNote}
          onChange={(e) => setCloseNote(e.target.value)}
          placeholder="Document final determination and any actions taken…"
          error={
            closeNote.trim().length > 0 && closeNote.trim().length < 10
              ? `${10 - closeNote.trim().length} more character(s) required.`
              : undefined
          }
        />
      </Modal>
    </div>
  );
}
