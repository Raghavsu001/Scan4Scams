export type Role = 'ADMIN' | 'ANALYST' | 'VIEWER';
export type Channel = 'CARD' | 'UPI' | 'NETBANKING' | 'ATM';
export type RiskTier = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type TxnStatus = 'PENDING' | 'APPROVED' | 'ON_HOLD' | 'FLAGGED';
export type Decision = 'APPROVED' | 'ON_HOLD' | 'FLAGGED';
export type CaseStatus = 'OPEN' | 'IN_REVIEW' | 'CLOSED';
export type WatchlistStatus = 'NONE' | 'WATCHLIST' | 'ALLOWLIST';

export type ReasonTag =
  | 'velocity_spike'
  | 'unusual_hour'
  | 'amount_outlier'
  | 'watchlist_match'
  | 'new_device'
  | 'location_jump'
  | 'category_mismatch'
  | 'other';

export const ALL_REASON_TAGS: ReasonTag[] = [
  'velocity_spike',
  'unusual_hour',
  'amount_outlier',
  'watchlist_match',
  'new_device',
  'location_jump',
  'category_mismatch',
  'other',
];

export interface User {
  id: number;
  username: string;
  full_name: string;
  email: string;
  role: Role;
  is_active: boolean;
  failed_attempts: number;
  locked_until: string | null;
  last_login_at: string | null;
  created_at: string;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
  expires_at: string;
  user: User;
}

export interface CustomerSnapshot {
  id: number;
  customer_code: string;
  name: string;
  home_city: string;
  home_country: string;
  avg_txn_paise: number;
  typical_start_hour: number;
  typical_end_hour: number;
  known_devices: string[];
  known_cities: string[];
  total_prior_flags: number;
  watchlist_status: WatchlistStatus;
}

export interface ScoreBreakdownItem {
  rule_key: string;
  name: string;
  points: number;
  detail: string;
}

export interface TransactionListItem {
  id: number;
  txn_ref: string;
  customer_id: number;
  customer_code: string;
  customer_name: string;
  amount_paise: number;
  currency: string;
  merchant_name: string;
  merchant_category: string;
  channel: Channel;
  device_id: string;
  ip_address: string;
  city: string;
  country: string;
  txn_time: string;
  risk_score: number;
  risk_tier: RiskTier;
  status: TxnStatus;
  case_id: number | null;
  case_ref: string | null;
  sla_due_at: string | null;
  sla_remaining_seconds: number | null;
  sla_breached: boolean | null;
  score_breakdown: ScoreBreakdownItem[];
  created_at: string;
  scored_at: string | null;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface NoteItem {
  id: number;
  entity_type: string;
  entity_id: number;
  author_id: number;
  author_username: string;
  author_name: string;
  body: string;
  created_at: string;
}

export interface TagItem {
  id: number;
  entity_type: string;
  entity_id: number;
  tag: ReasonTag;
  added_by: number;
  added_by_username: string;
  created_at: string;
}

export interface ReviewActionItem {
  id: number;
  transaction_id: number;
  previous_status: string;
  new_status: string;
  analyst_id: number;
  analyst_username: string;
  analyst_name: string;
  note: string | null;
  created_at: string;
}

export interface BehaviorShiftFlags {
  is_new_device: boolean;
  is_location_jump: boolean;
  is_first_high_value_risky: boolean;
  is_off_hours: boolean;
  is_category_mismatch: boolean;
}

export interface RecentCustomerTxn {
  id: number;
  txn_ref: string;
  amount_paise: number;
  merchant_name: string;
  merchant_category: string;
  city: string;
  device_id: string;
  txn_time: string;
  risk_score: number;
  risk_tier: RiskTier;
  status: TxnStatus;
}

export interface TransactionDetail extends TransactionListItem {
  customer: CustomerSnapshot;
  behavior_shifts: BehaviorShiftFlags;
  recent_transactions: RecentCustomerTxn[];
  notes: NoteItem[];
  tags: TagItem[];
  review_history: ReviewActionItem[];
}

export interface CaseListItem {
  id: number;
  case_ref: string;
  customer_id: number;
  customer_code: string;
  customer_name: string;
  title: string;
  severity: RiskTier;
  status: CaseStatus;
  assigned_to: number | null;
  assignee_username: string | null;
  assignee_name: string | null;
  sla_due_at: string;
  sla_remaining_seconds: number;
  sla_breached: boolean;
  opened_at: string;
  closed_at: string | null;
  total_amount_paise: number;
  txn_count: number;
  created_at: string;
}

export interface CaseDetail extends CaseListItem {
  customer: CustomerSnapshot;
  transactions: TransactionListItem[];
  notes: NoteItem[];
}

export interface RuleVersionItem {
  id: number;
  rule_id: number;
  version: number;
  threshold_value: number | null;
  point_weight: number;
  params: Record<string, unknown>;
  enabled: boolean;
  changed_by: number | null;
  changed_by_username: string | null;
  change_note: string;
  created_at: string;
}

export interface RuleItem {
  id: number;
  rule_key: string;
  name: string;
  description: string;
  threshold_value: number | null;
  point_weight: number;
  params: Record<string, unknown>;
  enabled: boolean;
  version: number;
  updated_by: number | null;
  updated_by_username: string | null;
  updated_at: string;
  versions: RuleVersionItem[];
}

export interface ProposedRulePatch {
  rule_key: string;
  threshold_value?: number | null;
  point_weight?: number;
  params?: Record<string, unknown>;
  enabled?: boolean;
}

export interface SimulatedTxnDiff {
  id: number;
  txn_ref: string;
  customer_name: string;
  amount_paise: number;
  merchant_name: string;
  current_score: number;
  proposed_score: number;
  score_delta: number;
  current_tier: RiskTier;
  proposed_tier: RiskTier;
}

export interface SimulateRulesResponse {
  total_evaluated: number;
  current_flagged_count: number;
  proposed_flagged_count: number;
  newly_flagged_count: number;
  no_longer_flagged_count: number;
  tier_distribution_before: Record<RiskTier, number>;
  tier_distribution_after: Record<RiskTier, number>;
  newly_flagged: SimulatedTxnDiff[];
  no_longer_flagged: SimulatedTxnDiff[];
  top_changed: SimulatedTxnDiff[];
}

export interface AuditLogItem {
  id: number;
  actor_id: number | null;
  actor_username: string | null;
  actor_role: string | null;
  event_type: string;
  entity_type: string;
  entity_id: string | null;
  details: Record<string, unknown>;
  request_id: string | null;
  created_at: string;
}

export interface ApiLogItem {
  id: number;
  request_id: string;
  timestamp: string;
  method: string;
  path: string;
  query_string: string;
  user_id: number | null;
  user_role: string | null;
  client_ip: string;
  request_body: string | null;
  status_code: number;
  response_body: string | null;
  duration_ms: number;
  error_message: string | null;
  created_at: string;
}

export interface DailyTrendPoint {
  date: string;
  total_count: number;
  flagged_count: number;
  total_amount_paise: number;
  flagged_amount_paise: number;
}

export interface TopRuleMetric {
  rule_key: string;
  name: string;
  trigger_count: number;
}

export interface MetricsResponse {
  total_volume_paise: number;
  previous_volume_paise: number;
  transaction_count: number;
  previous_transaction_count: number;
  pending_queue_count: number;
  flag_rate_pct: number;
  previous_flag_rate_pct: number;
  flagged_value_paise: number;
  previous_flagged_value_paise: number;
  sla_breached_case_count: number;
  open_case_count: number;
  tier_distribution: Record<RiskTier, number>;
  status_counts: Record<TxnStatus, number>;
  daily_trend: DailyTrendPoint[];
  top_triggered_rules: TopRuleMetric[];
  generated_at: string;
}

export interface BatchRowResult {
  row: number;
  status: 'created' | 'rejected';
  transaction_id: number | null;
  txn_ref: string | null;
  risk_score: number | null;
  risk_tier: RiskTier | null;
  errors: string[];
}

export interface BatchCreateResponse {
  total_rows: number;
  created_count: number;
  rejected_count: number;
  results: BatchRowResult[];
}

export interface AdminActionResponse {
  status: string;
  message: string;
  summary: Record<string, number>;
}
