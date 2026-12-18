import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, PlusCircle, RotateCcw, Search, X } from 'lucide-react';
import { ApiError } from '@/api/client';
import { exportApi, transactionsApi, type TransactionFilters } from '@/api/endpoints';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { TransactionListItem } from '@/types/api';
import {
  Button,
  Card,
  ConfirmModal,
  DataTable,
  Input,
  MoneyText,
  RiskTierBadge,
  Select,
  SlaTimer,
  StatusBadge,
  type DataColumn,
} from '@/components/ui';
import { formatLocalDateTime } from '@/utils/format';
import { TransactionDetailDrawer } from '@/components/transactions/TransactionDetailDrawer';
import { IngestTransactionModal } from '@/components/transactions/IngestTransactionModal';

export function ReviewQueuePage() {
  const { hasRole } = useAuth();
  const { notifySuccess, notifyError } = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedTxnId, setSelectedTxnId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [exporting, setExporting] = useState(false);
  const [ingestOpen, setIngestOpen] = useState(false);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);

  const canAct = hasRole('ADMIN', 'ANALYST');

  const filters: TransactionFilters = useMemo(() => {
    const minRupees = searchParams.get('min_rupees');
    const maxRupees = searchParams.get('max_rupees');
    const minPaise =
      minRupees && !Number.isNaN(Number(minRupees)) ? Math.round(Number(minRupees) * 100) : undefined;
    const maxPaise =
      maxRupees && !Number.isNaN(Number(maxRupees)) ? Math.round(Number(maxRupees) * 100) : undefined;
    return {
      status: searchParams.get('status') || undefined,
      risk_tier: searchParams.get('risk_tier') || undefined,
      date_from: searchParams.get('date_from') || undefined,
      date_to: searchParams.get('date_to') || undefined,
      min_amount_paise: minPaise,
      max_amount_paise: maxPaise,
      search: searchParams.get('search') || undefined,
      sort_by: searchParams.get('sort_by') || 'txn_time',
      sort_dir: (searchParams.get('sort_dir') as 'asc' | 'desc') || 'desc',
      page: Number(searchParams.get('page') || '1'),
      page_size: 20,
    };
  }, [searchParams]);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['transactions', filters],
    queryFn: () => transactionsApi.list(filters),
  });

  const rows = data?.items ?? [];
  const actionableRows = rows.filter((r) => r.status === 'PENDING' || r.status === 'ON_HOLD');
  const allActionableSelected =
    actionableRows.length > 0 && actionableRows.every((r) => selectedIds.includes(r.id));

  const bulkApproveMutation = useMutation({
    mutationFn: async (ids: number[]) => {
      const results = await Promise.allSettled(
        ids.map((id) =>
          transactionsApi.decide(id, 'APPROVED', 'Bulk approved by analyst after queue review.'),
        ),
      );
      const succeeded = results.filter((r) => r.status === 'fulfilled').length;
      const failed = results.length - succeeded;
      return { succeeded, failed };
    },
    onSuccess: async ({ succeeded, failed }) => {
      setBulkConfirmOpen(false);
      setSelectedIds([]);
      if (succeeded > 0) {
        notifySuccess(
          `Approved ${succeeded} transaction${succeeded === 1 ? '' : 's'}`,
          failed > 0 ? `${failed} could not be updated (already finalized).` : 'All selected items persisted and audited.',
        );
      } else {
        notifyError(new Error('None of the selected transactions could be approved.'), 'Bulk approve failed');
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['transactions'] }),
        queryClient.invalidateQueries({ queryKey: ['metrics'] }),
        queryClient.invalidateQueries({ queryKey: ['cases'] }),
      ]);
    },
    onError: (err) => notifyError(err, 'Bulk approve failed'),
  });

  function updateParam(key: string, value: string) {
    const next = new URLSearchParams(searchParams);
    if (value) {
      next.set(key, value);
    } else {
      next.delete(key);
    }
    if (key !== 'page') {
      next.set('page', '1');
    }
    setSearchParams(next);
    setSelectedIds([]);
  }

  function handleSort(colKey: string) {
    const next = new URLSearchParams(searchParams);
    const currentBy = next.get('sort_by') || 'txn_time';
    const currentDir = next.get('sort_dir') || 'desc';
    if (currentBy === colKey) {
      next.set('sort_dir', currentDir === 'asc' ? 'desc' : 'asc');
    } else {
      next.set('sort_by', colKey);
      next.set('sort_dir', 'desc');
    }
    setSearchParams(next);
  }

  function handleResetFilters() {
    setSearchParams(new URLSearchParams());
    setSelectedIds([]);
  }

  async function handleExportCsv() {
    setExporting(true);
    try {
      await exportApi.downloadTransactionsCsv(filters);
      notifySuccess('CSV export downloaded', 'Filtered transactions exported securely.');
    } catch (err) {
      notifyError(err, 'CSV export failed');
    } finally {
      setExporting(false);
    }
  }

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAllOnPage = () => {
    if (allActionableSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(actionableRows.map((r) => r.id));
    }
  };

  const columns: DataColumn<TransactionListItem>[] = [
    ...(canAct
      ? [
          {
            key: 'select',
            header: '',
            headerNode: (
              <input
                type="checkbox"
                aria-label="Select all reviewable transactions on this page"
                checked={allActionableSelected}
                disabled={actionableRows.length === 0}
                onChange={toggleSelectAllOnPage}
                className="h-4 w-4 rounded border-line text-brand focus:ring-brand disabled:opacity-40"
              />
            ),
            render: (row: TransactionListItem) => {
              const locked = row.status === 'APPROVED' || row.status === 'FLAGGED';
              return (
                <input
                  type="checkbox"
                  aria-label={`Select transaction ${row.txn_ref}`}
                  checked={selectedIds.includes(row.id)}
                  disabled={locked}
                  title={locked ? `Already finalized (${row.status})` : 'Select for bulk action'}
                  onClick={(e) => e.stopPropagation()}
                  onChange={() => toggleSelect(row.id)}
                  className="h-4 w-4 rounded border-line text-brand focus:ring-brand disabled:cursor-not-allowed disabled:opacity-35"
                />
              );
            },
          },
        ]
      : []),
    {
      key: 'txn_ref',
      header: 'Reference',
      render: (row) => (
        <div className="min-w-0 max-w-[140px]">
          <p className="truncate font-mono text-xs font-semibold text-ink" title={row.txn_ref}>
            {row.txn_ref}
          </p>
          <p className="truncate text-[11px] text-ink-subtle">{row.channel}</p>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Customer',
      render: (row) => (
        <div className="min-w-0 max-w-[170px]">
          <p className="truncate font-medium text-ink" title={row.customer_name}>
            {row.customer_name}
          </p>
          <p className="truncate font-mono text-[11px] text-ink-subtle">{row.customer_code}</p>
        </div>
      ),
    },
    {
      key: 'merchant',
      header: 'Merchant',
      render: (row) => (
        <div className="min-w-0 max-w-[190px]">
          <p className="truncate font-medium text-ink" title={row.merchant_name}>
            {row.merchant_name}
          </p>
          <p
            className="truncate text-[11px] capitalize text-ink-subtle"
            title={`${row.merchant_category.replace('_', ' ')} · ${row.city}`}
          >
            {row.merchant_category.replace('_', ' ')} · {row.city}
          </p>
        </div>
      ),
    },
    {
      key: 'amount_paise',
      header: 'Amount',
      sortable: true,
      align: 'right',
      render: (row) => <MoneyText paise={row.amount_paise} className="text-ink" />,
    },
    {
      key: 'risk_score',
      header: 'Risk',
      sortable: true,
      render: (row) => (
        <div className="flex items-center gap-2">
          <RiskTierBadge tier={row.risk_tier} />
          <span className="tabular-money text-xs font-semibold text-ink-muted">
            {row.risk_score}
          </span>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'sla',
      header: 'Case SLA',
      render: (row) => (
        <SlaTimer
          dueAt={row.sla_due_at}
          initialRemainingSeconds={row.sla_remaining_seconds}
          initialBreached={row.sla_breached}
        />
      ),
    },
    {
      key: 'txn_time',
      header: 'Time',
      sortable: true,
      render: (row) => (
        <span className="text-xs text-ink-muted">{formatLocalDateTime(row.txn_time)}</span>
      ),
    },
  ];

  const apiErr = error instanceof ApiError ? error : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-ink">Review Queue</h1>
          <p className="mt-0.5 text-sm text-ink-muted">
            Inspect scored transactions, rule breakdowns, and customer behavior shifts.
          </p>
        </div>
        {canAct && (
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="secondary"
              loading={exporting}
              onClick={() => void handleExportCsv()}
            >
              <Download className="h-4 w-4" />
              Export CSV
            </Button>
            <Button variant="primary" onClick={() => setIngestOpen(true)}>
              <PlusCircle className="h-4 w-4" />
              New Transaction / CSV
            </Button>
          </div>
        )}
      </div>

      {/* Filters */}
      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <label htmlFor="queue-search" className="mb-1 block text-xs font-medium text-ink">
              Search
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
              <input
                id="queue-search"
                type="search"
                value={searchParams.get('search') || ''}
                onChange={(e) => updateParam('search', e.target.value)}
                placeholder="Txn ref, customer, merchant…"
                className="w-full rounded-lg border border-line bg-white py-2 pl-9 pr-3 text-sm text-ink"
              />
            </div>
          </div>

          <Select
            label="Status"
            value={searchParams.get('status') || ''}
            onChange={(e) => updateParam('status', e.target.value)}
          >
            <option value="">All statuses</option>
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Approved</option>
            <option value="ON_HOLD">On Hold</option>
            <option value="FLAGGED">Flagged</option>
          </Select>

          <Select
            label="Risk Tier"
            value={searchParams.get('risk_tier') || ''}
            onChange={(e) => updateParam('risk_tier', e.target.value)}
          >
            <option value="">All tiers</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
          </Select>

          <Input
            label="From Date"
            type="date"
            value={searchParams.get('date_from') || ''}
            onChange={(e) => updateParam('date_from', e.target.value)}
          />

          <Input
            label="To Date"
            type="date"
            value={searchParams.get('date_to') || ''}
            onChange={(e) => updateParam('date_to', e.target.value)}
          />
        </div>

        <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-36">
              <Input
                label="Min Amount (₹)"
                type="number"
                min={0}
                placeholder="0"
                value={searchParams.get('min_rupees') || ''}
                onChange={(e) => updateParam('min_rupees', e.target.value)}
              />
            </div>
            <div className="w-36">
              <Input
                label="Max Amount (₹)"
                type="number"
                min={0}
                placeholder="Any"
                value={searchParams.get('max_rupees') || ''}
                onChange={(e) => updateParam('max_rupees', e.target.value)}
              />
            </div>
          </div>

          <Button variant="ghost" size="sm" onClick={handleResetFilters}>
            <RotateCcw className="h-3.5 w-3.5" />
            Reset filters
          </Button>
        </div>
      </Card>

      {/* Bulk Action Bar */}
      {canAct && selectedIds.length > 0 && (
        <div
          role="region"
          aria-label="Bulk selection actions"
          className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-brand/25 bg-brand-soft px-4 py-3 shadow-sm"
        >
          <div className="flex items-center gap-2 text-sm font-medium text-ink">
            <span className="inline-flex h-6 min-w-[24px] items-center justify-center rounded-full bg-brand px-2 text-xs font-bold text-white">
              {selectedIds.length}
            </span>
            <span>
              transaction{selectedIds.length === 1 ? '' : 's'} selected
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="success"
              size="sm"
              loading={bulkApproveMutation.isPending}
              onClick={() => setBulkConfirmOpen(true)}
            >
              <CheckCircle2 className="h-4 w-4" />
              Approve Selected
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setSelectedIds([])}
            >
              <X className="h-3.5 w-3.5" />
              Clear
            </Button>
          </div>
        </div>
      )}

      {/* Queue Table */}
      <Card>
        <DataTable
          columns={columns}
          data={rows}
          loading={isLoading}
          error={
            error
              ? { message: apiErr?.message ?? 'Failed to load queue.', requestId: apiErr?.requestId }
              : null
          }
          onRetry={() => void refetch()}
          sortBy={filters.sort_by}
          sortDir={filters.sort_dir}
          onSort={handleSort}
          onRowClick={(row) => setSelectedTxnId(row.id)}
          page={filters.page}
          pageSize={filters.page_size}
          total={data?.total ?? 0}
          onPageChange={(nextPage) => updateParam('page', String(nextPage))}
          emptyTitle="No matching transactions"
          emptyDescription="No transactions match the active status, tier, date, or search filters."
        />
      </Card>

      <TransactionDetailDrawer
        transactionId={selectedTxnId}
        onClose={() => setSelectedTxnId(null)}
      />

      <IngestTransactionModal
        open={ingestOpen}
        onClose={() => setIngestOpen(false)}
        onInspectTransaction={(id) => setSelectedTxnId(id)}
      />

      <ConfirmModal
        open={bulkConfirmOpen}
        onClose={() => setBulkConfirmOpen(false)}
        onConfirm={() => bulkApproveMutation.mutate(selectedIds)}
        title={`Approve ${selectedIds.length} Selected Transaction${selectedIds.length === 1 ? '' : 's'}`}
        message="Each selected transaction will be marked APPROVED with an audited review record. High-risk or suspicious items should be inspected individually before approving."
        confirmLabel="Confirm Bulk Approve"
        variant="primary"
        loading={bulkApproveMutation.isPending}
      />
    </div>
  );
}
