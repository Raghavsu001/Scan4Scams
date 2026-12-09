"""Deterministic, pure-function fraud & anomaly scoring rule engine."""

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Customer, Rule, Transaction, utc_now_iso
from app.services.audit import write_audit

TIER_ORDER = {"LOW": 0, "MEDIUM": 1, "HIGH": 2, "CRITICAL": 3}
DEFAULT_RISKY_CATEGORIES = ("crypto", "gambling", "wire_transfer", "gift_cards", "forex")


@dataclass(frozen=True)
class TransactionInput:
    txn_ref: str
    amount_paise: int
    merchant_name: str
    merchant_category: str
    channel: str
    device_id: str
    ip_address: str
    city: str
    country: str
    txn_time: str
    txn_id: int | None = None


@dataclass(frozen=True)
class CustomerProfile:
    id: int
    customer_code: str
    name: str
    home_city: str
    home_country: str
    avg_txn_paise: int
    typical_start_hour: int
    typical_end_hour: int
    known_devices: tuple[str, ...]
    known_cities: tuple[str, ...]
    total_prior_flags: int
    watchlist_status: str


@dataclass(frozen=True)
class PriorTransactionRef:
    txn_id: int | None
    txn_time: str
    merchant_category: str
    amount_paise: int


@dataclass(frozen=True)
class RuleSpec:
    rule_key: str
    name: str
    threshold_value: float | None
    point_weight: int
    params: dict[str, Any] = field(default_factory=dict)
    enabled: bool = True


@dataclass(frozen=True)
class RuleHit:
    rule_key: str
    name: str
    points: int
    detail: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "rule_key": self.rule_key,
            "name": self.name,
            "points": self.points,
            "detail": self.detail,
        }


@dataclass(frozen=True)
class ScoreResult:
    risk_score: int
    risk_tier: str
    breakdown: list[RuleHit]


def parse_iso_utc(ts: str) -> datetime:
    """Parse an ISO-8601 UTC string into an aware datetime."""
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def format_inr_plain(paise: int) -> str:
    """Format integer paise as human-readable INR string for rule explanation text."""
    neg = paise < 0
    abs_paise = abs(paise)
    rupees = abs_paise // 100
    rem_paise = abs_paise % 100
    s = str(rupees)
    if len(s) > 3:
        last3 = s[-3:]
        rest = s[:-3]
        groups: list[str] = []
        while len(rest) > 2:
            groups.insert(0, rest[-2:])
            rest = rest[:-2]
        if rest:
            groups.insert(0, rest)
        grouped = ",".join(groups) + "," + last3
    else:
        grouped = s
    prefix = "-₹" if neg else "₹"
    return f"{prefix}{grouped}.{rem_paise:02d}"


def tier_for_score(score: int) -> str:
    """Map clamped risk score (0-100) to deterministic risk tier."""
    if score >= 80:
        return "CRITICAL"
    if score >= 60:
        return "HIGH"
    if score >= 30:
        return "MEDIUM"
    return "LOW"


def _is_hour_in_range(hour: int, start_hour: int, end_hour: int) -> bool:
    if start_hour == end_hour:
        return False
    if start_hour < end_hour:
        return start_hour <= hour < end_hour
    return hour >= start_hour or hour < end_hour


def eval_amount_multiple(
    txn: TransactionInput,
    customer: CustomerProfile,
    rule: RuleSpec,
) -> RuleHit | None:
    if rule.threshold_value is None or customer.avg_txn_paise <= 0:
        return None
    threshold_dec = Decimal(str(rule.threshold_value))
    amount_dec = Decimal(txn.amount_paise)
    avg_dec = Decimal(customer.avg_txn_paise)
    if amount_dec >= threshold_dec * avg_dec:
        ratio = (amount_dec / avg_dec).quantize(Decimal("0.1"))
        return RuleHit(
            rule_key=rule.rule_key,
            name=rule.name,
            points=rule.point_weight,
            detail=(
                f"Amount {format_inr_plain(txn.amount_paise)} is {ratio}x customer average "
                f"of {format_inr_plain(customer.avg_txn_paise)} (threshold {threshold_dec}x)"
            ),
        )
    return None


def eval_velocity_burst(
    txn: TransactionInput,
    prior_txns: list[PriorTransactionRef],
    rule: RuleSpec,
) -> RuleHit | None:
    if rule.threshold_value is None:
        return None
    min_count = int(rule.threshold_value)
    window_minutes = int(rule.params.get("window_minutes", 10))
    txn_dt = parse_iso_utc(txn.txn_time)
    window_start = txn_dt - timedelta(minutes=window_minutes)

    in_window = 0
    for prior in prior_txns:
        if txn.txn_id is not None and prior.txn_id == txn.txn_id:
            continue
        p_dt = parse_iso_utc(prior.txn_time)
        if window_start <= p_dt <= txn_dt:
            in_window += 1

    total_in_window = in_window + 1
    if total_in_window >= min_count:
        return RuleHit(
            rule_key=rule.rule_key,
            name=rule.name,
            points=rule.point_weight,
            detail=f"{total_in_window} transactions within {window_minutes} minutes (threshold {min_count})",
        )
    return None


def eval_off_hours(txn: TransactionInput, rule: RuleSpec) -> RuleHit | None:
    start_hour = int(rule.params.get("start_hour", 0))
    end_hour = int(rule.params.get("end_hour", 5))
    txn_dt = parse_iso_utc(txn.txn_time)
    if _is_hour_in_range(txn_dt.hour, start_hour, end_hour):
        return RuleHit(
            rule_key=rule.rule_key,
            name=rule.name,
            points=rule.point_weight,
            detail=(
                f"Transaction occurred at {txn_dt.strftime('%H:%M')} UTC inside "
                f"off-hours window {start_hour:02d}:00-{end_hour:02d}:00 UTC"
            ),
        )
    return None


def eval_high_risk_category(txn: TransactionInput, rule: RuleSpec) -> RuleHit | None:
    raw_cats = rule.params.get("categories", list(DEFAULT_RISKY_CATEGORIES))
    risky_set = {str(c).strip().lower() for c in raw_cats}
    cat = txn.merchant_category.strip().lower()
    if cat in risky_set:
        return RuleHit(
            rule_key=rule.rule_key,
            name=rule.name,
            points=rule.point_weight,
            detail=f"Merchant category '{txn.merchant_category}' is classified as high-risk",
        )
    return None


def eval_new_device(
    txn: TransactionInput,
    customer: CustomerProfile,
    rule: RuleSpec,
) -> RuleHit | None:
    if txn.device_id not in customer.known_devices:
        return RuleHit(
            rule_key=rule.rule_key,
            name=rule.name,
            points=rule.point_weight,
            detail=f"Unrecognized device '{txn.device_id}' not in customer's known devices",
        )
    return None


def eval_location_jump(
    txn: TransactionInput,
    customer: CustomerProfile,
    rule: RuleSpec,
) -> RuleHit | None:
    known_cities_lower = {c.strip().lower() for c in customer.known_cities}
    city_unknown = txn.city.strip().lower() not in known_cities_lower
    country_mismatch = txn.country.strip().lower() != customer.home_country.strip().lower()
    if city_unknown or country_mismatch:
        return RuleHit(
            rule_key=rule.rule_key,
            name=rule.name,
            points=rule.point_weight,
            detail=(
                f"Location '{txn.city}, {txn.country}' differs from known locations "
                f"({', '.join(customer.known_cities) or customer.home_city})"
            ),
        )
    return None


def eval_first_high_value_risky(
    txn: TransactionInput,
    prior_txns: list[PriorTransactionRef],
    rule: RuleSpec,
) -> RuleHit | None:
    if rule.threshold_value is None:
        return None
    threshold_paise = int(rule.threshold_value)
    raw_cats = rule.params.get("categories", list(DEFAULT_RISKY_CATEGORIES))
    risky_set = {str(c).strip().lower() for c in raw_cats}
    cat = txn.merchant_category.strip().lower()
    if cat not in risky_set or txn.amount_paise < threshold_paise:
        return None

    txn_dt = parse_iso_utc(txn.txn_time)
    had_prior_in_cat = any(
        prior.merchant_category.strip().lower() == cat
        and parse_iso_utc(prior.txn_time) < txn_dt
        and (txn.txn_id is None or prior.txn_id != txn.txn_id)
        for prior in prior_txns
    )
    if not had_prior_in_cat:
        return RuleHit(
            rule_key=rule.rule_key,
            name=rule.name,
            points=rule.point_weight,
            detail=(
                f"First-ever '{txn.merchant_category}' purchase at "
                f"{format_inr_plain(txn.amount_paise)} (>= {format_inr_plain(threshold_paise)} threshold)"
            ),
        )
    return None


def eval_merchant_category_mismatch(
    txn: TransactionInput,
    customer: CustomerProfile,
    prior_txns: list[PriorTransactionRef],
    rule: RuleSpec,
) -> RuleHit | None:
    if txn.amount_paise <= customer.avg_txn_paise:
        return None
    cat = txn.merchant_category.strip().lower()
    txn_dt = parse_iso_utc(txn.txn_time)
    seen_before = any(
        prior.merchant_category.strip().lower() == cat
        and parse_iso_utc(prior.txn_time) < txn_dt
        and (txn.txn_id is None or prior.txn_id != txn.txn_id)
        for prior in prior_txns
    )
    if not seen_before:
        return RuleHit(
            rule_key=rule.rule_key,
            name=rule.name,
            points=rule.point_weight,
            detail=(
                f"First transaction in category '{txn.merchant_category}' with amount "
                f"{format_inr_plain(txn.amount_paise)} above customer average "
                f"{format_inr_plain(customer.avg_txn_paise)}"
            ),
        )
    return None


def eval_watchlist_match(customer: CustomerProfile, rule: RuleSpec) -> RuleHit | None:
    if customer.watchlist_status == "WATCHLIST":
        return RuleHit(
            rule_key=rule.rule_key,
            name=rule.name,
            points=rule.point_weight,
            detail=f"Customer {customer.customer_code} is on the internal watchlist",
        )
    return None


def eval_allowlist_discount(customer: CustomerProfile, rule: RuleSpec) -> RuleHit | None:
    if customer.watchlist_status == "ALLOWLIST":
        return RuleHit(
            rule_key=rule.rule_key,
            name=rule.name,
            points=rule.point_weight,
            detail=f"Customer {customer.customer_code} is on the verified allowlist",
        )
    return None


def evaluate_transaction(
    txn: TransactionInput,
    customer: CustomerProfile,
    prior_txns: list[PriorTransactionRef],
    rules: list[RuleSpec],
) -> ScoreResult:
    """Pure evaluation of all enabled rules against a transaction and customer context."""
    hits: list[RuleHit] = []
    raw_score = 0

    for rule in rules:
        if not rule.enabled:
            continue
        hit: RuleHit | None = None
        if rule.rule_key == "AMOUNT_MULTIPLE":
            hit = eval_amount_multiple(txn, customer, rule)
        elif rule.rule_key == "VELOCITY_BURST":
            hit = eval_velocity_burst(txn, prior_txns, rule)
        elif rule.rule_key == "OFF_HOURS":
            hit = eval_off_hours(txn, rule)
        elif rule.rule_key == "HIGH_RISK_CATEGORY":
            hit = eval_high_risk_category(txn, rule)
        elif rule.rule_key == "NEW_DEVICE":
            hit = eval_new_device(txn, customer, rule)
        elif rule.rule_key == "LOCATION_JUMP":
            hit = eval_location_jump(txn, customer, rule)
        elif rule.rule_key == "FIRST_HIGH_VALUE_RISKY":
            hit = eval_first_high_value_risky(txn, prior_txns, rule)
        elif rule.rule_key == "MERCHANT_CATEGORY_MISMATCH":
            hit = eval_merchant_category_mismatch(txn, customer, prior_txns, rule)
        elif rule.rule_key == "WATCHLIST_MATCH":
            hit = eval_watchlist_match(customer, rule)
        elif rule.rule_key == "ALLOWLIST_DISCOUNT":
            hit = eval_allowlist_discount(customer, rule)

        if hit is not None:
            hits.append(hit)
            raw_score += hit.points

    clamped = max(0, min(100, raw_score))
    return ScoreResult(risk_score=clamped, risk_tier=tier_for_score(clamped), breakdown=hits)


def to_customer_profile(customer: Customer) -> CustomerProfile:
    return CustomerProfile(
        id=customer.id,
        customer_code=customer.customer_code,
        name=customer.name,
        home_city=customer.home_city,
        home_country=customer.home_country,
        avg_txn_paise=customer.avg_txn_paise,
        typical_start_hour=customer.typical_start_hour,
        typical_end_hour=customer.typical_end_hour,
        known_devices=tuple(customer.known_devices or []),
        known_cities=tuple(customer.known_cities or []),
        total_prior_flags=customer.total_prior_flags,
        watchlist_status=customer.watchlist_status,
    )


def to_rule_spec(rule: Rule) -> RuleSpec:
    return RuleSpec(
        rule_key=rule.rule_key,
        name=rule.name,
        threshold_value=rule.threshold_value,
        point_weight=rule.point_weight,
        params=dict(rule.params or {}),
        enabled=rule.enabled,
    )


def to_txn_input(txn: Transaction) -> TransactionInput:
    return TransactionInput(
        txn_id=txn.id,
        txn_ref=txn.txn_ref,
        amount_paise=txn.amount_paise,
        merchant_name=txn.merchant_name,
        merchant_category=txn.merchant_category,
        channel=txn.channel,
        device_id=txn.device_id,
        ip_address=txn.ip_address,
        city=txn.city,
        country=txn.country,
        txn_time=txn.txn_time,
    )


def score_transaction(
    db: Session,
    txn: Transaction,
    actor_id: int | None = None,
    request_id: str | None = None,
    write_audit_log: bool = True,
    rules_cache: list[RuleSpec] | None = None,
) -> ScoreResult:
    """Load DB context, score a transaction via the pure engine, persist results, and audit."""
    customer = db.get(Customer, txn.customer_id)
    if customer is None:
        raise ValueError(f"Customer {txn.customer_id} not found for transaction {txn.txn_ref}")

    if rules_cache is None:
        db_rules = list(db.scalars(select(Rule).order_by(Rule.id.asc())).all())
        rule_specs = [to_rule_spec(r) for r in db_rules]
    else:
        rule_specs = rules_cache

    prior_rows = list(
        db.scalars(
            select(Transaction)
            .where(Transaction.customer_id == txn.customer_id)
            .where(Transaction.txn_time <= txn.txn_time)
        ).all()
    )
    prior_refs = [
        PriorTransactionRef(
            txn_id=p.id,
            txn_time=p.txn_time,
            merchant_category=p.merchant_category,
            amount_paise=p.amount_paise,
        )
        for p in prior_rows
        if p.id != txn.id
    ]

    result = evaluate_transaction(
        txn=to_txn_input(txn),
        customer=to_customer_profile(customer),
        prior_txns=prior_refs,
        rules=rule_specs,
    )
    txn.risk_score = result.risk_score
    txn.risk_tier = result.risk_tier
    txn.score_breakdown = [h.to_dict() for h in result.breakdown]
    txn.scored_at = utc_now_iso()

    if write_audit_log:
        write_audit(
            db=db,
            actor_id=actor_id,
            event_type="TRANSACTION_SCORED",
            entity_type="TRANSACTION",
            entity_id=txn.id or txn.txn_ref,
            details={
                "txn_ref": txn.txn_ref,
                "risk_score": result.risk_score,
                "risk_tier": result.risk_tier,
                "triggered_rules": [h.rule_key for h in result.breakdown],
            },
            request_id=request_id,
        )

    return result


def compute_behavior_shifts(
    txn: Transaction,
    customer: Customer,
    prior_txns: list[Transaction],
    rules: list[Rule],
) -> dict[str, bool]:
    """Compute customer behavior-shift indicators for the transaction detail drawer."""
    profile = to_customer_profile(customer)
    txn_in = to_txn_input(txn)
    prior_refs = [
        PriorTransactionRef(
            txn_id=p.id,
            txn_time=p.txn_time,
            merchant_category=p.merchant_category,
            amount_paise=p.amount_paise,
        )
        for p in prior_txns
        if p.id != txn.id
    ]
    rule_map = {r.rule_key: to_rule_spec(r) for r in rules}

    def _rule_or_default(key: str, threshold: float | None = None, params: dict[str, Any] | None = None) -> RuleSpec:
        if key in rule_map:
            return rule_map[key]
        return RuleSpec(rule_key=key, name=key, threshold_value=threshold, point_weight=1, params=params or {})

    return {
        "is_new_device": eval_new_device(txn_in, profile, _rule_or_default("NEW_DEVICE")) is not None,
        "is_location_jump": eval_location_jump(txn_in, profile, _rule_or_default("LOCATION_JUMP")) is not None,
        "is_first_high_value_risky": eval_first_high_value_risky(
            txn_in,
            prior_refs,
            _rule_or_default("FIRST_HIGH_VALUE_RISKY", 5_000_000, {"categories": list(DEFAULT_RISKY_CATEGORIES)}),
        )
        is not None,
        "is_off_hours": eval_off_hours(
            txn_in, _rule_or_default("OFF_HOURS", None, {"start_hour": 0, "end_hour": 5})
        )
        is not None,
        "is_category_mismatch": eval_merchant_category_mismatch(
            txn_in, profile, prior_refs, _rule_or_default("MERCHANT_CATEGORY_MISMATCH")
        )
        is not None,
    }
