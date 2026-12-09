"""Executive overview metrics and analytics router."""

from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user
from app.models import Case, Transaction, User, utc_now_iso
from app.schemas import DailyTrendPoint, MetricsResponse, TopRuleMetric
from app.services.cases import compute_sla_status

router = APIRouter(prefix="/metrics", tags=["metrics"])


@router.get("", response_model=MetricsResponse)
def get_metrics(
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MetricsResponse:
    now_utc = datetime.now(UTC)
    today = now_utc.date()
    cur_window_start = (now_utc - timedelta(days=14)).strftime("%Y-%m-%dT%H:%M:%SZ")
    prev_window_start = (now_utc - timedelta(days=28)).strftime("%Y-%m-%dT%H:%M:%SZ")

    txns = list(db.scalars(select(Transaction)).all())
    cases = list(db.scalars(select(Case)).all())

    total_volume_paise = 0
    flagged_value_paise = 0
    flagged_count = 0
    pending_queue_count = 0

    cur_vol = 0
    prev_vol = 0
    cur_cnt = 0
    prev_cnt = 0
    cur_flag_cnt = 0
    prev_flag_cnt = 0
    prev_flag_val = 0

    tier_dist = {"LOW": 0, "MEDIUM": 0, "HIGH": 0, "CRITICAL": 0}
    status_counts = {"PENDING": 0, "APPROVED": 0, "ON_HOLD": 0, "FLAGGED": 0}
    rule_counts: Counter[tuple[str, str]] = Counter()
    daily_buckets: dict[str, dict[str, int]] = defaultdict(
        lambda: {"total_count": 0, "flagged_count": 0, "total_amount_paise": 0, "flagged_amount_paise": 0}
    )

    for t in txns:
        total_volume_paise += t.amount_paise
        if t.risk_tier in tier_dist:
            tier_dist[t.risk_tier] += 1
        if t.status in status_counts:
            status_counts[t.status] += 1
        if t.status == "PENDING":
            pending_queue_count += 1

        is_flagged = t.status == "FLAGGED" or t.risk_tier in ("HIGH", "CRITICAL")
        if is_flagged:
            flagged_count += 1
            flagged_value_paise += t.amount_paise

        # Period-over-period comparisons (last 14d vs prior 14d)
        if t.txn_time >= cur_window_start:
            cur_vol += t.amount_paise
            cur_cnt += 1
            if is_flagged:
                cur_flag_cnt += 1
        elif prev_window_start <= t.txn_time < cur_window_start:
            prev_vol += t.amount_paise
            prev_cnt += 1
            if is_flagged:
                prev_flag_cnt += 1
                prev_flag_val += t.amount_paise

        day_key = t.txn_time[:10]
        b = daily_buckets[day_key]
        b["total_count"] += 1
        b["total_amount_paise"] += t.amount_paise
        if is_flagged:
            b["flagged_count"] += 1
            b["flagged_amount_paise"] += t.amount_paise

        for hit in t.score_breakdown or []:
            r_key = str(hit.get("rule_key", ""))
            r_name = str(hit.get("name", r_key))
            if r_key:
                rule_counts[(r_key, r_name)] += 1

    txn_count = len(txns)
    flag_rate_pct = round((flagged_count / txn_count) * 100.0, 2) if txn_count > 0 else 0.0
    prev_flag_rate_pct = round((prev_flag_cnt / prev_cnt) * 100.0, 2) if prev_cnt > 0 else 0.0

    daily_trend: list[DailyTrendPoint] = []
    for offset in range(13, -1, -1):
        day_str = (today - timedelta(days=offset)).isoformat()
        bucket = daily_buckets[day_str]
        daily_trend.append(
            DailyTrendPoint(
                date=day_str,
                total_count=bucket["total_count"],
                flagged_count=bucket["flagged_count"],
                total_amount_paise=bucket["total_amount_paise"],
                flagged_amount_paise=bucket["flagged_amount_paise"],
            )
        )

    top_rules = [
        TopRuleMetric(rule_key=rk, name=rn, trigger_count=cnt)
        for (rk, rn), cnt in rule_counts.most_common(8)
    ]

    sla_breached_count = 0
    open_case_count = 0
    for c in cases:
        if c.status != "CLOSED":
            open_case_count += 1
            _rem, breached = compute_sla_status(c, now_utc=now_utc)
            if breached:
                sla_breached_count += 1

    return MetricsResponse(
        total_volume_paise=total_volume_paise,
        previous_volume_paise=prev_vol,
        transaction_count=txn_count,
        previous_transaction_count=prev_cnt,
        pending_queue_count=pending_queue_count,
        flag_rate_pct=flag_rate_pct,
        previous_flag_rate_pct=prev_flag_rate_pct,
        flagged_value_paise=flagged_value_paise,
        previous_flagged_value_paise=prev_flag_val,
        sla_breached_case_count=sla_breached_count,
        open_case_count=open_case_count,
        tier_distribution=tier_dist,
        status_counts=status_counts,
        daily_trend=daily_trend,
        top_triggered_rules=top_rules,
        generated_at=utc_now_iso(),
    )
