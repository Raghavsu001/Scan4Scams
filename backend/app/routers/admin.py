"""Admin-only router: API log inspector, seed, and reset endpoints."""

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import require_roles
from app.models import ApiLog, User
from app.schemas import AdminActionResponse, AdminResetRequest, ApiLogOut, PaginatedApiLogsResponse
from app.services.seeding import reset_and_reseed, seed_all

router = APIRouter(prefix="/admin", tags=["admin"])


@router.get("/api-logs", response_model=PaginatedApiLogsResponse)
def list_api_logs(
    path: str | None = None,
    status_code: int | None = None,
    min_status: int | None = None,
    user_id: int | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    request_id: str | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    _admin: User = Depends(require_roles("ADMIN")),
    db: Session = Depends(get_db),
) -> PaginatedApiLogsResponse:
    stmt = select(ApiLog)
    count_stmt = select(func.count(ApiLog.id))

    if path:
        term = f"%{path.strip()}%"
        stmt = stmt.where(ApiLog.path.ilike(term))
        count_stmt = count_stmt.where(ApiLog.path.ilike(term))
    if status_code is not None:
        stmt = stmt.where(ApiLog.status_code == status_code)
        count_stmt = count_stmt.where(ApiLog.status_code == status_code)
    if min_status is not None:
        stmt = stmt.where(ApiLog.status_code >= min_status)
        count_stmt = count_stmt.where(ApiLog.status_code >= min_status)
    if user_id is not None:
        stmt = stmt.where(ApiLog.user_id == user_id)
        count_stmt = count_stmt.where(ApiLog.user_id == user_id)
    if date_from:
        stmt = stmt.where(ApiLog.created_at >= date_from)
        count_stmt = count_stmt.where(ApiLog.created_at >= date_from)
    if date_to:
        end_val = f"{date_to}T23:59:59Z" if len(date_to) == 10 else date_to
        stmt = stmt.where(ApiLog.created_at <= end_val)
        count_stmt = count_stmt.where(ApiLog.created_at <= end_val)
    if request_id:
        stmt = stmt.where(ApiLog.request_id == request_id.strip())
        count_stmt = count_stmt.where(ApiLog.request_id == request_id.strip())

    total = db.scalar(count_stmt) or 0
    rows = list(
        db.scalars(
            stmt.order_by(ApiLog.created_at.desc(), ApiLog.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
    )
    return PaginatedApiLogsResponse(
        items=[ApiLogOut.model_validate(r, from_attributes=True) for r in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/api-logs/{request_id}", response_model=ApiLogOut)
def get_api_log_by_request_id(
    request_id: str,
    _admin: User = Depends(require_roles("ADMIN")),
    db: Session = Depends(get_db),
) -> ApiLogOut:
    row = db.scalar(select(ApiLog).where(ApiLog.request_id == request_id.strip()))
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="API log entry not found.")
    return ApiLogOut.model_validate(row, from_attributes=True)


@router.post("/seed", response_model=AdminActionResponse)
def admin_seed(
    request: Request,
    admin: User = Depends(require_roles("ADMIN")),
    db: Session = Depends(get_db),
) -> AdminActionResponse:
    res = seed_all(db, actor_id=admin.id, request_id=getattr(request.state, "request_id", None))
    return AdminActionResponse(
        status="ok",
        message="Database seed completed (idempotent).",
        summary=res["summary"],
    )


@router.post("/reset", response_model=AdminActionResponse)
def admin_reset(
    body: AdminResetRequest,
    request: Request,
    admin: User = Depends(require_roles("ADMIN")),
    db: Session = Depends(get_db),
) -> AdminActionResponse:
    if body.confirm != "RESET":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail='Reset confirmation failed. Send {"confirm": "RESET"} to confirm.',
        )
    summary = reset_and_reseed(db, actor_id=admin.id, request_id=getattr(request.state, "request_id", None))
    return AdminActionResponse(
        status="ok",
        message="Business data reset and reseeded cleanly; user accounts and sessions preserved.",
        summary=summary,
    )
