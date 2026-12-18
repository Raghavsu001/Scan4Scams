import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { ApiError } from '@/api/client';
import { adminApi } from '@/api/endpoints';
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

export function ApiLogsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const path = searchParams.get('path') || '';
  const statusFilter = searchParams.get('status') || '';
  const requestId = searchParams.get('request_id') || '';
  const dateFrom = searchParams.get('date_from') || '';
  const page = Number(searchParams.get('page') || '1');

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['api-logs', { path, statusFilter, requestId, dateFrom, page }],
    queryFn: () =>
      adminApi.listApiLogs({
        path: path || undefined,
        min_status: statusFilter === 'errors' ? 400 : undefined,
        status_code:
          statusFilter && statusFilter !== 'errors' ? Number(statusFilter) : undefined,
        request_id: requestId || undefined,
        date_from: dateFrom || undefined,
        page,
        page_size: 25,
      }),
  });

  function updateParam(key: string, val: string) {
    const next = new URLSearchParams(searchParams);
    if (val) next.set(key, val);
    else next.delete(key);
    if (key !== 'page') next.set('page', '1');
    setSearchParams(next);
  }

  const apiErr = error instanceof ApiError ? error : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">API Logs</h1>
          <p className="mt-0.5 text-sm text-ink-muted">
            Every HTTP request &amp; response recorded with X-Request-ID and secret redaction.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          loading={isFetching && !isLoading}
          onClick={() => void refetch()}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Input
            label="Path contains"
            placeholder="/transactions or /auth"
            value={path}
            onChange={(e) => updateParam('path', e.target.value)}
          />
          <Select
            label="Status"
            value={statusFilter}
            onChange={(e) => updateParam('status', e.target.value)}
          >
            <option value="">All status codes</option>
            <option value="errors">Errors (&gt;= 400)</option>
            <option value="200">200 OK</option>
            <option value="201">201 Created</option>
            <option value="401">401 Unauthorized</option>
            <option value="403">403 Forbidden</option>
            <option value="422">422 Validation</option>
            <option value="423">423 Locked</option>
          </Select>
          <Input
            label="Request ID"
            placeholder="Exact X-Request-ID"
            value={requestId}
            onChange={(e) => updateParam('request_id', e.target.value)}
          />
          <Input
            label="From Date"
            type="date"
            value={dateFrom}
            onChange={(e) => updateParam('date_from', e.target.value)}
          />
        </div>
      </Card>

      <Card className="overflow-hidden">
        {error ? (
          <ErrorState
            message={apiErr?.message ?? 'Failed to load API logs.'}
            requestId={apiErr?.requestId}
            onRetry={() => void refetch()}
          />
        ) : isLoading ? (
          <TableSkeleton rows={8} cols={6} />
        ) : (data?.items.length ?? 0) === 0 ? (
          <EmptyState title="No API logs found" description="No requests match your filters." />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-line text-left text-sm">
                <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  <tr>
                    <th className="w-8 px-3 py-3" />
                    <th className="px-4 py-3">Time</th>
                    <th className="px-4 py-3">Request</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Duration</th>
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Request ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data?.items.map((row) => {
                    const expanded = expandedId === row.id;
                    const isErr = row.status_code >= 400;
                    const isSlow = row.duration_ms > 1000;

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
                            {formatLocalDateTime(row.timestamp)}
                          </td>
                          <td className="max-w-[260px] truncate px-4 py-3 font-mono text-xs text-ink" title={`${row.method} ${row.path}`}>
                            <span className="mr-1.5 font-bold">{row.method}</span>
                            {row.path}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <Badge
                              className={
                                isErr
                                  ? 'bg-red-50 text-[#B42318] border border-red-200 font-mono'
                                  : 'bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono'
                              }
                            >
                              {row.status_code}
                            </Badge>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <span
                              className={`tabular-money text-xs font-medium ${
                                isSlow
                                  ? 'rounded bg-amber-100 px-1.5 py-0.5 text-amber-900'
                                  : 'text-ink-muted'
                              }`}
                            >
                              {row.duration_ms.toFixed(1)} ms {isSlow ? 'SLOW' : ''}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-xs text-ink-muted">
                            {row.user_role ? `${row.user_role} (#${row.user_id})` : 'anon'}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-ink-subtle">
                            {row.request_id.slice(0, 14)}…
                          </td>
                        </tr>
                        {expanded && (
                          <tr className="bg-slate-50/70">
                            <td colSpan={7} className="space-y-3 px-6 py-4 text-xs">
                              <div className="flex flex-wrap gap-4 text-ink-muted">
                                <span>
                                  <strong>Full Request ID:</strong>{' '}
                                  <span className="font-mono text-ink">{row.request_id}</span>
                                </span>
                                <span>
                                  <strong>IP:</strong> {row.client_ip}
                                </span>
                                {row.query_string && (
                                  <span>
                                    <strong>Query:</strong> ?{row.query_string}
                                  </span>
                                )}
                                {row.error_message && (
                                  <span className="text-[#B42318]">
                                    <strong>Error:</strong> {row.error_message}
                                  </span>
                                )}
                              </div>
                              <div className="grid gap-4 md:grid-cols-2">
                                <div>
                                  <p className="mb-1 font-semibold text-ink-muted">
                                    Request Body (redacted)
                                  </p>
                                  <pre className="max-h-56 overflow-auto rounded-lg border border-line bg-white p-3 font-mono text-[11px] text-ink">
                                    {row.request_body || '(empty)'}
                                  </pre>
                                </div>
                                <div>
                                  <p className="mb-1 font-semibold text-ink-muted">
                                    Response Body (redacted)
                                  </p>
                                  <pre className="max-h-56 overflow-auto rounded-lg border border-line bg-white p-3 font-mono text-[11px] text-ink">
                                    {row.response_body || '(empty)'}
                                  </pre>
                                </div>
                              </div>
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
              onPageChange={(p) => updateParam('page', String(p))}
            />
          </>
        )}
      </Card>
    </div>
  );
}
