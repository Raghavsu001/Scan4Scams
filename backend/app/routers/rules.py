"""Rules management & in-memory dry-run simulation router."""

from collections import defaultdict
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.deps import get_current_user, require_roles
from app.models import Customer, Rule, RuleVersion, Transaction, User, utc_now_iso
from app.schemas import (
    RuleOut,
    RuleUpdateRequest,
    RuleVersionOut,
    SimulatedTxnDiff,
    SimulateRulesRequest,
    SimulateRulesResponse,
)
from app.services.audit import write_audit
from app.services.rule_engine import (
    PriorTransactionRef,
    RuleSpec,
    evaluate_transaction,
    to_customer_profile,
    to_rule_spec,
    to_txn_input,
)

router = APIRouter(prefix="/rules", tags=["rules"])

FLAGGED_TIERS = {"HIGH", "CRITICAL"}


def _validate_rule_config(rule_key: str, threshold_value: float | None, point_weight: int, params: dict[str, Any]) -> None:
    if point_weight < -100 or point_weight > 100:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Point weight must be between -100 and 100.",
        )

    if rule_key == "AMOUNT_MULTIPLE":
        if threshold_value is None or threshold_value < 1.1 or threshold_value > 100:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="AMOUNT_MULTIPLE threshold must be between 1.1 and 100.",
            )
    elif rule_key == "VELOCITY_BURST":
        if threshold_value is None or threshold_value < 2 or threshold_value > 50:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="VELOCITY_BURST count threshold must be between 2 and 50.",
            )
        win = params.get("window_minutes", 10)
        if not isinstance(win, int | float) or int(win) < 1 or int(win) > 1440:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="VELOCITY_BURST window_minutes must be between 1 and 1440.",
            )
    elif rule_key == "OFF_HOURS":
        sh = params.get("start_hour", 0)
        eh = params.get("end_hour", 5)
        if not (isinstance(sh, int) and 0 <= sh <= 23 and isinstance(eh, int) and 0 <= eh <= 23):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="OFF_HOURS start_hour and end_hour must be integers between 0 and 23.",
            )
    elif rule_key == "HIGH_RISK_CATEGORY":
        cats = params.get("categories")
        if not isinstance(cats, list) or len(cats) == 0 or not all(isinstance(c, str) and c.strip() for c in cats):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="HIGH_RISK_CATEGORY requires a non-empty list of category strings.",
            )
    elif rule_key == "FIRST_HIGH_VALUE_RISKY" and (threshold_value is None or threshold_value < 10_000):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="FIRST_HIGH_VALUE_RISKY threshold must be at least 10000 paise (₹100).",
        )


def _rule_to_out(rule: Rule) -> RuleOut:
    return RuleOut(
        id=rule.id,
        rule_key=rule.rule_key,
        name=rule.name,
        description=rule.description,
        threshold_value=rule.threshold_value,
        point_weight=rule.point_weight,
        params=dict(rule.params or {}),
        enabled=rule.enabled,
        version=rule.version,
        updated_by=rule.updated_by,
        updated_by_username=rule.editor.username if rule.editor else None,
        updated_at=rule.updated_at,
        versions=[
            RuleVersionOut(
                id=v.id,
                rule_id=v.rule_id,
                version=v.version,
                threshold_value=v.threshold_value,
                point_weight=v.point_weight,
                params=dict(v.params or {}),
                enabled=v.enabled,
                changed_by=v.changed_by,
                changed_by_username=v.editor.username if v.editor else None,
                change_note=v.change_note,
                created_at=v.created_at,
            )
            for v in rule.versions
        ],
    )


@router.get("", response_model=list[RuleOut])
def list_rules(
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[RuleOut]:
    rules = list(
        db.scalars(
            select(Rule)
            .options(joinedload(Rule.editor), joinedload(Rule.versions).joinedload(RuleVersion.editor))
            .order_by(Rule.id.asc())
        )
        .unique()
        .all()
    )
    return [_rule_to_out(r) for r in rules]


@router.put("/{rule_id}", response_model=RuleOut)
def update_rule(
    rule_id: int,
    body: RuleUpdateRequest,
    request: Request,
    admin: User = Depends(require_roles("ADMIN")),
    db: Session = Depends(get_db),
) -> RuleOut:
    rule = db.get(Rule, rule_id)
    if rule is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Rule not found.")

    merged_params = dict(body.params) if body.params else dict(rule.params or {})
    _validate_rule_config(rule.rule_key, body.threshold_value, body.point_weight, merged_params)

    before = {
        "threshold_value": rule.threshold_value,
        "point_weight": rule.point_weight,
        "params": dict(rule.params or {}),
        "enabled": rule.enabled,
        "version": rule.version,
    }

    now_iso = utc_now_iso()
    rule.threshold_value = body.threshold_value
    rule.point_weight = body.point_weight
    rule.params = merged_params
    rule.enabled = body.enabled
    rule.version += 1
    rule.updated_by = admin.id
    rule.updated_at = now_iso

    db.add(
        RuleVersion(
            rule_id=rule.id,
            version=rule.version,
            threshold_value=rule.threshold_value,
            point_weight=rule.point_weight,
            params=rule.params,
            enabled=rule.enabled,
            changed_by=admin.id,
            change_note=body.change_note.strip(),
            created_at=now_iso,
        )
    )

    after = {
        "threshold_value": rule.threshold_value,
        "point_weight": rule.point_weight,
        "params": dict(rule.params or {}),
        "enabled": rule.enabled,
        "version": rule.version,
    }
    write_audit(
        db,
        actor_id=admin.id,
        event_type="RULE_UPDATED",
        entity_type="RULE",
        entity_id=rule.id,
        details={
            "rule_key": rule.rule_key,
            "before": before,
            "after": after,
            "change_note": body.change_note.strip(),
        },
        request_id=getattr(request.state, "request_id", None),
    )
    db.commit()

    refreshed = db.scalar(
        select(Rule)
        .options(joinedload(Rule.editor), joinedload(Rule.versions).joinedload(RuleVersion.editor))
        .where(Rule.id == rule.id)
    )
    assert refreshed is not None
    return _rule_to_out(refreshed)


@router.post("/simulate", response_model=SimulateRulesResponse)
def simulate_rules(
    body: SimulateRulesRequest,
    request: Request,
    actor: User = Depends(require_roles("ADMIN", "ANALYST")),
    db: Session = Depends(get_db),
) -> SimulateRulesResponse:
    """Dry-run proposed rule modifications in memory without mutating rules or transactions."""
    db_rules = list(db.scalars(select(Rule).order_by(Rule.id.asc())).all())
    current_map = {r.rule_key: to_rule_spec(r) for r in db_rules}
    proposed_map: dict[str, RuleSpec] = dict(current_map)

    for patch in body.rules:
        if patch.rule_key not in proposed_map:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Unknown rule_key: {patch.rule_key}",
            )
        base = proposed_map[patch.rule_key]
        new_threshold = patch.threshold_value if patch.threshold_value is not None else base.threshold_value
        new_weight = patch.point_weight if patch.point_weight is not None else base.point_weight
        new_params = dict(patch.params) if patch.params is not None else dict(base.params)
        new_enabled = patch.enabled if patch.enabled is not None else base.enabled
        _validate_rule_config(patch.rule_key, new_threshold, new_weight, new_params)
        proposed_map[patch.rule_key] = RuleSpec(
            rule_key=base.rule_key,
            name=base.name,
            threshold_value=new_threshold,
            point_weight=new_weight,
            params=new_params,
            enabled=new_enabled,
        )

    current_specs = list(current_map.values())
    proposed_specs = list(proposed_map.values())

    customers = {c.id: to_customer_profile(c) for c in db.scalars(select(Customer)).all()}
    txns = list(
        db.scalars(select(Transaction).order_by(Transaction.txn_time.asc(), Transaction.id.asc())).all()
    )

    prior_by_customer: dict[int, list[PriorTransactionRef]] = defaultdict(list)
    tier_before = {"LOW": 0, "MEDIUM": 0, "HIGH": 0, "CRITICAL": 0}
    tier_after = {"LOW": 0, "MEDIUM": 0, "HIGH": 0, "CRITICAL": 0}
    current_flagged_count = 0
    proposed_flagged_count = 0
    newly_flagged: list[SimulatedTxnDiff] = []
    no_longer_flagged: list[SimulatedTxnDiff] = []
    all_changed: list[SimulatedTxnDiff] = []

    for txn in txns:
        profile = customers[txn.customer_id]
        prior_list = prior_by_customer[txn.customer_id]
        txn_in = to_txn_input(txn)

        cur_res = evaluate_transaction(txn_in, profile, prior_list, current_specs)
        prop_res = evaluate_transaction(txn_in, profile, prior_list, proposed_specs)

        tier_before[cur_res.risk_tier] += 1
        tier_after[prop_res.risk_tier] += 1

        cur_flag = cur_res.risk_tier in FLAGGED_TIERS
        prop_flag = prop_res.risk_tier in FLAGGED_TIERS
        if cur_flag:
            current_flagged_count += 1
        if prop_flag:
            proposed_flagged_count += 1

        delta = prop_res.risk_score - cur_res.risk_score
        if delta != 0 or cur_res.risk_tier != prop_res.risk_tier:
            diff = SimulatedTxnDiff(
                id=txn.id,
                txn_ref=txn.txn_ref,
                customer_name=profile.name,
                amount_paise=txn.amount_paise,
                merchant_name=txn.merchant_name,
                current_score=cur_res.risk_score,
                proposed_score=prop_res.risk_score,
                score_delta=delta,
                current_tier=cur_res.risk_tier,  # type: ignore[arg-type]
                proposed_tier=prop_res.risk_tier,  # type: ignore[arg-type]
            )
            all_changed.append(diff)
            if not cur_flag and prop_flag:
                newly_flagged.append(diff)
            elif cur_flag and not prop_flag:
                no_longer_flagged.append(diff)

        prior_list.append(
            PriorTransactionRef(
                txn_id=txn.id,
                txn_time=txn.txn_time,
                merchant_category=txn.merchant_category,
                amount_paise=txn.amount_paise,
            )
        )

    all_changed.sort(key=lambda d: (abs(d.score_delta), d.proposed_score), reverse=True)
    newly_flagged.sort(key=lambda d: d.proposed_score, reverse=True)
    no_longer_flagged.sort(key=lambda d: d.current_score, reverse=True)

    write_audit(
        db,
        actor_id=actor.id,
        event_type="RULE_SIMULATED",
        entity_type="RULE",
        entity_id="simulation",
        details={
            "patched_rules": [p.model_dump() for p in body.rules],
            "total_evaluated": len(txns),
            "current_flagged_count": current_flagged_count,
            "proposed_flagged_count": proposed_flagged_count,
            "newly_flagged_count": len(newly_flagged),
            "no_longer_flagged_count": len(no_longer_flagged),
        },
        request_id=getattr(request.state, "request_id", None),
    )
    db.commit()

    return SimulateRulesResponse(
        total_evaluated=len(txns),
        current_flagged_count=current_flagged_count,
        proposed_flagged_count=proposed_flagged_count,
        newly_flagged_count=len(newly_flagged),
        no_longer_flagged_count=len(no_longer_flagged),
        tier_distribution_before=tier_before,
        tier_distribution_after=tier_after,
        newly_flagged=newly_flagged[:50],
        no_longer_flagged=no_longer_flagged[:50],
        top_changed=all_changed[:20],
    )
