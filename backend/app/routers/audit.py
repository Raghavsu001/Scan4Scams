"""Audit logs and authenticated CSV export endpoints."""

import json
from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.deps import require_roles
from app.models import AuditLog, Customer, Transaction, User
from app.routers.transactions import apply_transaction_filters
from app.schemas import AuditLogOut, PaginatedAuditLogsResponse
from app.services.audit import write_audit
from app.services.export import iter_csv_rows

router = APIRouter(tags=["audit-and-export"])


def _apply_audit_filters(
    stmt: Select[Any],
    *,
    event_type: str | None = None,
    actor_id: int | None = None,
    entity_type: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    request_id: str | None = None,
) -> Select[Any]:
    if event_type:
        stmt = stmt.where(AuditLog.event_type == event_type)
    if actor_id is not None:
        stmt = stmt.where(AuditLog.actor_id == actor_id)
    if entity_type:
        stmt = stmt.where(AuditLog.entity_type == entity_type)
    if date_from:
        stmt = stmt.where(AuditLog.created_at >= date_from)
    if date_to:
        end_val = f"{date_to}T23:59:59Z" if len(date_to) == 10 else date_to
        stmt = stmt.where(AuditLog.created_at <= end_val)
    if request_id:
        stmt = stmt.where(AuditLog.request_id == request_id.strip())
    return stmt


@router.get("/audit-logs", response_model=PaginatedAuditLogsResponse)
def list_audit_logs(
    event_type: str | None = None,
    actor_id: int | None = None,
    entity_type: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    request_id: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    _user: User = Depends(require_roles("ADMIN", "ANALYST")),
    db: Session = Depends(get_db),
) -> PaginatedAuditLogsResponse:
    stmt = _apply_audit_filters(
        select(AuditLog),
        event_type=event_type,
        actor_id=actor_id,
        entity_type=entity_type,
        date_from=date_from,
        date_to=date_to,
        request_id=request_id,
    )
    count_stmt = _apply_audit_filters(
        select(func.count(AuditLog.id)),
        event_type=event_type,
        actor_id=actor_id,
        entity_type=entity_type,
        date_from=date_from,
        date_to=date_to,
        request_id=request_id,
    )
    total = db.scalar(count_stmt) or 0
    rows = list(
        db.scalars(
            stmt.options(joinedload(AuditLog.actor))
            .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
    )
    return PaginatedAuditLogsResponse(
        items=[
            AuditLogOut(
                id=r.id,
                actor_id=r.actor_id,
                actor_username=r.actor.username if r.actor else None,
                actor_role=r.actor.role if r.actor else None,
                event_type=r.event_type,
                entity_type=r.entity_type,
                entity_id=r.entity_id,
                details=dict(r.details or {}),
                request_id=r.request_id,
                created_at=r.created_at,
            )
            for r in rows
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/export/transactions.csv")
def export_transactions_csv(
    request: Request,
    status_filter: str | None = Query(default=None, alias="status"),
    risk_tier: str | None = None,
    customer_id: int | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    min_amount_paise: int | None = Query(default=None, ge=0),
    max_amount_paise: int | None = Query(default=None, ge=0),
    search: str | None = None,
    actor: User = Depends(require_roles("ADMIN", "ANALYST")),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    stmt = apply_transaction_filters(
        select(Transaction).join(Customer, Transaction.customer_id == Customer.id),
        status_filter=status_filter,
        risk_tier=risk_tier,
        customer_id=customer_id,
        date_from=date_from,
        date_to=date_to,
        min_amount_paise=min_amount_paise,
        max_amount_paise=max_amount_paise,
        search=search,
    )
    txns = list(
        db.scalars(
            stmt.options(joinedload(Transaction.customer), joinedload(Transaction.case)).order_by(
                Transaction.txn_time.desc()
            )
        ).all()
    )

    write_audit(
        db,
        actor_id=actor.id,
        event_type="EXPORT_GENERATED",
        entity_type="TRANSACTION",
        entity_id="csv",
        details={"row_count": len(txns), "filters": dict(request.query_params)},
        request_id=getattr(request.state, "request_id", None),
    )
    db.commit()

    headers = [
        "txn_ref",
        "customer_code",
        "customer_name",
        "amount_paise",
        "currency",
        "merchant_name",
        "merchant_category",
        "channel",
        "device_id",
        "ip_address",
        "city",
        "country",
        "txn_time",
        "risk_score",
        "risk_tier",
        "status",
        "case_ref",
    ]
    rows = [
        [
            t.txn_ref,
            t.customer.customer_code,
            t.customer.name,
            t.amount_paise,
            t.currency,
            t.merchant_name,
            t.merchant_category,
            t.channel,
            t.device_id,
            t.ip_address,
            t.city,
            t.country,
            t.txn_time,
            t.risk_score,
            t.risk_tier,
            t.status,
            t.case.case_ref if t.case else "",
        ]
        for t in txns
    ]
    return StreamingResponse(
        iter_csv_rows(headers, rows),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="sentinelpay-transactions.csv"',
            "X-Stream-Response": "1",
        },
    )


@router.get("/export/audit-logs.csv")
def export_audit_logs_csv(
    request: Request,
    event_type: str | None = None,
    actor_id: int | None = None,
    entity_type: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    request_id: str | None = None,
    actor: User = Depends(require_roles("ADMIN", "ANALYST")),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    stmt = _apply_audit_filters(
        select(AuditLog),
        event_type=event_type,
        actor_id=actor_id,
        entity_type=entity_type,
        date_from=date_from,
        date_to=date_to,
        request_id=request_id,
    )
    logs = list(
        db.scalars(stmt.options(joinedload(AuditLog.actor)).order_by(AuditLog.created_at.desc())).all()
    )

    write_audit(
        db,
        actor_id=actor.id,
        event_type="EXPORT_GENERATED",
        entity_type="AUDIT_LOG",
        entity_id="csv",
        details={"row_count": len(logs), "filters": dict(request.query_params)},
        request_id=getattr(request.state, "request_id", None),
    )
    db.commit()

    headers = ["id", "created_at", "event_type", "actor_username", "entity_type", "entity_id", "request_id", "details"]
    rows = [
        [
            r.id,
            r.created_at,
            r.event_type,
            r.actor.username if r.actor else "",
            r.entity_type,
            r.entity_id or "",
            r.request_id or "",
            json.dumps(r.details or {}, ensure_ascii=False),
        ]
        for r in logs
    ]
    return StreamingResponse(
        iter_csv_rows(headers, rows),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="sentinelpay-audit-logs.csv"',
            "X-Stream-Response": "1",
        },
    )
