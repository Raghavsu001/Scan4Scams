"""Case auto-grouping, severity bumping, and SLA calculation service."""

from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Case, Customer, Transaction, utc_now_iso
from app.services.audit import write_audit
from app.services.rule_engine import TIER_ORDER, parse_iso_utc

SLA_HOURS_BY_SEVERITY = {
    "CRITICAL": 1,
    "HIGH": 4,
    "MEDIUM": 24,
    "LOW": 72,
}

ORDER_TO_TIER = {v: k for k, v in TIER_ORDER.items()}


def bump_severity(tier: str) -> str:
    """Bump severity by one level, capped at CRITICAL."""
    idx = TIER_ORDER.get(tier, 0)
    return ORDER_TO_TIER[min(3, idx + 1)]


def compute_sla_due_iso(opened_at_iso: str, severity: str) -> str:
    """Compute SLA due ISO timestamp from opened_at and severity."""
    opened_dt = parse_iso_utc(opened_at_iso)
    hours = SLA_HOURS_BY_SEVERITY.get(severity, 24)
    return (opened_dt + timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")


def compute_sla_status(case: Case, now_utc: datetime | None = None) -> tuple[int, bool]:
    """Return (sla_remaining_seconds, sla_breached) for a case."""
    due_dt = parse_iso_utc(case.sla_due_at)
    if case.status == "CLOSED":
        if case.closed_at:
            closed_dt = parse_iso_utc(case.closed_at)
            return 0, closed_dt > due_dt
        return 0, False
    ref_now = now_utc or datetime.now(UTC)
    delta_seconds = int((due_dt - ref_now).total_seconds())
    return delta_seconds, delta_seconds < 0


def _next_case_ref(db: Session) -> str:
    max_id = db.scalar(select(func.max(Case.id))) or 0
    return f"CASE-{max_id + 1:06d}"


def recalculate_case_metrics(db: Session, case: Case, customer: Customer) -> None:
    """Recompute case txn_count, total_amount_paise, severity (with 10x bump), and SLA due."""
    txns = list(db.scalars(select(Transaction).where(Transaction.case_id == case.id)).all())
    if not txns:
        return
    case.txn_count = len(txns)
    case.total_amount_paise = sum(t.amount_paise for t in txns)
    highest_idx = max(TIER_ORDER.get(t.risk_tier, 0) for t in txns)
    severity = ORDER_TO_TIER[highest_idx]
    if customer.avg_txn_paise > 0 and case.total_amount_paise > 10 * customer.avg_txn_paise:
        severity = bump_severity(severity)
    case.severity = severity
    case.sla_due_at = compute_sla_due_iso(case.opened_at, case.severity)


def attach_or_create_case(
    db: Session,
    txn: Transaction,
    actor_id: int | None = None,
    request_id: str | None = None,
    write_audit_log: bool = True,
) -> Case | None:
    """Auto-group MEDIUM+ transactions into customer's open case (within 24h) or create a new case."""
    if TIER_ORDER.get(txn.risk_tier, 0) < TIER_ORDER["MEDIUM"]:
        return None

    customer = db.get(Customer, txn.customer_id)
    if customer is None:
        return None

    txn_dt = parse_iso_utc(txn.txn_time)
    cutoff_iso = (txn_dt - timedelta(hours=24)).strftime("%Y-%m-%dT%H:%M:%SZ")

    existing_case = db.scalar(
        select(Case)
        .where(Case.customer_id == txn.customer_id)
        .where(Case.status.in_(["OPEN", "IN_REVIEW"]))
        .where(Case.opened_at >= cutoff_iso)
        .order_by(Case.opened_at.desc())
    )

    if existing_case is not None:
        txn.case_id = existing_case.id
        db.flush()
        recalculate_case_metrics(db, existing_case, customer)
        if write_audit_log:
            write_audit(
                db=db,
                actor_id=actor_id,
                event_type="CASE_UPDATED",
                entity_type="CASE",
                entity_id=existing_case.id,
                details={
                    "case_ref": existing_case.case_ref,
                    "added_txn_ref": txn.txn_ref,
                    "severity": existing_case.severity,
                    "txn_count": existing_case.txn_count,
                },
                request_id=request_id,
            )
        return existing_case

    opened_at = txn.txn_time if txn.txn_time else utc_now_iso()
    initial_severity = txn.risk_tier
    if customer.avg_txn_paise > 0 and txn.amount_paise > 10 * customer.avg_txn_paise:
        initial_severity = bump_severity(initial_severity)

    case_ref = _next_case_ref(db)
    new_case = Case(
        case_ref=case_ref,
        customer_id=customer.id,
        title=f"{initial_severity} risk activity — {customer.name} ({txn.merchant_category})",
        severity=initial_severity,
        status="OPEN",
        assigned_to=None,
        sla_due_at=compute_sla_due_iso(opened_at, initial_severity),
        opened_at=opened_at,
        closed_at=None,
        total_amount_paise=txn.amount_paise,
        txn_count=1,
        created_at=utc_now_iso(),
    )
    db.add(new_case)
    db.flush()
    txn.case_id = new_case.id
    db.flush()

    if write_audit_log:
        write_audit(
            db=db,
            actor_id=actor_id,
            event_type="CASE_CREATED",
            entity_type="CASE",
            entity_id=new_case.id,
            details={
                "case_ref": new_case.case_ref,
                "customer_id": customer.id,
                "severity": new_case.severity,
                "initial_txn_ref": txn.txn_ref,
            },
            request_id=request_id,
        )
    return new_case
