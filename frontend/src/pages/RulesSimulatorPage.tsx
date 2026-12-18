import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  FlaskConical,
  History,
  Plus,
  RotateCcw,
  Save,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ApiError } from '@/api/client';
import { rulesApi } from '@/api/endpoints';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import type { ProposedRulePatch, RuleItem, SimulateRulesResponse } from '@/types/api';
import {
  Badge,
  Button,
  Card,
  Drawer,
  ErrorState,
  Input,
  Modal,
  MoneyText,
  RiskTierBadge,
  Skeleton,
  Tabs,
  Textarea,
} from '@/components/ui';
import { formatINR, formatLocalDateTime } from '@/utils/format';

interface RuleDraft {
  threshold_value: number | null;
  point_weight: number;
  params: Record<string, unknown>;
  enabled: boolean;
}

function validateRuleDraft(ruleKey: string, draft: RuleDraft): string | null {
  if (!Number.isInteger(draft.point_weight) || draft.point_weight < -100 || draft.point_weight > 100) {
    return 'Weight must be an integer between -100 and 100.';
  }
  if (ruleKey === 'AMOUNT_MULTIPLE') {
    if (draft.threshold_value === null || draft.threshold_value < 1.1 || draft.threshold_value > 100) {
      return 'Amount multiple threshold must be between 1.1 and 100.';
    }
  }
  if (ruleKey === 'VELOCITY_BURST') {
    if (draft.threshold_value === null || draft.threshold_value < 2 || draft.threshold_value > 50) {
      return 'Velocity count threshold must be between 2 and 50.';
    }
    const win = Number(draft.params.window_minutes ?? 10);
    if (!Number.isFinite(win) || win < 1 || win > 1440) {
      return 'Window minutes must be between 1 and 1440.';
    }
  }
  if (ruleKey === 'OFF_HOURS') {
    const sh = Number(draft.params.start_hour ?? 0);
    const eh = Number(draft.params.end_hour ?? 5);
    if (!Number.isInteger(sh) || sh < 0 || sh > 23 || !Number.isInteger(eh) || eh < 0 || eh > 23) {
      return 'Start and end hours must be integers between 0 and 23.';
    }
  }
  if (ruleKey === 'HIGH_RISK_CATEGORY') {
    const cats = draft.params.categories;
    if (!Array.isArray(cats) || cats.length === 0) {
      return 'At least one high-risk category is required.';
    }
  }
  if (ruleKey === 'FIRST_HIGH_VALUE_RISKY') {
    if (draft.threshold_value === null || draft.threshold_value < 10_000) {
      return 'Threshold must be at least 10,000 paise (₹100.00).';
    }
  }
  return null;
}

export function RulesSimulatorPage() {
  const { hasRole } = useAuth();
  const { notifySuccess, notifyError } = useToast();
  const queryClient = useQueryClient();
  const isAdmin = hasRole('ADMIN');
  const canSimulate = hasRole('ADMIN', 'ANALYST');

  const { data: rules, isLoading, error, refetch } = useQuery({
    queryKey: ['rules'],
    queryFn: rulesApi.list,
  });

  const [drafts, setDrafts] = useState<Record<string, RuleDraft>>({});
  const [newCategoryInput, setNewCategoryInput] = useState<Record<string, string>>({});
  const [historyRule, setHistoryRule] = useState<RuleItem | null>(null);
  const [saveTarget, setSaveTarget] = useState<RuleItem | null>(null);
  const [changeNote, setChangeNote] = useState('');
  const [simResult, setSimResult] = useState<SimulateRulesResponse | null>(null);
  const [simTab, setSimTab] = useState('changed');

  useEffect(() => {
    if (!rules) return;
    const init: Record<string, RuleDraft> = {};
    for (const r of rules) {
      init[r.rule_key] = {
        threshold_value: r.threshold_value,
        point_weight: r.point_weight,
        params: JSON.parse(JSON.stringify(r.params || {})) as Record<string, unknown>,
        enabled: r.enabled,
      };
    }
    setDrafts(init);
  }, [rules]);

  const updateDraft = (ruleKey: string, updater: (prev: RuleDraft) => RuleDraft) => {
    setDrafts((prev) => {
      const current = prev[ruleKey];
      if (!current) return prev;
      return { ...prev, [ruleKey]: updater(current) };
    });
  };

  const isRuleDirty = (rule: RuleItem): boolean => {
    const d = drafts[rule.rule_key];
    if (!d) return false;
    return (
      d.enabled !== rule.enabled ||
      d.point_weight !== rule.point_weight ||
      d.threshold_value !== rule.threshold_value ||
      JSON.stringify(d.params) !== JSON.stringify(rule.params || {})
    );
  };

  const saveMutation = useMutation({
    mutationFn: ({ rule, note }: { rule: RuleItem; note: string }) => {
      const d = drafts[rule.rule_key];
      return rulesApi.update(rule.id, {
        threshold_value: d.threshold_value,
        point_weight: d.point_weight,
        params: d.params,
        enabled: d.enabled,
        change_note: note,
      });
    },
    onSuccess: async (updated) => {
      notifySuccess(`Rule ${updated.rule_key} updated to v${updated.version}`);
      setSaveTarget(null);
      setChangeNote('');
      setSimResult(null);
      await queryClient.invalidateQueries({ queryKey: ['rules'] });
    },
    onError: (err) => notifyError(err, 'Unable to save rule'),
  });

  const simulateMutation = useMutation({
    mutationFn: (patches: ProposedRulePatch[]) => rulesApi.simulate(patches),
    onSuccess: (res) => {
      setSimResult(res);
      notifySuccess(
        'Dry-run simulation complete',
        `Evaluated ${res.total_evaluated} transactions in memory.`,
      );
    },
    onError: (err) => notifyError(err, 'Simulation failed'),
  });

  function handleRunSimulation() {
    if (!rules) return;
    const dirtyRules = rules.filter(isRuleDirty);
    const targetRules = dirtyRules.length > 0 ? dirtyRules : rules;
    for (const r of targetRules) {
      const err = validateRuleDraft(r.rule_key, drafts[r.rule_key]);
      if (err) {
        notifyError(new Error(`${r.name}: ${err}`), 'Fix validation errors before simulating');
        return;
      }
    }
    const patches: ProposedRulePatch[] = targetRules.map((r) => ({
      rule_key: r.rule_key,
      threshold_value: drafts[r.rule_key].threshold_value,
      point_weight: drafts[r.rule_key].point_weight,
      params: drafts[r.rule_key].params,
      enabled: drafts[r.rule_key].enabled,
    }));
    simulateMutation.mutate(patches);
  }

  function handleResetAllDrafts() {
    if (!rules) return;
    const reset: Record<string, RuleDraft> = {};
    for (const r of rules) {
      reset[r.rule_key] = {
        threshold_value: r.threshold_value,
        point_weight: r.point_weight,
        params: JSON.parse(JSON.stringify(r.params || {})) as Record<string, unknown>,
        enabled: r.enabled,
      };
    }
    setDrafts(reset);
    setSimResult(null);
  }

  if (error) {
    const apiErr = error instanceof ApiError ? error : null;
    return (
      <ErrorState
        message={apiErr?.message ?? 'Failed to load scoring rules.'}
        requestId={apiErr?.requestId}
        onRetry={() => void refetch()}
      />
    );
  }

  const anyDirty = (rules ?? []).some(isRuleDirty);

  const tierChartData = simResult
    ? (['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const).map((tier) => ({
        tier,
        Before: simResult.tier_distribution_before[tier] ?? 0,
        Proposed: simResult.tier_distribution_after[tier] ?? 0,
      }))
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Rules &amp; Simulator</h1>
          <p className="mt-0.5 text-sm text-ink-muted">
            {isAdmin
              ? 'Tune deterministic rule weights and thresholds, preview portfolio impact in memory, then apply.'
              : 'Inspect active risk rules and simulate hypothetical changes safely (read-only).'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {anyDirty && (
            <Button variant="ghost" size="sm" onClick={handleResetAllDrafts}>
              <RotateCcw className="h-3.5 w-3.5" />
              Discard edits
            </Button>
          )}
          {canSimulate && (
            <Button
              variant="primary"
              loading={simulateMutation.isPending}
              onClick={handleRunSimulation}
            >
              <FlaskConical className="h-4 w-4" />
              Dry-Run Preview
            </Button>
          )}
        </div>
      </div>

      {/* Simulation Results Banner + Panel */}
      {simResult && (
        <Card className="border-amber-300">
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-t-card border-b border-amber-200 bg-amber-50 px-5 py-3 text-xs font-semibold text-amber-900"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
              <span>
                Preview only — nothing has been saved. Apply individual rule cards below to persist
                changes.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSimResult(null)}
              className="rounded px-2 py-1 text-amber-800 hover:bg-amber-100"
            >
              Dismiss preview
            </button>
          </div>

          <div className="space-y-5 p-5">
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-line bg-slate-50 p-3.5">
                <p className="text-xs text-ink-muted">Flagged (Current)</p>
                <p className="mt-1 text-2xl font-bold tabular-money text-ink">
                  {simResult.current_flagged_count}
                </p>
              </div>
              <div className="rounded-lg border border-line bg-slate-50 p-3.5">
                <p className="text-xs text-ink-muted">Flagged (Proposed)</p>
                <p className="mt-1 text-2xl font-bold tabular-money text-brand">
                  {simResult.proposed_flagged_count}
                </p>
              </div>
              <div className="rounded-lg border border-red-200 bg-red-50/60 p-3.5">
                <p className="text-xs text-[#B42318]">Newly Flagged</p>
                <p className="mt-1 text-2xl font-bold tabular-money text-[#B42318]">
                  +{simResult.newly_flagged_count}
                </p>
              </div>
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3.5">
                <p className="text-xs text-emerald-800">No Longer Flagged</p>
                <p className="mt-1 text-2xl font-bold tabular-money text-emerald-800">
                  -{simResult.no_longer_flagged_count}
                </p>
              </div>
            </div>

            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={tierChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E4E6EA" />
                  <XAxis dataKey="tier" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                  <RechartsTooltip />
                  <Legend />
                  <Bar dataKey="Before" fill="#64748B" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Proposed" fill="#E3262E" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div>
              <Tabs
                activeKey={simTab}
                onChange={setSimTab}
                tabs={[
                  { key: 'changed', label: 'Top Changed', badge: simResult.top_changed.length },
                  { key: 'newly', label: 'Newly Flagged', badge: simResult.newly_flagged.length },
                  {
                    key: 'cleared',
                    label: 'No Longer Flagged',
                    badge: simResult.no_longer_flagged.length,
                  },
                ]}
              />

              <div className="mt-3 max-h-64 overflow-y-auto rounded-lg border border-line">
                {(
                  simTab === 'newly'
                    ? simResult.newly_flagged
                    : simTab === 'cleared'
                      ? simResult.no_longer_flagged
                      : simResult.top_changed
                ).length === 0 ? (
                  <p className="p-4 text-xs text-ink-muted">No transactions in this impact bucket.</p>
                ) : (
                  <table className="min-w-full divide-y divide-line text-left text-xs">
                    <thead className="bg-slate-50 text-ink-muted">
                      <tr>
                        <th className="px-3 py-2">Txn Ref</th>
                        <th className="px-3 py-2">Customer</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                        <th className="px-3 py-2">Before</th>
                        <th className="px-3 py-2">Proposed</th>
                        <th className="px-3 py-2 text-right">Delta</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {(simTab === 'newly'
                        ? simResult.newly_flagged
                        : simTab === 'cleared'
                          ? simResult.no_longer_flagged
                          : simResult.top_changed
                      ).map((row) => (
                        <tr key={row.id}>
                          <td className="px-3 py-2 font-mono font-semibold text-ink">
                            {row.txn_ref}
                          </td>
                          <td className="px-3 py-2 text-ink">{row.customer_name}</td>
                          <td className="px-3 py-2 text-right">
                            <MoneyText paise={row.amount_paise} />
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-1.5">
                              <RiskTierBadge tier={row.current_tier} />
                              <span className="tabular-money">{row.current_score}</span>
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-1.5">
                              <RiskTierBadge tier={row.proposed_tier} />
                              <span className="tabular-money">{row.proposed_score}</span>
                            </div>
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-semibold tabular-money ${
                              row.score_delta > 0 ? 'text-[#B42318]' : 'text-[#1E9E63]'
                            }`}
                          >
                            {row.score_delta > 0 ? `+${row.score_delta}` : row.score_delta}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* Rules Cards */}
      <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-4 py-2.5 text-xs text-blue-900">
        <strong>How rule updates apply:</strong> Saved rule changes take effect immediately for all
        newly ingested transactions while preserving historical audit scores. Use{' '}
        <strong>Dry-Run Preview</strong> above to model impact across all stored transactions first.
      </div>
      {isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i} className="p-5">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="mt-3 h-12 w-full" />
            </Card>
          ))}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {(rules ?? []).map((rule) => {
            const draft = drafts[rule.rule_key];
            if (!draft) return null;
            const dirty = isRuleDirty(rule);
            const validationErr = validateRuleDraft(rule.rule_key, draft);
            const categories = Array.isArray(draft.params.categories)
              ? (draft.params.categories as string[])
              : null;

            return (
              <Card
                key={rule.id}
                className={`flex flex-col justify-between p-5 ${dirty ? 'ring-2 ring-brand/30' : ''}`}
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="break-words text-sm font-semibold text-ink">{rule.name}</h2>
                        <Badge className="bg-slate-100 font-mono text-ink border border-line">
                          v{rule.version}
                        </Badge>
                        {dirty && (
                          <Badge className="bg-amber-50 text-amber-800 border border-amber-200">
                            Modified
                          </Badge>
                        )}
                      </div>
                      <p className="mt-0.5 break-all font-mono text-[11px] text-ink-subtle">{rule.rule_key}</p>
                      <p className="mt-1.5 break-words text-xs leading-relaxed text-ink-muted">{rule.description}</p>
                    </div>

                    <label className="inline-flex cursor-pointer items-center gap-2 shrink-0">
                      <input
                        type="checkbox"
                        aria-label={`Enable ${rule.name}`}
                        checked={draft.enabled}
                        disabled={!canSimulate}
                        onChange={(e) =>
                          updateDraft(rule.rule_key, (p) => ({ ...p, enabled: e.target.checked }))
                        }
                        className="h-4 w-4 rounded border-line text-brand"
                      />
                      <span className="text-xs font-medium text-ink">
                        {draft.enabled ? 'Enabled' : 'Disabled'}
                      </span>
                    </label>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <Input
                      label="Point Weight (-100 to 100)"
                      type="number"
                      min={-100}
                      max={100}
                      step={1}
                      disabled={!canSimulate}
                      value={draft.point_weight}
                      onChange={(e) =>
                        updateDraft(rule.rule_key, (p) => ({
                          ...p,
                          point_weight: Number.parseInt(e.target.value || '0', 10),
                        }))
                      }
                    />

                    {rule.rule_key === 'AMOUNT_MULTIPLE' && (
                      <Input
                        label="Multiple Threshold (x avg)"
                        type="number"
                        min={1.1}
                        max={100}
                        step={0.5}
                        disabled={!canSimulate}
                        value={draft.threshold_value ?? 5}
                        onChange={(e) =>
                          updateDraft(rule.rule_key, (p) => ({
                            ...p,
                            threshold_value: Number.parseFloat(e.target.value || '0'),
                          }))
                        }
                      />
                    )}

                    {rule.rule_key === 'VELOCITY_BURST' && (
                      <>
                        <Input
                          label="Min Txn Count"
                          type="number"
                          min={2}
                          max={50}
                          disabled={!canSimulate}
                          value={draft.threshold_value ?? 4}
                          onChange={(e) =>
                            updateDraft(rule.rule_key, (p) => ({
                              ...p,
                              threshold_value: Number.parseInt(e.target.value || '2', 10),
                            }))
                          }
                        />
                        <Input
                          label="Window (minutes)"
                          type="number"
                          min={1}
                          max={1440}
                          disabled={!canSimulate}
                          value={Number(draft.params.window_minutes ?? 10)}
                          onChange={(e) =>
                            updateDraft(rule.rule_key, (p) => ({
                              ...p,
                              params: {
                                ...p.params,
                                window_minutes: Number.parseInt(e.target.value || '10', 10),
                              },
                            }))
                          }
                        />
                      </>
                    )}

                    {rule.rule_key === 'FIRST_HIGH_VALUE_RISKY' && (
                      <Input
                        label="Min Amount (paise)"
                        type="number"
                        min={10000}
                        step={100000}
                        disabled={!canSimulate}
                        value={draft.threshold_value ?? 5_000_000}
                        hint={`Equals ${formatINR(draft.threshold_value ?? 0)}`}
                        onChange={(e) =>
                          updateDraft(rule.rule_key, (p) => ({
                            ...p,
                            threshold_value: Number.parseInt(e.target.value || '0', 10),
                          }))
                        }
                      />
                    )}

                    {rule.rule_key === 'OFF_HOURS' && (
                      <div className="grid grid-cols-2 gap-2">
                        <Input
                          label="Start Hour (UTC)"
                          type="number"
                          min={0}
                          max={23}
                          disabled={!canSimulate}
                          value={Number(draft.params.start_hour ?? 0)}
                          onChange={(e) =>
                            updateDraft(rule.rule_key, (p) => ({
                              ...p,
                              params: {
                                ...p.params,
                                start_hour: Number.parseInt(e.target.value || '0', 10),
                              },
                            }))
                          }
                        />
                        <Input
                          label="End Hour (UTC)"
                          type="number"
                          min={0}
                          max={23}
                          disabled={!canSimulate}
                          value={Number(draft.params.end_hour ?? 5)}
                          onChange={(e) =>
                            updateDraft(rule.rule_key, (p) => ({
                              ...p,
                              params: {
                                ...p.params,
                                end_hour: Number.parseInt(e.target.value || '5', 10),
                              },
                            }))
                          }
                        />
                      </div>
                    )}
                  </div>

                  {categories && (
                    <div>
                      <p className="mb-1.5 text-xs font-medium text-ink">Risky Categories</p>
                      <div className="flex flex-wrap gap-1.5">
                        {categories.map((cat) => (
                          <span
                            key={cat}
                            className="inline-flex items-center gap-1 rounded-full border border-line bg-slate-100 px-2.5 py-0.5 text-xs text-ink"
                          >
                            {cat}
                            {canSimulate && (
                              <button
                                type="button"
                                aria-label={`Remove category ${cat}`}
                                onClick={() =>
                                  updateDraft(rule.rule_key, (p) => ({
                                    ...p,
                                    params: {
                                      ...p.params,
                                      categories: categories.filter((c) => c !== cat),
                                    },
                                  }))
                                }
                                className="rounded-full p-0.5 text-ink-subtle hover:text-ink"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </span>
                        ))}
                      </div>
                      {canSimulate && (
                        <div className="mt-2 flex gap-2">
                          <input
                            type="text"
                            placeholder="Add category (e.g. bullion)"
                            value={newCategoryInput[rule.rule_key] || ''}
                            onChange={(e) =>
                              setNewCategoryInput((prev) => ({
                                ...prev,
                                [rule.rule_key]: e.target.value,
                              }))
                            }
                            className="flex-1 rounded-lg border border-line px-2.5 py-1 text-xs"
                          />
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              const val = (newCategoryInput[rule.rule_key] || '')
                                .trim()
                                .toLowerCase();
                              if (!val || categories.includes(val)) return;
                              updateDraft(rule.rule_key, (p) => ({
                                ...p,
                                params: { ...p.params, categories: [...categories, val] },
                              }));
                              setNewCategoryInput((prev) => ({ ...prev, [rule.rule_key]: '' }));
                            }}
                          >
                            <Plus className="h-3 w-3" />
                            Add
                          </Button>
                        </div>
                      )}
                    </div>
                  )}

                  {validationErr && (
                    <p className="text-xs font-medium text-[#D92D20]">{validationErr}</p>
                  )}
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3.5 text-xs">
                  <span className="text-ink-subtle">
                    Edited by <strong>{rule.updated_by_username || 'system'}</strong> ·{' '}
                    {formatLocalDateTime(rule.updated_at)}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setHistoryRule(rule)}
                    >
                      <History className="h-3.5 w-3.5" />
                      History ({rule.versions.length})
                    </Button>
                    {isAdmin && (
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={!dirty || Boolean(validationErr)}
                        onClick={() => {
                          setChangeNote('');
                          setSaveTarget(rule);
                        }}
                      >
                        <Save className="h-3.5 w-3.5" />
                        Apply
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Version History Drawer */}
      <Drawer
        open={historyRule !== null}
        onClose={() => setHistoryRule(null)}
        title={historyRule ? `${historyRule.name} — Version History` : 'Rule History'}
        subtitle={historyRule ? historyRule.rule_key : undefined}
        widthClass="max-w-lg"
      >
        {historyRule && (
          <div className="space-y-3">
            {historyRule.versions.map((v) => (
              <div key={v.id} className="rounded-lg border border-line bg-slate-50 p-3.5 text-xs">
                <div className="flex items-center justify-between">
                  <Badge className="bg-white font-mono text-ink border border-line">
                    Version {v.version}
                  </Badge>
                  <span className="text-ink-subtle">{formatLocalDateTime(v.created_at)}</span>
                </div>
                <p className="mt-2 font-medium text-ink">{v.change_note}</p>
                <p className="mt-1 text-ink-muted">
                  Weight: <strong>{v.point_weight}</strong>
                  {v.threshold_value !== null && (
                    <>
                      {' '}
                      · Threshold: <strong>{v.threshold_value}</strong>
                    </>
                  )}{' '}
                  · Enabled: <strong>{v.enabled ? 'Yes' : 'No'}</strong>
                </p>
                <p className="mt-1 text-ink-subtle">
                  Changed by: @{v.changed_by_username || 'system'}
                </p>
              </div>
            ))}
          </div>
        )}
      </Drawer>

      {/* Apply Rule Confirmation Modal */}
      <Modal
        open={saveTarget !== null}
        onClose={() => setSaveTarget(null)}
        title={saveTarget ? `Apply changes to ${saveTarget.name}` : 'Apply rule'}
        description="Rule updates increment the policy version and are permanently written to the audit log."
        footer={
          <>
            <Button variant="secondary" onClick={() => setSaveTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={changeNote.trim().length < 5}
              loading={saveMutation.isPending}
              onClick={() => {
                if (saveTarget) {
                  saveMutation.mutate({ rule: saveTarget, note: changeNote.trim() });
                }
              }}
            >
              Confirm &amp; Apply
            </Button>
          </>
        }
      >
        <Textarea
          label="Change note (min 5 characters)"
          rows={3}
          value={changeNote}
          onChange={(e) => setChangeNote(e.target.value)}
          placeholder="Explain why this rule parameter is being adjusted…"
          error={
            changeNote.trim().length > 0 && changeNote.trim().length < 5
              ? 'Enter at least 5 characters.'
              : undefined
          }
        />
      </Modal>
    </div>
  );
}
