import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertOctagon,
  Clock,
  Flag,
  IndianRupee,
  RefreshCw,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { ApiError } from '@/api/client';
import { metricsApi } from '@/api/endpoints';
import { Button, Card, CardHeader, ErrorState, MoneyText, Skeleton } from '@/components/ui';
import { formatCompactINR, formatINR } from '@/utils/format';

const TIER_COLORS: Record<string, string> = {
  LOW: '#1E9E63',
  MEDIUM: '#F5A524',
  HIGH: '#EA580C',
  CRITICAL: '#B42318',
};

const STATUS_COLORS: Record<string, string> = {
  PENDING: '#64748B',
  APPROVED: '#1E9E63',
  ON_HOLD: '#2563EB',
  FLAGGED: '#D92D20',
};

function computeDeltaPct(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

export function OverviewPage() {
  const navigate = useNavigate();
  const [secondsAgo, setSecondsAgo] = useState(0);

  const { data, isLoading, isFetching, error, refetch, dataUpdatedAt } = useQuery({
    queryKey: ['metrics'],
    queryFn: metricsApi.get,
    refetchInterval: 30_000,
  });

  useEffect(() => {
    const tick = () => {
      if (!dataUpdatedAt) return;
      setSecondsAgo(Math.max(0, Math.floor((Date.now() - dataUpdatedAt) / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [dataUpdatedAt]);

  if (error) {
    const apiErr = error instanceof ApiError ? error : null;
    return (
      <ErrorState
        message={apiErr?.message ?? 'Failed to load risk metrics.'}
        requestId={apiErr?.requestId}
        onRetry={() => void refetch()}
      />
    );
  }

  const tierData = data
    ? (['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const).map((tier) => ({
        tier,
        count: data.tier_distribution[tier] ?? 0,
      }))
    : [];

  const statusData = data
    ? (['PENDING', 'APPROVED', 'ON_HOLD', 'FLAGGED'] as const)
        .map((st) => ({
          name: st.replace('_', ' '),
          key: st,
          value: data.status_counts[st] ?? 0,
        }))
        .filter((d) => d.value > 0)
    : [];

  const trendData = (data?.daily_trend ?? []).map((pt) => ({
    date: pt.date.slice(5),
    total: pt.total_count,
    flagged: pt.flagged_count,
    volumePaise: pt.total_amount_paise,
    flaggedPaise: pt.flagged_amount_paise,
  }));

  const volumeDelta = data
    ? computeDeltaPct(data.total_volume_paise, data.previous_volume_paise)
    : null;
  const flagRateDelta = data
    ? Math.round((data.flag_rate_pct - data.previous_flag_rate_pct) * 10) / 10
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Risk Overview</h1>
          <p className="mt-0.5 text-sm text-ink-muted">
            Real-time portfolio exposure, alert queue pressure, and rule triggers.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-ink-muted" aria-live="polite">
            {dataUpdatedAt ? `Updated ${secondsAgo}s ago` : 'Loading…'}
          </span>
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
      </div>

      {/* KPI Row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {isLoading || !data ? (
          Array.from({ length: 5 }).map((_, i) => (
            <Card key={i} className="p-5">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="mt-3 h-7 w-32" />
              <Skeleton className="mt-2 h-3 w-20" />
            </Card>
          ))
        ) : (
          <>
            <Card className="flex min-w-0 flex-col justify-between p-5 transition-shadow hover:shadow-md">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  Total Volume
                </span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-ink">
                  <IndianRupee className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p
                className="mt-3 truncate text-lg font-bold tracking-tight text-ink 2xl:text-xl"
                title={formatINR(data.total_volume_paise)}
              >
                <MoneyText paise={data.total_volume_paise} />
              </p>
              <p className="mt-2 flex flex-wrap items-center justify-between gap-1 text-xs text-ink-muted">
                <span>{data.transaction_count} transactions</span>
                {volumeDelta !== null && (
                  <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-ink-muted">
                    {volumeDelta >= 0 ? (
                      <TrendingUp className="h-3 w-3 text-[#1E9E63]" />
                    ) : (
                      <TrendingDown className="h-3 w-3 text-[#D92D20]" />
                    )}
                    {volumeDelta >= 0 ? `+${volumeDelta}%` : `${volumeDelta}%`}
                  </span>
                )}
              </p>
            </Card>

            <Card className="flex min-w-0 flex-col justify-between p-5 transition-shadow hover:shadow-md">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  Pending Queue
                </span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-[#2563EB]">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="mt-3 text-2xl font-bold tabular-money text-ink">
                {data.pending_queue_count}
              </p>
              <button
                type="button"
                onClick={() => navigate('/queue?status=PENDING')}
                className="mt-2 text-left text-xs font-semibold text-brand hover:underline"
              >
                Open pending queue →
              </button>
            </Card>

            <Card className="flex min-w-0 flex-col justify-between p-5 transition-shadow hover:shadow-md">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  Flag Rate
                </span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
                  <Flag className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p className="mt-3 text-2xl font-bold tabular-money text-ink">
                {data.flag_rate_pct.toFixed(1)}%
              </p>
              <p className="mt-2 truncate text-xs text-ink-muted" title="High / Critical or Flagged vs prior 14d">
                {flagRateDelta !== null
                  ? `${flagRateDelta >= 0 ? '+' : ''}${flagRateDelta} pts vs prior 14d`
                  : 'High / Critical or Flagged'}
              </p>
            </Card>

            <Card className="flex min-w-0 flex-col justify-between p-5 transition-shadow hover:shadow-md">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  Flagged Value
                </span>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-50 text-[#D92D20]">
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p
                className="mt-3 truncate text-lg font-bold tracking-tight text-[#B42318] 2xl:text-xl"
                title={formatINR(data.flagged_value_paise)}
              >
                <MoneyText paise={data.flagged_value_paise} />
              </p>
              <p className="mt-2 truncate text-xs text-ink-muted">
                At-risk exposure under review
              </p>
            </Card>

            <Card className="flex min-w-0 flex-col justify-between p-5 transition-shadow hover:shadow-md">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  SLA Breached
                </span>
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                    data.sla_breached_case_count > 0
                      ? 'bg-red-50 text-[#D92D20]'
                      : 'bg-emerald-50 text-[#1E9E63]'
                  }`}
                >
                  <AlertOctagon className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>
              <p
                className={`mt-3 text-2xl font-bold tabular-money ${
                  data.sla_breached_case_count > 0 ? 'text-[#D92D20]' : 'text-[#1E9E63]'
                }`}
              >
                {data.sla_breached_case_count}
              </p>
              <button
                type="button"
                onClick={() => navigate('/cases?status=OPEN')}
                className="mt-2 text-left text-xs font-semibold text-brand hover:underline"
              >
                {data.open_case_count} open cases →
              </button>
            </Card>
          </>
        )}
      </div>

      {/* Charts Row 1 */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title="14-Day Volume vs Flagged Activity"
            subtitle="Daily transaction count and high-risk flagged trend"
          />
          <div className="h-72 p-4">
            {isLoading ? (
              <Skeleton className="h-full w-full" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="totalGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563EB" stopOpacity={0.2} />
                      <stop offset="95%" stopColor="#2563EB" stopOpacity={0.0} />
                    </linearGradient>
                    <linearGradient id="flagGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#E3262E" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#E3262E" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E4E6EA" />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#57606A' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#57606A' }} allowDecimals={false} />
                  <RechartsTooltip
                    formatter={(value: number, name: string) => [
                      value,
                      name === 'total' ? 'Total Txns' : 'Flagged / High-Risk',
                    ]}
                  />
                  <Legend />
                  <Area
                    type="monotone"
                    dataKey="total"
                    name="Total Txns"
                    stroke="#2563EB"
                    strokeWidth={2}
                    fill="url(#totalGrad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="flagged"
                    name="Flagged / High-Risk"
                    stroke="#E3262E"
                    strokeWidth={2}
                    fill="url(#flagGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="Review Status Mix" subtitle="Distribution across analyst decisions" />
          <div className="h-72 p-4">
            {isLoading ? (
              <Skeleton className="h-full w-full" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={statusData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={56}
                    outerRadius={88}
                    paddingAngle={3}
                  >
                    {statusData.map((entry) => (
                      <Cell key={entry.key} fill={STATUS_COLORS[entry.key] ?? '#94A3B8'} />
                    ))}
                  </Pie>
                  <RechartsTooltip />
                  <Legend verticalAlign="bottom" height={32} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>

      {/* Charts Row 2 */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Risk Tier Distribution" subtitle="Scored transactions grouped by risk tier" />
          <div className="h-64 p-4">
            {isLoading ? (
              <Skeleton className="h-full w-full" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={tierData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E4E6EA" />
                  <XAxis dataKey="tier" tick={{ fontSize: 11, fill: '#57606A' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#57606A' }} allowDecimals={false} />
                  <RechartsTooltip />
                  <Bar dataKey="count" name="Transactions" radius={[6, 6, 0, 0]}>
                    {tierData.map((entry) => (
                      <Cell key={entry.tier} fill={TIER_COLORS[entry.tier] ?? '#64748B'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="Top Triggered Rules" subtitle="Most frequent deterministic signals firing" />
          <div className="h-64 p-4">
            {isLoading ? (
              <Skeleton className="h-full w-full" />
            ) : (data?.top_triggered_rules.length ?? 0) === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-ink-muted">
                No rule triggers recorded yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data?.top_triggered_rules ?? []}
                  layout="vertical"
                  margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E4E6EA" />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#57606A' }} allowDecimals={false} />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={175}
                    tick={{ fontSize: 11, fill: '#1F2328' }}
                  />
                  <RechartsTooltip />
                  <Bar dataKey="trigger_count" name="Triggers" fill="#E3262E" radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>

      {/* Daily volume summary strip */}
      {data && (
        <Card className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
            <span>
              Previous 14-day benchmark volume:{' '}
              <strong className="tabular-money text-ink">
                {formatINR(data.previous_volume_paise)}
              </strong>{' '}
              ({formatCompactINR(data.previous_volume_paise)})
            </span>
            <span>Auto-refresh interval: 30 seconds · All monetary values in INR (integer paise)</span>
          </div>
        </Card>
      )}
    </div>
  );
}
