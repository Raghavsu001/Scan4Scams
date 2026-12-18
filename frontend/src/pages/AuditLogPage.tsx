import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Download, ExternalLink } from 'lucide-react';
import { ApiError } from '@/api/client';
import { auditApi, exportApi } from '@/api/endpoints';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Pagination,
  Select,
  TableSkeleton,
} from '@/components/ui';
import { formatLocalDateTime } from '@/utils/format';

const EVENT_TYPES = [
  'LOGIN_SUCCESS',
  'LOGIN_FAILED',
  'LOGOUT',
  'USER_CREATED',
  'USER_REGISTERED',
  'USER_UPDATED',
  'PASSWORD_CHANGED',
  'PASSWORD_RESET_REQUESTED',
  'PASSWORD_RESET_COMPLETED',
  'TRANSACTION_CREATED',
  'TRANSACTION_SCORED',
  'DECISION_MADE',
  'NOTE_ADDED',
  'TAG_ADDED',
  'CASE_CREATED',
  'CASE_UPDATED',
  'RULE_UPDATED',
  'RULE_SIMULATED',
  'EXPORT_GENERATED',
  'DATA_SEEDED',
  'DATA_RESET',
];

export function AuditLogPage() {
  const { hasRole } = useAuth();
  const { notifySuccess, notifyError } = useToast();
  const navigate = useNavigate();
  const isAdmin = hasRole('ADMIN');

  const [eventType, setEventType] = useState('');
  const [entityType, setEntityType] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [requestId, setRequestId] = useState('');
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);

  const filters = {
    event_type: eventType || undefined,
    entity_type: entityType || undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    request_id: requestId.trim() || undefined,
    page,
    page_size: 25,
  };

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['audit-logs', filters],
    queryFn: () => auditApi.list(filters),
  });

  async function handleExport() {
    setExporting(true);
    try {
      await exportApi.downloadAuditLogsCsv(filters);
      notifySuccess('Audit log CSV exported');
    } catch (err) {
      notifyError(err, 'Audit CSV export failed');
    } finally {
      setExporting(false);
    }
  }

  const apiErr = error instanceof ApiError ? error : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Audit Log</h1>
          <p className="mt-0.5 text-sm text-ink-muted">
            Immutable business event trail linked to HTTP request IDs.
          </p>
        </div>
        <Button variant="secondary" loading={exporting} onClick={() => void handleExport()}>
          <Download className="h-4 w-4" />
          Export CSV
        </Button>
      </div>

      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Select
            label="Event Type"
            value={eventType}
            onChange={(e) => {
              setEventType(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All events</option>
            {EVENT_TYPES.map((ev) => (
              <option key={ev} value={ev}>
                {ev}
              </option>
            ))}
          </Select>

          <Select
            label="Entity"
            value={entityType}
            onChange={(e) => {
              setEntityType(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All entities</option>
            <option value="TRANSACTION">TRANSACTION</option>
            <option value="CASE">CASE</option>
            <option value="RULE">RULE</option>
            <option value="USER">USER</option>
            <option value="AUTH">AUTH</option>
            <option value="SYSTEM">SYSTEM</option>
          </Select>

          <Input
            label="From Date"
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
          />

          <Input
            label="To Date"
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
          />

          <Input
            label="Request ID"
            placeholder="UUID prefix or full ID"
            value={requestId}
            onChange={(e) => {
              setRequestId(e.target.value);
              setPage(1);
            }}
          />
        </div>
      </Card>

      <Card className="overflow-hidden">
        {error ? (
          <ErrorState
            message={apiErr?.message ?? 'Failed to load audit logs.'}
            requestId={apiErr?.requestId}
            onRetry={() => void refetch()}
          />
        ) : isLoading ? (
          <TableSkeleton rows={8} cols={6} />
        ) : (data?.items.length ?? 0) === 0 ? (
          <EmptyState title="No audit events found" description="Adjust filters to see matching records." />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-line text-left text-sm">
                <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  <tr>
                    <th className="w-8 px-3 py-3" />
                    <th className="px-4 py-3">Timestamp</th>
                    <th className="px-4 py-3">Event</th>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-4 py-3">Entity</th>
                    <th className="px-4 py-3">Request ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data?.items.map((row) => {
                    const expanded = expandedId === row.id;
                    const hasDiff =
                      typeof row.details?.before === 'object' &&
                      typeof row.details?.after === 'object';

                    return (
                      <React.Fragment key={row.id}>
                        <tr
                          onClick={() => setExpandedId(expanded ? null : row.id)}
                          className="cursor-pointer hover:bg-slate-50"
                        >
                          <td className="px-3 py-3 text-ink-subtle">
                            {expanded ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-xs text-ink-muted">
                            {formatLocalDateTime(row.created_at)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <Badge className="bg-slate-100 font-mono text-ink border border-line">
                              {row.event_type}
                            </Badge>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-xs font-medium text-ink">
                            {row.actor_username ? `@${row.actor_username}` : 'system'}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-xs text-ink-muted">
                            {row.entity_type} {row.entity_id ? `#${row.entity_id}` : ''}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px]">
                            {row.request_id ? (
                              isAdmin ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    navigate(`/api-logs?request_id=${encodeURIComponent(row.request_id!)}`);
                                  }}
                                  className="inline-flex items-center gap-1 break-all text-left text-brand hover:underline"
                                >
                                  <span>{row.request_id}</span>
                                  <ExternalLink className="h-3 w-3 shrink-0" />
                                </button>
                              ) : (
                                <span className="break-all text-ink-subtle">{row.request_id}</span>
                              )
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                        {expanded && (
                          <tr className="bg-slate-50/70">
                            <td colSpan={6} className="px-6 py-4">
                              {hasDiff ? (
                                <div className="grid gap-4 md:grid-cols-2">
                                  <div>
                                    <p className="mb-1 text-xs font-semibold text-ink-muted">Before</p>
                                    <pre className="overflow-x-auto rounded-lg border border-line bg-white p-3 font-mono text-xs text-ink">
                                      {JSON.stringify(row.details.before, null, 2)}
                                    </pre>
                                  </div>
                                  <div>
                                    <p className="mb-1 text-xs font-semibold text-ink-muted">After</p>
                                    <pre className="overflow-x-auto rounded-lg border border-emerald-200 bg-white p-3 font-mono text-xs text-ink">
                                      {JSON.stringify(row.details.after, null, 2)}
                                    </pre>
                                  </div>
                                </div>
                              ) : (
                                <pre className="overflow-x-auto rounded-lg border border-line bg-white p-3 font-mono text-xs text-ink">
                                  {JSON.stringify(row.details, null, 2)}
                                </pre>
                              )}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              page={page}
              pageSize={25}
              total={data?.total ?? 0}
              onPageChange={setPage}
            />
          </>
        )}
      </Card>
    </div>
  );
}
