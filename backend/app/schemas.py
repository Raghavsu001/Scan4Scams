"""Pydantic v2 request and response schemas for SentinelPay Risk Console."""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

RoleType = Literal["ADMIN", "ANALYST", "VIEWER"]
ChannelType = Literal["CARD", "UPI", "NETBANKING", "ATM"]
RiskTierType = Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
TxnStatusType = Literal["PENDING", "APPROVED", "ON_HOLD", "FLAGGED"]
DecisionType = Literal["APPROVED", "ON_HOLD", "FLAGGED"]
CaseStatusType = Literal["OPEN", "IN_REVIEW", "CLOSED"]
WatchlistType = Literal["NONE", "WATCHLIST", "ALLOWLIST"]
TagType = Literal[
    "velocity_spike",
    "unusual_hour",
    "amount_outlier",
    "watchlist_match",
    "new_device",
    "location_jump",
    "category_mismatch",
    "other",
]


# --- Auth ---


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    full_name: str
    email: str
    role: RoleType
    is_active: bool
    failed_attempts: int
    locked_until: str | None = None
    last_login_at: str | None = None
    created_at: str


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_at: str
    user: UserOut


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=10, max_length=128)


class SignUpRequest(BaseModel):
    username: str = Field(min_length=3, max_length=64, pattern=r"^[a-zA-Z0-9._-]+$")
    full_name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=160, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=10, max_length=128)
    role: Literal["VIEWER", "ANALYST"] = "VIEWER"


class ForgotPasswordRequest(BaseModel):
    identifier: str = Field(min_length=3, max_length=160)


class ForgotPasswordResponse(BaseModel):
    status: str = "ok"
    message: str
    expires_in_minutes: int
    dev_reset_token: str | None = None


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=10, max_length=256)
    new_password: str = Field(min_length=10, max_length=128)


# --- Users (Admin) ---


class UserCreateRequest(BaseModel):
    username: str = Field(min_length=3, max_length=64, pattern=r"^[a-zA-Z0-9._-]+$")
    full_name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=5, max_length=160, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    role: RoleType
    password: str = Field(min_length=10, max_length=128)


class UserUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=120)
    role: RoleType | None = None
    is_active: bool | None = None
    reset_password: str | None = Field(default=None, min_length=10, max_length=128)


# --- Customers ---


class CustomerSnapshot(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    customer_code: str
    name: str
    home_city: str
    home_country: str
    avg_txn_paise: int
    typical_start_hour: int
    typical_end_hour: int
    known_devices: list[str]
    known_cities: list[str]
    total_prior_flags: int
    watchlist_status: WatchlistType


# --- Transactions ---


class ScoreBreakdownItem(BaseModel):
    rule_key: str
    name: str
    points: int
    detail: str


class TransactionCreateRequest(BaseModel):
    txn_ref: str | None = Field(default=None, max_length=40)
    customer_id: int | None = None
    customer_code: str | None = Field(default=None, max_length=32)
    amount_paise: int = Field(gt=0, le=10_000_000_000)
    currency: str = Field(default="INR", min_length=3, max_length=8)
    merchant_name: str = Field(min_length=1, max_length=120)
    merchant_category: str = Field(min_length=1, max_length=64)
    channel: ChannelType
    device_id: str = Field(min_length=1, max_length=64)
    ip_address: str = Field(min_length=3, max_length=64)
    city: str = Field(min_length=1, max_length=64)
    country: str = Field(default="India", min_length=1, max_length=64)
    txn_time: str | None = None


class TransactionListItem(BaseModel):
    id: int
    txn_ref: str
    customer_id: int
    customer_code: str
    customer_name: str
    amount_paise: int
    currency: str
    merchant_name: str
    merchant_category: str
    channel: ChannelType
    device_id: str
    ip_address: str
    city: str
    country: str
    txn_time: str
    risk_score: int
    risk_tier: RiskTierType
    status: TxnStatusType
    case_id: int | None = None
    case_ref: str | None = None
    sla_due_at: str | None = None
    sla_remaining_seconds: int | None = None
    sla_breached: bool | None = None
    score_breakdown: list[ScoreBreakdownItem]
    created_at: str
    scored_at: str | None = None


class PaginatedTransactionsResponse(BaseModel):
    items: list[TransactionListItem]
    total: int
    page: int
    page_size: int


class NoteOut(BaseModel):
    id: int
    entity_type: str
    entity_id: int
    author_id: int
    author_username: str
    author_name: str
    body: str
    created_at: str


class TagOut(BaseModel):
    id: int
    entity_type: str
    entity_id: int
    tag: str
    added_by: int
    added_by_username: str
    created_at: str


class ReviewActionOut(BaseModel):
    id: int
    transaction_id: int
    previous_status: str
    new_status: str
    analyst_id: int
    analyst_username: str
    analyst_name: str
    note: str | None = None
    created_at: str


class BehaviorShiftFlags(BaseModel):
    is_new_device: bool
    is_location_jump: bool
    is_first_high_value_risky: bool
    is_off_hours: bool
    is_category_mismatch: bool


class RecentCustomerTxn(BaseModel):
    id: int
    txn_ref: str
    amount_paise: int
    merchant_name: str
    merchant_category: str
    city: str
    device_id: str
    txn_time: str
    risk_score: int
    risk_tier: RiskTierType
    status: TxnStatusType


class TransactionDetailResponse(TransactionListItem):
    customer: CustomerSnapshot
    behavior_shifts: BehaviorShiftFlags
    recent_transactions: list[RecentCustomerTxn]
    notes: list[NoteOut]
    tags: list[TagOut]
    review_history: list[ReviewActionOut]


class DecisionRequest(BaseModel):
    decision: DecisionType
    note: str | None = Field(default=None, max_length=1000)


class NoteCreateRequest(BaseModel):
    body: str = Field(min_length=1, max_length=2000)


class TagCreateRequest(BaseModel):
    tag: TagType


class BatchRowResult(BaseModel):
    row: int
    status: Literal["created", "rejected"]
    transaction_id: int | None = None
    txn_ref: str | None = None
    risk_score: int | None = None
    risk_tier: RiskTierType | None = None
    errors: list[str] = Field(default_factory=list)


class BatchCreateResponse(BaseModel):
    total_rows: int
    created_count: int
    rejected_count: int
    results: list[BatchRowResult]


# --- Cases ---


class CaseListItem(BaseModel):
    id: int
    case_ref: str
    customer_id: int
    customer_code: str
    customer_name: str
    title: str
    severity: RiskTierType
    status: CaseStatusType
    assigned_to: int | None = None
    assignee_username: str | None = None
    assignee_name: str | None = None
    sla_due_at: str
    sla_remaining_seconds: int
    sla_breached: bool
    opened_at: str
    closed_at: str | None = None
    total_amount_paise: int
    txn_count: int
    created_at: str


class PaginatedCasesResponse(BaseModel):
    items: list[CaseListItem]
    total: int
    page: int
    page_size: int


class CaseDetailResponse(CaseListItem):
    customer: CustomerSnapshot
    transactions: list[TransactionListItem]
    notes: list[NoteOut]


class CaseUpdateRequest(BaseModel):
    assigned_to: int | None = None
    unassign: bool = False
    status: CaseStatusType | None = None
    note: str | None = Field(default=None, max_length=2000)


# --- Rules & Simulation ---


class RuleVersionOut(BaseModel):
    id: int
    rule_id: int
    version: int
    threshold_value: float | None = None
    point_weight: int
    params: dict[str, Any]
    enabled: bool
    changed_by: int | None = None
    changed_by_username: str | None = None
    change_note: str
    created_at: str


class RuleOut(BaseModel):
    id: int
    rule_key: str
    name: str
    description: str
    threshold_value: float | None = None
    point_weight: int
    params: dict[str, Any]
    enabled: bool
    version: int
    updated_by: int | None = None
    updated_by_username: str | None = None
    updated_at: str
    versions: list[RuleVersionOut] = Field(default_factory=list)


class RuleUpdateRequest(BaseModel):
    threshold_value: float | None = None
    point_weight: int = Field(ge=-100, le=100)
    params: dict[str, Any] = Field(default_factory=dict)
    enabled: bool
    change_note: str = Field(min_length=5, max_length=500)


class ProposedRulePatch(BaseModel):
    rule_key: str
    threshold_value: float | None = None
    point_weight: int | None = Field(default=None, ge=-100, le=100)
    params: dict[str, Any] | None = None
    enabled: bool | None = None


class SimulateRulesRequest(BaseModel):
    rules: list[ProposedRulePatch] = Field(min_length=1)


class SimulatedTxnDiff(BaseModel):
    id: int
    txn_ref: str
    customer_name: str
    amount_paise: int
    merchant_name: str
    current_score: int
    proposed_score: int
    score_delta: int
    current_tier: RiskTierType
    proposed_tier: RiskTierType


class SimulateRulesResponse(BaseModel):
    total_evaluated: int
    current_flagged_count: int
    proposed_flagged_count: int
    newly_flagged_count: int
    no_longer_flagged_count: int
    tier_distribution_before: dict[str, int]
    tier_distribution_after: dict[str, int]
    newly_flagged: list[SimulatedTxnDiff]
    no_longer_flagged: list[SimulatedTxnDiff]
    top_changed: list[SimulatedTxnDiff]


# --- Audit & API Logs ---


class AuditLogOut(BaseModel):
    id: int
    actor_id: int | None = None
    actor_username: str | None = None
    actor_role: str | None = None
    event_type: str
    entity_type: str
    entity_id: str | None = None
    details: dict[str, Any]
    request_id: str | None = None
    created_at: str


class PaginatedAuditLogsResponse(BaseModel):
    items: list[AuditLogOut]
    total: int
    page: int
    page_size: int


class ApiLogOut(BaseModel):
    id: int
    request_id: str
    timestamp: str
    method: str
    path: str
    query_string: str
    user_id: int | None = None
    user_role: str | None = None
    client_ip: str
    request_body: str | None = None
    status_code: int
    response_body: str | None = None
    duration_ms: float
    error_message: str | None = None
    created_at: str


class PaginatedApiLogsResponse(BaseModel):
    items: list[ApiLogOut]
    total: int
    page: int
    page_size: int


# --- Metrics ---


class DailyTrendPoint(BaseModel):
    date: str
    total_count: int
    flagged_count: int
    total_amount_paise: int
    flagged_amount_paise: int


class TopRuleMetric(BaseModel):
    rule_key: str
    name: str
    trigger_count: int


class MetricsResponse(BaseModel):
    total_volume_paise: int
    previous_volume_paise: int
    transaction_count: int
    previous_transaction_count: int
    pending_queue_count: int
    flag_rate_pct: float
    previous_flag_rate_pct: float
    flagged_value_paise: int
    previous_flagged_value_paise: int
    sla_breached_case_count: int
    open_case_count: int
    tier_distribution: dict[str, int]
    status_counts: dict[str, int]
    daily_trend: list[DailyTrendPoint]
    top_triggered_rules: list[TopRuleMetric]
    generated_at: str


# --- Admin ---


class AdminResetRequest(BaseModel):
    confirm: str


class AdminActionResponse(BaseModel):
    status: str
    message: str
    summary: dict[str, int] = Field(default_factory=dict)
