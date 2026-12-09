"""Transactions router: list, detail, create, batch (JSON/CSV), atomic decisions, notes, tags."""

import csv
import io
import json
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import ValidationError
from sqlalchemy import Select, asc, desc, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.deps import get_current_user, require_roles
from app.models import (
    Case,
    Customer,
    Note,
    ReviewAction,
    Rule,
    Tag,
    Transaction,
    User,
    utc_now_iso,
)
from app.schemas import (
    BatchCreateResponse,
    BatchRowResult,
    BehaviorShiftFlags,
    CustomerSnapshot,
    DecisionRequest,
    NoteCreateRequest,
    NoteOut,
    PaginatedTransactionsResponse,
    RecentCustomerTxn,
    ReviewActionOut,
    ScoreBreakdownItem,
    TagCreateRequest,
    TagOut,
    TransactionCreateRequest,
    TransactionDetailResponse,
    TransactionListItem,
)
from app.services.audit import write_audit
from app.services.cases import attach_or_create_case, compute_sla_status, recalculate_case_metrics
from app.services.rule_engine import compute_behavior_shifts, score_transaction

router = APIRouter(tags=["transactions"])

MAX_BATCH_ROWS = 1000

VALID_TRANSITIONS: dict[str, set[str]] = {
    "PENDING": {"APPROVED", "ON_HOLD", "FLAGGED"},
    "ON_HOLD": {"APPROVED", "FLAGGED"},
    "APPROVED": set(),
    "FLAGGED": set(),
}


def apply_transaction_filters(
    stmt: Select[Any],
    *,
    status_filter: str | None = None,
    risk_tier: str | None = None,
    customer_id: int | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    min_amount_paise: int | None = None,
    max_amount_paise: int | None = None,
    search: str | None = None,
) -> Select[Any]:
    """Apply consistent query filters shared by GET /transactions and CSV export."""
    if status_filter:
        stmt = stmt.where(Transaction.status == status_filter)
    if risk_tier:
        stmt = stmt.where(Transaction.risk_tier == risk_tier)
    if customer_id is not None:
        stmt = stmt.where(Transaction.customer_id == customer_id)
    if date_from:
        stmt = stmt.where(Transaction.txn_time >= date_from)
    if date_to:
        end_val = f"{date_to}T23:59:59Z" if len(date_to) == 10 else date_to
        stmt = stmt.where(Transaction.txn_time <= end_val)
    if min_amount_paise is not None:
        stmt = stmt.where(Transaction.amount_paise >= min_amount_paise)
    if max_amount_paise is not None:
        stmt = stmt.where(Transaction.amount_paise <= max_amount_paise)
    if search:
        term = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(
                Transaction.txn_ref.ilike(term),
                Transaction.merchant_name.ilike(term),
                Customer.name.ilike(term),
                Customer.customer_code.ilike(term),
            )
        )
    return stmt


def txn_to_list_item(txn: Transaction) -> TransactionListItem:
    sla_due_at: str | None = None
    sla_remaining_seconds: int | None = None
    sla_breached: bool | None = None
    case_ref: str | None = None
    if txn.case is not None:
        case_ref = txn.case.case_ref
        sla_due_at = txn.case.sla_due_at
        sla_remaining_seconds, sla_breached = compute_sla_status(txn.case)

    return TransactionListItem(
        id=txn.id,
        txn_ref=txn.txn_ref,
        customer_id=txn.customer_id,
        customer_code=txn.customer.customer_code,
        customer_name=txn.customer.name,
        amount_paise=txn.amount_paise,
        currency=txn.currency,
        merchant_name=txn.merchant_name,
        merchant_category=txn.merchant_category,
        channel=txn.channel,  # type: ignore[arg-type]
        device_id=txn.device_id,
        ip_address=txn.ip_address,
        city=txn.city,
        country=txn.country,
        txn_time=txn.txn_time,
        risk_score=txn.risk_score,
        risk_tier=txn.risk_tier,  # type: ignore[arg-type]
        status=txn.status,  # type: ignore[arg-type]
        case_id=txn.case_id,
        case_ref=case_ref,
        sla_due_at=sla_due_at,
        sla_remaining_seconds=sla_remaining_seconds,
        sla_breached=sla_breached,
        score_breakdown=[ScoreBreakdownItem(**b) for b in (txn.score_breakdown or [])],
        created_at=txn.created_at,
        scored_at=txn.scored_at,
    )


def _resolve_customer(db: Session, customer_id: int | None, customer_code: str | None) -> Customer:
    customer: Customer | None = None
    if customer_id is not None:
        customer = db.get(Customer, customer_id)
    elif customer_code:
        customer = db.scalar(select(Customer).where(Customer.customer_code == customer_code.strip()))
    if customer is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Customer not found for provided customer_id or customer_code.",
        )
    return customer


def _create_and_score_single(
    db: Session,
    payload: TransactionCreateRequest,
    actor_id: int,
    request_id: str | None,
) -> Transaction:
    customer = _resolve_customer(db, payload.customer_id, payload.customer_code)
    txn_ref = (payload.txn_ref or f"TXN-{uuid.uuid4().hex[:10].upper()}").strip()
    txn_time = payload.txn_time or utc_now_iso()

    txn = Transaction(
        txn_ref=txn_ref,
        customer_id=customer.id,
        amount_paise=payload.amount_paise,
        currency=payload.currency.upper(),
        merchant_name=payload.merchant_name.strip(),
        merchant_category=payload.merchant_category.strip().lower(),
        channel=payload.channel,
        device_id=payload.device_id.strip(),
        ip_address=payload.ip_address.strip(),
        city=payload.city.strip(),
        country=payload.country.strip(),
        txn_time=txn_time,
        status="PENDING",
        created_at=utc_now_iso(),
    )
    db.add(txn)
    db.flush()

    write_audit(
        db,
        actor_id=actor_id,
        event_type="TRANSACTION_CREATED",
        entity_type="TRANSACTION",
        entity_id=txn.id,
        details={
            "txn_ref": txn.txn_ref,
            "customer_id": customer.id,
            "amount_paise": txn.amount_paise,
            "merchant_category": txn.merchant_category,
        },
        request_id=request_id,
    )
    score_transaction(db=db, txn=txn, actor_id=actor_id, request_id=request_id, write_audit_log=True)
    attach_or_create_case(db=db, txn=txn, actor_id=actor_id, request_id=request_id, write_audit_log=True)
    return txn


@router.get("/customers", response_model=list[CustomerSnapshot])
def list_customers(
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[CustomerSnapshot]:
    rows = list(db.scalars(select(Customer).order_by(Customer.id.asc())).all())
    return [CustomerSnapshot.model_validate(c) for c in rows]


@router.get("/transactions", response_model=PaginatedTransactionsResponse)
def list_transactions(
    status_filter: str | None = Query(default=None, alias="status"),
    risk_tier: str | None = None,
    customer_id: int | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    min_amount_paise: int | None = Query(default=None, ge=0),
    max_amount_paise: int | None = Query(default=None, ge=0),
    search: str | None = None,
    sort_by: str = Query(default="txn_time"),
    sort_dir: str = Query(default="desc", pattern="^(asc|desc)$"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PaginatedTransactionsResponse:
    sort_columns = {
        "txn_time": Transaction.txn_time,
        "amount_paise": Transaction.amount_paise,
        "risk_score": Transaction.risk_score,
        "status": Transaction.status,
        "risk_tier": Transaction.risk_tier,
        "created_at": Transaction.created_at,
    }
    order_col = sort_columns.get(sort_by, Transaction.txn_time)
    order_expr = asc(order_col) if sort_dir == "asc" else desc(order_col)

    base_stmt = select(Transaction).join(Customer, Transaction.customer_id == Customer.id)
    count_stmt = select(func.count(Transaction.id)).join(Customer, Transaction.customer_id == Customer.id)

    base_stmt = apply_transaction_filters(
        base_stmt,
        status_filter=status_filter,
        risk_tier=risk_tier,
        customer_id=customer_id,
        date_from=date_from,
        date_to=date_to,
        min_amount_paise=min_amount_paise,
        max_amount_paise=max_amount_paise,
        search=search,
    )
    count_stmt = apply_transaction_filters(
        count_stmt,
        status_filter=status_filter,
        risk_tier=risk_tier,
        customer_id=customer_id,
        date_from=date_from,
        date_to=date_to,
        min_amount_paise=min_amount_paise,
        max_amount_paise=max_amount_paise,
        search=search,
    )

    total = db.scalar(count_stmt) or 0
    rows = list(
        db.scalars(
            base_stmt.options(joinedload(Transaction.customer), joinedload(Transaction.case))
            .order_by(order_expr, Transaction.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
    )
    return PaginatedTransactionsResponse(
        items=[txn_to_list_item(t) for t in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("/transactions", response_model=TransactionListItem, status_code=status.HTTP_201_CREATED)
def create_transaction(
    body: TransactionCreateRequest,
    request: Request,
    actor: User = Depends(require_roles("ANALYST", "ADMIN")),
    db: Session = Depends(get_db),
) -> TransactionListItem:
    request_id = getattr(request.state, "request_id", None)
    try:
        txn = _create_and_score_single(db, body, actor.id, request_id)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Transaction with this txn_ref already exists.",
        ) from exc

    loaded = db.scalar(
        select(Transaction)
        .options(joinedload(Transaction.customer), joinedload(Transaction.case))
        .where(Transaction.id == txn.id)
    )
    assert loaded is not None
    return txn_to_list_item(loaded)


@router.post("/transactions/batch", response_model=BatchCreateResponse)
async def create_transactions_batch(
    request: Request,
    actor: User = Depends(require_roles("ANALYST", "ADMIN")),
    db: Session = Depends(get_db),
) -> BatchCreateResponse:
    """Ingest up to 1000 transactions via JSON array or multipart CSV upload."""
    content_type = (request.headers.get("content-type") or "").lower()
    raw_rows: list[dict[str, Any]] = []

    if "multipart/form-data" in content_type:
        form = await request.form()
        upload = form.get("file")
        if upload is None or not hasattr(upload, "read"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Multipart upload must include a CSV file under field name 'file'.",
            )
        file_bytes = await upload.read()
        try:
            text = file_bytes.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="CSV file must be valid UTF-8 text.",
            ) from exc
        reader = csv.DictReader(io.StringIO(text))
        for row in reader:
            cleaned = {k.strip(): (v.strip() if isinstance(v, str) else v) for k, v in row.items() if k}
            if "customer_id" in cleaned and cleaned["customer_id"] == "":
                cleaned["customer_id"] = None
            raw_rows.append(cleaned)
    else:
        try:
            body = await request.json()
        except (json.JSONDecodeError, ValueError) as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid JSON payload.") from exc
        if isinstance(body, dict) and isinstance(body.get("transactions"), list):
            raw_rows = body["transactions"]
        elif isinstance(body, list):
            raw_rows = body
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Expected a JSON array of transactions or an object with a 'transactions' array.",
            )

    if len(raw_rows) == 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Batch contains no rows.")
    if len(raw_rows) > MAX_BATCH_ROWS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Batch exceeds maximum allowed {MAX_BATCH_ROWS} rows.",
        )

    request_id = getattr(request.state, "request_id", None)
    results: list[BatchRowResult] = []
    created_count = 0
    rejected_count = 0

    for idx, row_data in enumerate(raw_rows, start=1):
        try:
            parsed = TransactionCreateRequest.model_validate(row_data)
        except ValidationError as exc:
            err_msgs = [f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in exc.errors()]
            results.append(BatchRowResult(row=idx, status="rejected", errors=err_msgs))
            rejected_count += 1
            continue

        try:
            with db.begin_nested():
                txn = _create_and_score_single(db, parsed, actor.id, request_id)
            results.append(
                BatchRowResult(
                    row=idx,
                    status="created",
                    transaction_id=txn.id,
                    txn_ref=txn.txn_ref,
                    risk_score=txn.risk_score,
                    risk_tier=txn.risk_tier,  # type: ignore[arg-type]
                )
            )
            created_count += 1
        except HTTPException as exc:
            results.append(BatchRowResult(row=idx, status="rejected", errors=[str(exc.detail)]))
            rejected_count += 1
        except IntegrityError:
            results.append(
                BatchRowResult(row=idx, status="rejected", errors=["Duplicate txn_ref or foreign key constraint failed."])
            )
            rejected_count += 1
        except Exception as exc:
            results.append(BatchRowResult(row=idx, status="rejected", errors=[str(exc)]))
            rejected_count += 1

    db.commit()
    return BatchCreateResponse(
        total_rows=len(raw_rows),
        created_count=created_count,
        rejected_count=rejected_count,
        results=results,
    )


@router.get("/transactions/{txn_id}", response_model=TransactionDetailResponse)
def get_transaction_detail(
    txn_id: int,
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TransactionDetailResponse:
    txn = db.scalar(
        select(Transaction)
        .options(joinedload(Transaction.customer), joinedload(Transaction.case))
        .where(Transaction.id == txn_id)
    )
    if txn is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found.")

    prior_txns = list(
        db.scalars(
            select(Transaction)
            .where(Transaction.customer_id == txn.customer_id)
            .where(Transaction.txn_time <= txn.txn_time)
            .order_by(Transaction.txn_time.desc())
        ).all()
    )
    recent_txns = list(
        db.scalars(
            select(Transaction)
            .where(Transaction.customer_id == txn.customer_id)
            .where(Transaction.id != txn.id)
            .order_by(Transaction.txn_time.desc())
            .limit(10)
        ).all()
    )
    rules = list(db.scalars(select(Rule)).all())
    shifts = compute_behavior_shifts(txn, txn.customer, prior_txns, rules)

    notes = list(
        db.scalars(
            select(Note)
            .options(joinedload(Note.author))
            .where(Note.entity_type == "TRANSACTION")
            .where(Note.entity_id == txn.id)
            .order_by(Note.created_at.desc())
        ).all()
    )
    tags = list(
        db.scalars(
            select(Tag)
            .options(joinedload(Tag.author))
            .where(Tag.entity_type == "TRANSACTION")
            .where(Tag.entity_id == txn.id)
            .order_by(Tag.created_at.asc())
        ).all()
    )
    reviews = list(
        db.scalars(
            select(ReviewAction)
            .options(joinedload(ReviewAction.analyst))
            .where(ReviewAction.transaction_id == txn.id)
            .order_by(ReviewAction.created_at.desc())
        ).all()
    )

    base = txn_to_list_item(txn)
    return TransactionDetailResponse(
        **base.model_dump(),
        customer=CustomerSnapshot.model_validate(txn.customer),
        behavior_shifts=BehaviorShiftFlags(**shifts),
        recent_transactions=[
            RecentCustomerTxn(
                id=r.id,
                txn_ref=r.txn_ref,
                amount_paise=r.amount_paise,
                merchant_name=r.merchant_name,
                merchant_category=r.merchant_category,
                city=r.city,
                device_id=r.device_id,
                txn_time=r.txn_time,
                risk_score=r.risk_score,
                risk_tier=r.risk_tier,  # type: ignore[arg-type]
                status=r.status,  # type: ignore[arg-type]
            )
            for r in recent_txns
        ],
        notes=[
            NoteOut(
                id=n.id,
                entity_type=n.entity_type,
                entity_id=n.entity_id,
                author_id=n.author_id,
                author_username=n.author.username,
                author_name=n.author.full_name,
                body=n.body,
                created_at=n.created_at,
            )
            for n in notes
        ],
        tags=[
            TagOut(
                id=t.id,
                entity_type=t.entity_type,
                entity_id=t.entity_id,
                tag=t.tag,
                added_by=t.added_by,
                added_by_username=t.author.username,
                created_at=t.created_at,
            )
            for t in tags
        ],
        review_history=[
            ReviewActionOut(
                id=ra.id,
                transaction_id=ra.transaction_id,
                previous_status=ra.previous_status,
                new_status=ra.new_status,
                analyst_id=ra.analyst_id,
                analyst_username=ra.analyst.username,
                analyst_name=ra.analyst.full_name,
                note=ra.note,
                created_at=ra.created_at,
            )
            for ra in reviews
        ],
    )


def apply_decision_atomic(
    db: Session,
    txn: Transaction,
    decision: str,
    note: str | None,
    actor_id: int,
    request_id: str | None,
) -> Transaction:
    """Apply status transition + review action + audit + customer flag + case update in one DB transaction."""
    prev_status = txn.status
    note_clean = (note or "").strip()

    if decision in ("ON_HOLD", "FLAGGED") and len(note_clean) < 10:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"A note of at least 10 characters is required when marking a transaction as {decision}.",
        )

    if prev_status == decision:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Transaction is already in status {decision}.",
        )
    allowed = VALID_TRANSITIONS.get(prev_status, set())
    if decision not in allowed:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot transition transaction from {prev_status} to {decision}.",
        )

    now_iso = utc_now_iso()
    try:
        txn.status = decision
        db.add(
            ReviewAction(
                transaction_id=txn.id,
                previous_status=prev_status,
                new_status=decision,
                analyst_id=actor_id,
                note=note_clean or None,
                created_at=now_iso,
            )
        )
        customer = db.get(Customer, txn.customer_id)
        if decision == "FLAGGED" and customer is not None:
            customer.total_prior_flags += 1

        if txn.case_id is not None:
            case = db.get(Case, txn.case_id)
            if case is not None and customer is not None:
                if case.status == "OPEN":
                    case.status = "IN_REVIEW"
                recalculate_case_metrics(db, case, customer)

        write_audit(
            db,
            actor_id=actor_id,
            event_type="DECISION_MADE",
            entity_type="TRANSACTION",
            entity_id=txn.id,
            details={
                "txn_ref": txn.txn_ref,
                "before": {"status": prev_status},
                "after": {"status": decision},
                "note": note_clean or None,
            },
            request_id=request_id,
        )
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise
    return txn


@router.post("/transactions/{txn_id}/decision", response_model=TransactionListItem)
def decide_transaction(
    txn_id: int,
    body: DecisionRequest,
    request: Request,
    actor: User = Depends(require_roles("ANALYST", "ADMIN")),
    db: Session = Depends(get_db),
) -> TransactionListItem:
    txn = db.get(Transaction, txn_id)
    if txn is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found.")

    apply_decision_atomic(
        db=db,
        txn=txn,
        decision=body.decision,
        note=body.note,
        actor_id=actor.id,
        request_id=getattr(request.state, "request_id", None),
    )
    loaded = db.scalar(
        select(Transaction)
        .options(joinedload(Transaction.customer), joinedload(Transaction.case))
        .where(Transaction.id == txn_id)
    )
    assert loaded is not None
    return txn_to_list_item(loaded)


@router.post("/transactions/{txn_id}/notes", response_model=NoteOut, status_code=status.HTTP_201_CREATED)
def add_transaction_note(
    txn_id: int,
    body: NoteCreateRequest,
    request: Request,
    actor: User = Depends(require_roles("ANALYST", "ADMIN")),
    db: Session = Depends(get_db),
) -> NoteOut:
    txn = db.get(Transaction, txn_id)
    if txn is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found.")
    note_text = body.body.strip()
    if not note_text:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Note body cannot be blank.")

    note = Note(
        entity_type="TRANSACTION",
        entity_id=txn.id,
        author_id=actor.id,
        body=note_text,
        created_at=utc_now_iso(),
    )
    db.add(note)
    db.flush()
    write_audit(
        db,
        actor_id=actor.id,
        event_type="NOTE_ADDED",
        entity_type="TRANSACTION",
        entity_id=txn.id,
        details={"txn_ref": txn.txn_ref, "note_id": note.id},
        request_id=getattr(request.state, "request_id", None),
    )
    db.commit()
    return NoteOut(
        id=note.id,
        entity_type=note.entity_type,
        entity_id=note.entity_id,
        author_id=actor.id,
        author_username=actor.username,
        author_name=actor.full_name,
        body=note.body,
        created_at=note.created_at,
    )


@router.post("/transactions/{txn_id}/tags", response_model=TagOut, status_code=status.HTTP_201_CREATED)
def add_transaction_tag(
    txn_id: int,
    body: TagCreateRequest,
    request: Request,
    actor: User = Depends(require_roles("ANALYST", "ADMIN")),
    db: Session = Depends(get_db),
) -> TagOut:
    txn = db.get(Transaction, txn_id)
    if txn is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found.")

    existing = db.scalar(
        select(Tag)
        .where(Tag.entity_type == "TRANSACTION")
        .where(Tag.entity_id == txn.id)
        .where(Tag.tag == body.tag)
    )
    if existing is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Tag '{body.tag}' is already applied.")

    tag = Tag(
        entity_type="TRANSACTION",
        entity_id=txn.id,
        tag=body.tag,
        added_by=actor.id,
        created_at=utc_now_iso(),
    )
    db.add(tag)
    db.flush()
    write_audit(
        db,
        actor_id=actor.id,
        event_type="TAG_ADDED",
        entity_type="TRANSACTION",
        entity_id=txn.id,
        details={"txn_ref": txn.txn_ref, "tag": body.tag},
        request_id=getattr(request.state, "request_id", None),
    )
    db.commit()
    return TagOut(
        id=tag.id,
        entity_type=tag.entity_type,
        entity_id=tag.entity_id,
        tag=tag.tag,
        added_by=actor.id,
        added_by_username=actor.username,
        created_at=tag.created_at,
    )


@router.delete("/transactions/{txn_id}/tags/{tag_name}")
def remove_transaction_tag(
    txn_id: int,
    tag_name: str,
    request: Request,
    actor: User = Depends(require_roles("ANALYST", "ADMIN")),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    tag = db.scalar(
        select(Tag)
        .where(Tag.entity_type == "TRANSACTION")
        .where(Tag.entity_id == txn_id)
        .where(Tag.tag == tag_name)
    )
    if tag is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tag not found on this transaction.")
    db.delete(tag)
    write_audit(
        db,
        actor_id=actor.id,
        event_type="TAG_ADDED",
        entity_type="TRANSACTION",
        entity_id=txn_id,
        details={"action": "removed", "tag": tag_name},
        request_id=getattr(request.state, "request_id", None),
    )
    db.commit()
    return {"status": "ok", "message": f"Tag '{tag_name}' removed."}
