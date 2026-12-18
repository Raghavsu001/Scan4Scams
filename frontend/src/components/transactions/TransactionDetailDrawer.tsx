import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Flag,
  MessageSquarePlus,
  PauseCircle,
  Plus,
  ShieldAlert,
  Tag as TagIcon,
  X,
} from 'lucide-react';
import { ApiError } from '@/api/client';
import { transactionsApi } from '@/api/endpoints';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import {
  ALL_REASON_TAGS,
  type Decision,
  type ReasonTag,
} from '@/types/api';
import {
  Badge,
  Button,
  Drawer,
  ErrorState,
  Modal,
  MoneyText,
  RiskTierBadge,
  Skeleton,
  SlaTimer,
  StatusBadge,
  Tabs,
  Textarea,
} from '@/components/ui';
import { formatLocalDateTime } from '@/utils/format';

export function TransactionDetailDrawer({
  transactionId,
  onClose,
}: {
  transactionId: number | null;
  onClose: () => void;
}) {
  const { hasRole } = useAuth();
  const { notifySuccess, notifyError } = useToast();
  const queryClient = useQueryClient();
  const canAct = hasRole('ADMIN', 'ANALYST');

  const [activeTab, setActiveTab] = useState('summary');
  const [decisionModal, setDecisionModal] = useState<Decision | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [newNote, setNewNote] = useState('');
  const [selectedTag, setSelectedTag] = useState<ReasonTag>('amount_outlier');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['transaction-detail', transactionId],
    queryFn: () => transactionsApi.detail(transactionId!),
    enabled: transactionId !== null,
  });

  const invalidateAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['transactions'] }),
      queryClient.invalidateQueries({ queryKey: ['transaction-detail', transactionId] }),
      queryClient.invalidateQueries({ queryKey: ['metrics'] }),
      queryClient.invalidateQueries({ queryKey: ['cases'] }),
    ]);
  };

  const decisionMutation = useMutation({
    mutationFn: ({ decision, note }: { decision: Decision; note?: string }) =>
      transactionsApi.decide(transactionId!, decision, note),
    onSuccess: async (updated) => {
      notifySuccess(
        `Transaction marked ${updated.status.replace('_', ' ')}`,
        `${updated.txn_ref} decision persisted and audited.`,
      );
      setDecisionModal(null);
      setDecisionNote('');
      await invalidateAll();
    },
    onError: (err) => notifyError(err, 'Unable to save decision'),
  });

  const noteMutation = useMutation({
    mutationFn: (body: string) => transactionsApi.addNote(transactionId!, body),
    onSuccess: async () => {
      notifySuccess('Note added');
      setNewNote('');
      await queryClient.invalidateQueries({ queryKey: ['transaction-detail', transactionId] });
    },
    onError: (err) => notifyError(err, 'Unable to add note'),
  });

  const addTagMutation = useMutation({
    mutationFn: (tag: ReasonTag) => transactionsApi.addTag(transactionId!, tag),
    onSuccess: async () => {
      notifySuccess('Tag applied');
      await queryClient.invalidateQueries({ queryKey: ['transaction-detail', transactionId] });
    },
    onError: (err) => notifyError(err, 'Unable to add tag'),
  });

  const removeTagMutation = useMutation({
    mutationFn: (tag: ReasonTag) => transactionsApi.removeTag(transactionId!, tag),
    onSuccess: async () => {
      notifySuccess('Tag removed');
      await queryClient.invalidateQueries({ queryKey: ['transaction-detail', transactionId] });
    },
    onError: (err) => notifyError(err, 'Unable to remove tag'),
  });

  const isFinalized = data?.status === 'APPROVED' || data?.status === 'FLAGGED';
  const noteTrimmed = decisionNote.trim();
  const noteRequired = decisionModal === 'ON_HOLD' || decisionModal === 'FLAGGED';
  const decisionValid = !noteRequired || noteTrimmed.length >= 10;

  const gaugeColor =
    data?.risk_tier === 'CRITICAL'
      ? 'bg-[#B42318]'
      : data?.risk_tier === 'HIGH'
        ? 'bg-[#EA580C]'
        : data?.risk_tier === 'MEDIUM'
          ? 'bg-[#F5A524]'
          : 'bg-[#1E9E63]';

  return (
    <>
      <Drawer
        open={transactionId !== null}
        onClose={onClose}
        title={data ? data.txn_ref : 'Transaction Details'}
        subtitle={
          data ? (
            <div className="flex flex-wrap items-center gap-2">
              <RiskTierBadge tier={data.risk_tier} />
              <StatusBadge status={data.status} />
              {data.case_ref && (
                <Badge className="bg-slate-100 text-ink border border-line">
                  Case {data.case_ref}
                </Badge>
              )}
              {data.sla_due_at && (
                <SlaTimer
                  dueAt={data.sla_due_at}
                  initialRemainingSeconds={data.sla_remaining_seconds}
                  initialBreached={data.sla_breached}
                />
              )}
            </div>
          ) : undefined
        }
        footer={
          canAct && data ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-ink-muted">
                {isFinalized
                  ? `Finalized as ${data.status}. No further status changes allowed.`
                  : 'Select an audited analyst decision:'}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="success"
                  size="sm"
                  disabled={isFinalized}
                  loading={decisionMutation.isPending && decisionMutation.variables?.decision === 'APPROVED'}
                  onClick={() => decisionMutation.mutate({ decision: 'APPROVED' })}
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Approve
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isFinalized || data.status === 'ON_HOLD'}
                  onClick={() => {
                    setDecisionNote('');
                    setDecisionModal('ON_HOLD');
                  }}
                >
                  <PauseCircle className="h-4 w-4 text-[#2563EB]" />
                  Hold
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={isFinalized}
                  onClick={() => {
                    setDecisionNote('');
                    setDecisionModal('FLAGGED');
                  }}
                >
                  <Flag className="h-4 w-4" />
                  Flag Fraud
                </Button>
              </div>
            </div>
          ) : undefined
        }
      >
        {isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : error ? (
          <ErrorState
            message={error instanceof ApiError ? error.message : 'Failed to load transaction.'}
            requestId={error instanceof ApiError ? error.requestId : null}
            onRetry={() => void refetch()}
          />
        ) : data ? (
          <div className="space-y-5">
            <Tabs
              activeKey={activeTab}
              onChange={setActiveTab}
              tabs={[
                { key: 'summary', label: 'Summary' },
                { key: 'breakdown', label: 'Risk Breakdown', badge: data.score_breakdown.length },
                { key: 'customer', label: 'Customer' },
                { key: 'notes', label: 'Notes & Tags', badge: data.notes.length + data.tags.length },
                { key: 'history', label: 'History', badge: data.review_history.length },
              ]}
            />

            {activeTab === 'summary' && (
              <div className="space-y-5">
                <div className="rounded-card border border-line bg-slate-50 p-4">
                  <p className="text-xs font-medium text-ink-muted">Transaction Amount</p>
                  <p className="mt-1 text-2xl font-bold text-ink">
                    <MoneyText paise={data.amount_paise} />
                  </p>
                  <p className="mt-1 text-xs text-ink-muted">
                    {data.merchant_name} · <span className="capitalize">{data.merchant_category.replace('_', ' ')}</span>
                  </p>
                </div>

                <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                  {[
                    ['Customer', `${data.customer.name} (${data.customer.customer_code})`],
                    ['Channel', data.channel],
                    ['Device ID', data.device_id],
                    ['IP Address', data.ip_address],
                    ['Location', `${data.city}, ${data.country}`],
                    ['Transaction Time', formatLocalDateTime(data.txn_time)],
                    ['Risk Score', `${data.risk_score} / 100`],
                    ['Scored At', formatLocalDateTime(data.scored_at)],
                  ].map(([label, val]) => (
                    <div key={label} className="min-w-0 overflow-hidden rounded-lg border border-line bg-white p-3">
                      <dt className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">
                        {label}
                      </dt>
                      <dd className="mt-1 break-words text-sm font-medium text-ink">{val}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}

            {activeTab === 'breakdown' && (
              <div className="space-y-5">
                <div className="rounded-card border border-line p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-medium text-ink-muted">Composite Risk Score</p>
                      <p className="mt-0.5 text-2xl font-bold tabular-money text-ink">
                        {data.risk_score} <span className="text-sm font-normal text-ink-muted">/ 100</span>
                      </p>
                    </div>
                    <RiskTierBadge tier={data.risk_tier} />
                  </div>
                  <div className="mt-3 h-3 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full transition-all ${gaugeColor}`}
                      style={{ width: `${Math.min(100, Math.max(0, data.risk_score))}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex justify-between text-[10px] text-ink-subtle">
                    <span>0 LOW</span>
                    <span>30 MEDIUM</span>
                    <span>60 HIGH</span>
                    <span>80 CRITICAL</span>
                    <span>100</span>
                  </div>
                </div>

                {data.score_breakdown.length === 0 ? (
                  <p className="rounded-lg border border-line bg-slate-50 p-4 text-sm text-ink-muted">
                    No risk rules triggered for this transaction.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {data.score_breakdown.map((hit) => (
                      <div
                        key={hit.rule_key}
                        className={`rounded-lg border border-line border-l-4 bg-white p-3.5 shadow-sm ${
                          hit.points < 0
                            ? 'border-l-[#1E9E63]'
                            : hit.points >= 25
                              ? 'border-l-[#D92D20]'
                              : 'border-l-[#F5A524]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="break-words text-sm font-semibold text-ink">{hit.name}</p>
                            <p className="break-all font-mono text-[11px] text-ink-subtle">
                              {hit.rule_key}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-bold tabular-money ${
                              hit.points < 0
                                ? 'bg-emerald-50 text-emerald-800'
                                : hit.points >= 25
                                  ? 'bg-red-50 text-[#B42318]'
                                  : 'bg-amber-50 text-amber-800'
                            }`}
                          >
                            {hit.points > 0 ? `+${hit.points}` : hit.points} pts
                          </span>
                        </div>
                        <p className="mt-2 break-words text-xs leading-relaxed text-ink-muted">
                          {hit.detail}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'customer' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                  <div className="min-w-0 overflow-hidden rounded-lg border border-line p-3">
                    <span className="text-ink-muted">Customer</span>
                    <p className="mt-0.5 break-words text-sm font-semibold text-ink">{data.customer.name}</p>
                    <p className="font-mono text-ink-subtle">{data.customer.customer_code}</p>
                  </div>
                  <div className="min-w-0 overflow-hidden rounded-lg border border-line p-3">
                    <span className="text-ink-muted">Baseline Avg Spend</span>
                    <p className="mt-0.5 text-sm font-semibold text-ink">
                      <MoneyText paise={data.customer.avg_txn_paise} />
                    </p>
                    <p className="text-ink-subtle">
                      Typical hours: {data.customer.typical_start_hour}:00–{data.customer.typical_end_hour}:00
                    </p>
                  </div>
                  <div className="min-w-0 overflow-hidden rounded-lg border border-line p-3">
                    <span className="text-ink-muted">Known Devices</span>
                    <p className="mt-0.5 break-words font-mono text-ink">
                      {data.customer.known_devices.join(', ') || 'None'}
                    </p>
                  </div>
                  <div className="min-w-0 overflow-hidden rounded-lg border border-line p-3">
                    <span className="text-ink-muted">Known Cities &amp; Standing</span>
                    <p className="mt-0.5 break-words text-ink">{data.customer.known_cities.join(', ')}</p>
                    <p className="mt-0.5 text-ink-subtle">
                      Prior flags: <strong className="text-ink">{data.customer.total_prior_flags}</strong> ·{' '}
                      Status: <strong className="text-ink">{data.customer.watchlist_status}</strong>
                    </p>
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                    Behavior-Shift Checks
                  </h3>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {[
                      ['New device', data.behavior_shifts.is_new_device],
                      ['City / IP jump', data.behavior_shifts.is_location_jump],
                      ['First high-value risky', data.behavior_shifts.is_first_high_value_risky],
                      ['Off-hours', data.behavior_shifts.is_off_hours],
                      ['Category mismatch', data.behavior_shifts.is_category_mismatch],
                    ].map(([label, triggered]) => (
                      <span
                        key={String(label)}
                        className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ${
                          triggered
                            ? 'bg-red-50 text-[#B42318] border border-red-200'
                            : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        }`}
                      >
                        {triggered ? (
                          <AlertTriangle className="h-3.5 w-3.5" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        {String(label)}
                      </span>
                    ))}
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                    Recent Customer Transactions
                  </h3>
                  {data.recent_transactions.length === 0 ? (
                    <p className="mt-2 text-xs text-ink-muted">No prior transactions for this customer.</p>
                  ) : (
                    <div className="mt-2 divide-y divide-line rounded-lg border border-line">
                      {data.recent_transactions.map((rt) => (
                        <div key={rt.id} className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                          <div className="min-w-0 flex-1">
                            <p className="break-words font-medium text-ink">
                              {rt.merchant_name} ({rt.merchant_category})
                            </p>
                            <p className="text-ink-subtle">
                              {rt.txn_ref} · {rt.city} · {formatLocalDateTime(rt.txn_time)}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <MoneyText paise={rt.amount_paise} />
                            <RiskTierBadge tier={rt.risk_tier} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'notes' && (
              <div className="space-y-6">
                {/* Reason Tags */}
                <div>
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                    <TagIcon className="h-3.5 w-3.5" />
                    Reason Tags
                  </h3>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {data.tags.length === 0 && (
                      <span className="text-xs text-ink-subtle">No tags applied yet.</span>
                    )}
                    {data.tags.map((t) => (
                      <span
                        key={t.id}
                        className="inline-flex items-center gap-1.5 rounded-full border border-line bg-slate-100 px-3 py-1 text-xs font-medium text-ink"
                      >
                        {t.tag}
                        {canAct && (
                          <button
                            type="button"
                            aria-label={`Remove tag ${t.tag}`}
                            onClick={() => removeTagMutation.mutate(t.tag)}
                            className="rounded-full p-0.5 text-ink-subtle hover:bg-slate-200 hover:text-ink"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                  {canAct && (
                    <div className="mt-3 flex items-center gap-2">
                      <select
                        aria-label="Select reason tag"
                        value={selectedTag}
                        onChange={(e) => setSelectedTag(e.target.value as ReasonTag)}
                        className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs text-ink"
                      >
                        {ALL_REASON_TAGS.map((tag) => (
                          <option key={tag} value={tag}>
                            {tag}
                          </option>
                        ))}
                      </select>
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={addTagMutation.isPending}
                        onClick={() => addTagMutation.mutate(selectedTag)}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Tag
                      </Button>
                    </div>
                  )}
                </div>

                {/* Notes */}
                <div>
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    Analyst Notes
                  </h3>
                  {canAct && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!newNote.trim()) return;
                        noteMutation.mutate(newNote.trim());
                      }}
                      className="mt-2 space-y-2"
                    >
                      <Textarea
                        rows={3}
                        placeholder="Add investigation findings, customer callback outcome, or escalation details…"
                        value={newNote}
                        onChange={(e) => setNewNote(e.target.value)}
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={!newNote.trim()}
                        loading={noteMutation.isPending}
                      >
                        Add Note
                      </Button>
                    </form>
                  )}

                  <div className="mt-4 space-y-2.5">
                    {data.notes.length === 0 ? (
                      <p className="text-xs text-ink-subtle">No notes recorded for this transaction.</p>
                    ) : (
                      data.notes.map((n) => (
                        <div key={n.id} className="rounded-lg border border-line bg-slate-50 p-3">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-ink">{n.author_name}</span>
                            <span className="text-ink-subtle">{formatLocalDateTime(n.created_at)}</span>
                          </div>
                          <p className="mt-1.5 whitespace-pre-wrap text-xs text-ink-muted">{n.body}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'history' && (
              <div className="space-y-3">
                {data.review_history.length === 0 ? (
                  <p className="text-xs text-ink-subtle">
                    No analyst review decisions recorded yet.
                  </p>
                ) : (
                  data.review_history.map((ra) => (
                    <div key={ra.id} className="rounded-lg border border-line bg-white p-3.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-ink">
                          {ra.previous_status} → {ra.new_status}
                        </span>
                        <span className="text-ink-subtle">{formatLocalDateTime(ra.created_at)}</span>
                      </div>
                      <p className="mt-1 text-xs text-ink-muted">
                        By {ra.analyst_name} (@{ra.analyst_username})
                      </p>
                      {ra.note && (
                        <p className="mt-1.5 rounded bg-slate-50 p-2 text-xs text-ink">{ra.note}</p>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        ) : null}
      </Drawer>

      {/* Required-note Modal for ON_HOLD / FLAGGED */}
      <Modal
        open={decisionModal !== null}
        onClose={() => setDecisionModal(null)}
        title={
          decisionModal === 'FLAGGED'
            ? 'Flag Transaction as Fraud / High Risk'
            : 'Place Transaction On Hold'
        }
        description="A rationale note of at least 10 characters is mandatory for audit compliance."
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setDecisionModal(null)}
              disabled={decisionMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              variant={decisionModal === 'FLAGGED' ? 'danger' : 'primary'}
              disabled={!decisionValid}
              loading={decisionMutation.isPending}
              onClick={() => {
                if (decisionModal) {
                  decisionMutation.mutate({ decision: decisionModal, note: noteTrimmed });
                }
              }}
            >
              {decisionModal === 'FLAGGED' ? 'Confirm Flag' : 'Confirm Hold'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {decisionModal === 'FLAGGED' && (
            <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-[#B42318]">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Flagging increments the customer&apos;s prior flags counter and cannot be undone.
              </span>
            </div>
          )}
          <Textarea
            label="Audit justification note (min 10 characters)"
            rows={4}
            value={decisionNote}
            onChange={(e) => setDecisionNote(e.target.value)}
            placeholder="Describe the anomaly indicators, verification steps, or policy basis…"
            error={
              noteTrimmed.length > 0 && noteTrimmed.length < 10
                ? `${10 - noteTrimmed.length} more character(s) required.`
                : undefined
            }
          />
          <p className="text-right text-[11px] text-ink-subtle">
            {noteTrimmed.length} / 10 min chars
          </p>
        </div>
      </Modal>
    </>
  );
}
