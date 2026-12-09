"""Cases router: list, detail, assign/status updates, close with required note, case notes."""

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.deps import get_current_user, require_roles
from app.models import Case, Customer, Note, Transaction, User, utc_now_iso
from app.schemas import (
    CaseDetailResponse,
    CaseListItem,
    CaseUpdateRequest,
    CustomerSnapshot,
    NoteCreateRequest,
    NoteOut,
    PaginatedCasesResponse,
    ScoreBreakdownItem,
    TransactionListItem,
)
from app.services.audit import write_audit
from app.services.cases import compute_sla_status

router = APIRouter(prefix="/cases", tags=["cases"])


def _case_to_list_item(case: Case) -> CaseListItem:
    rem_sec, breached = compute_sla_status(case)
    return CaseListItem(
        id=case.id,
        case_ref=case.case_ref,
        customer_id=case.customer_id,
        customer_code=case.customer.customer_code,
        customer_name=case.customer.name,
        title=case.title,
        severity=case.severity,  # type: ignore[arg-type]
        status=case.status,  # type: ignore[arg-type]
        assigned_to=case.assigned_to,
        assignee_username=case.assignee.username if case.assignee else None,
        assignee_name=case.assignee.full_name if case.assignee else None,
        sla_due_at=case.sla_due_at,
        sla_remaining_seconds=rem_sec,
        sla_breached=breached,
        opened_at=case.opened_at,
        closed_at=case.closed_at,
        total_amount_paise=case.total_amount_paise,
        txn_count=case.txn_count,
        created_at=case.created_at,
    )


@router.get("", response_model=PaginatedCasesResponse)
def list_cases(
    status_filter: str | None = Query(default=None, alias="status"),
    severity: str | None = None,
    assigned_to: int | None = None,
    search: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PaginatedCasesResponse:
    stmt = select(Case).join(Customer, Case.customer_id == Customer.id)
    count_stmt = select(func.count(Case.id)).join(Customer, Case.customer_id == Customer.id)

    if status_filter:
        stmt = stmt.where(Case.status == status_filter)
        count_stmt = count_stmt.where(Case.status == status_filter)
    if severity:
        stmt = stmt.where(Case.severity == severity)
        count_stmt = count_stmt.where(Case.severity == severity)
    if assigned_to is not None:
        stmt = stmt.where(Case.assigned_to == assigned_to)
        count_stmt = count_stmt.where(Case.assigned_to == assigned_to)
    if search:
        term = f"%{search.strip()}%"
        cond = or_(
            Case.case_ref.ilike(term),
            Case.title.ilike(term),
            Customer.name.ilike(term),
            Customer.customer_code.ilike(term),
        )
        stmt = stmt.where(cond)
        count_stmt = count_stmt.where(cond)

    total = db.scalar(count_stmt) or 0
    rows = list(
        db.scalars(
            stmt.options(joinedload(Case.customer), joinedload(Case.assignee))
            .order_by(Case.opened_at.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
    )
    return PaginatedCasesResponse(
        items=[_case_to_list_item(c) for c in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/{case_id}", response_model=CaseDetailResponse)
def get_case_detail(
    case_id: int,
    _user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CaseDetailResponse:
    case = db.scalar(
        select(Case)
        .options(joinedload(Case.customer), joinedload(Case.assignee))
        .where(Case.id == case_id)
    )
    if case is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Case not found.")

    txns = list(
        db.scalars(
            select(Transaction)
            .options(joinedload(Transaction.customer))
            .where(Transaction.case_id == case.id)
            .order_by(Transaction.txn_time.desc())
        ).all()
    )
    notes = list(
        db.scalars(
            select(Note)
            .options(joinedload(Note.author))
            .where(Note.entity_type == "CASE")
            .where(Note.entity_id == case.id)
            .order_by(Note.created_at.desc())
        ).all()
    )

    rem_sec, breached = compute_sla_status(case)
    base = _case_to_list_item(case)
    txn_items = [
        TransactionListItem(
            id=t.id,
            txn_ref=t.txn_ref,
            customer_id=t.customer_id,
            customer_code=t.customer.customer_code,
            customer_name=t.customer.name,
            amount_paise=t.amount_paise,
            currency=t.currency,
            merchant_name=t.merchant_name,
            merchant_category=t.merchant_category,
            channel=t.channel,  # type: ignore[arg-type]
            device_id=t.device_id,
            ip_address=t.ip_address,
            city=t.city,
            country=t.country,
            txn_time=t.txn_time,
            risk_score=t.risk_score,
            risk_tier=t.risk_tier,  # type: ignore[arg-type]
            status=t.status,  # type: ignore[arg-type]
            case_id=case.id,
            case_ref=case.case_ref,
            sla_due_at=case.sla_due_at,
            sla_remaining_seconds=rem_sec,
            sla_breached=breached,
            score_breakdown=[ScoreBreakdownItem(**b) for b in (t.score_breakdown or [])],
            created_at=t.created_at,
            scored_at=t.scored_at,
        )
        for t in txns
    ]
    note_items = [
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
    ]
    return CaseDetailResponse(
        **base.model_dump(),
        customer=CustomerSnapshot.model_validate(case.customer),
        transactions=txn_items,
        notes=note_items,
    )


@router.patch("/{case_id}", response_model=CaseListItem)
def update_case(
    case_id: int,
    body: CaseUpdateRequest,
    request: Request,
    actor: User = Depends(require_roles("ANALYST", "ADMIN")),
    db: Session = Depends(get_db),
) -> CaseListItem:
    case = db.scalar(
        select(Case)
        .options(joinedload(Case.customer), joinedload(Case.assignee))
        .where(Case.id == case_id)
    )
    if case is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Case not found.")

    before = {"status": case.status, "assigned_to": case.assigned_to}
    note_clean = (body.note or "").strip()

    if body.status == "CLOSED" and len(note_clean) < 10:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Closing a case requires a resolution note of at least 10 characters.",
        )

    if body.unassign:
        case.assigned_to = None
    elif body.assigned_to is not None:
        assignee = db.get(User, body.assigned_to)
        if assignee is None or not assignee.is_active:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Assignee user not found.")
        case.assigned_to = assignee.id

    if body.status is not None:
        case.status = body.status
        if body.status == "CLOSED":
            case.closed_at = utc_now_iso()
        elif case.closed_at is not None:
            case.closed_at = None

    if note_clean:
        db.add(
            Note(
                entity_type="CASE",
                entity_id=case.id,
                author_id=actor.id,
                body=note_clean,
                created_at=utc_now_iso(),
            )
        )

    after = {"status": case.status, "assigned_to": case.assigned_to}
    write_audit(
        db,
        actor_id=actor.id,
        event_type="CASE_UPDATED",
        entity_type="CASE",
        entity_id=case.id,
        details={"case_ref": case.case_ref, "before": before, "after": after, "note": note_clean or None},
        request_id=getattr(request.state, "request_id", None),
    )
    db.commit()

    refreshed = db.scalar(
        select(Case).options(joinedload(Case.customer), joinedload(Case.assignee)).where(Case.id == case.id)
    )
    assert refreshed is not None
    return _case_to_list_item(refreshed)


@router.post("/{case_id}/notes", response_model=NoteOut, status_code=status.HTTP_201_CREATED)
def add_case_note(
    case_id: int,
    body: NoteCreateRequest,
    request: Request,
    actor: User = Depends(require_roles("ANALYST", "ADMIN")),
    db: Session = Depends(get_db),
) -> NoteOut:
    case = db.get(Case, case_id)
    if case is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Case not found.")

    note_text = body.body.strip()
    if not note_text:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Note body cannot be blank.")

    note = Note(
        entity_type="CASE",
        entity_id=case.id,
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
        entity_type="CASE",
        entity_id=case.id,
        details={"case_ref": case.case_ref, "note_id": note.id},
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
