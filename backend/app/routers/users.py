"""Admin user management router with last-admin protection."""

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import require_roles
from app.models import User, utc_now_iso
from app.schemas import UserCreateRequest, UserOut, UserUpdateRequest
from app.security import hash_password, validate_password_policy
from app.services.audit import write_audit

router = APIRouter(prefix="/users", tags=["users"])


@router.get("", response_model=list[UserOut])
def list_users(
    _admin: User = Depends(require_roles("ADMIN")),
    db: Session = Depends(get_db),
) -> list[UserOut]:
    users = list(db.scalars(select(User).order_by(User.id.asc())).all())
    return [UserOut.model_validate(u) for u in users]


@router.post("", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def create_user(
    body: UserCreateRequest,
    request: Request,
    admin: User = Depends(require_roles("ADMIN")),
    db: Session = Depends(get_db),
) -> UserOut:
    existing_username = db.scalar(select(User).where(User.username == body.username.strip()))
    if existing_username is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Username already exists.")

    existing_email = db.scalar(select(User).where(User.email == str(body.email).lower()))
    if existing_email is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email address is already in use.")

    try:
        validate_password_policy(body.password)
        pw_hash = hash_password(body.password)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    user = User(
        username=body.username.strip(),
        full_name=body.full_name.strip(),
        email=str(body.email).lower(),
        role=body.role,
        password_hash=pw_hash,
        is_active=True,
        created_at=utc_now_iso(),
    )
    db.add(user)
    db.flush()

    write_audit(
        db,
        actor_id=admin.id,
        event_type="USER_CREATED",
        entity_type="USER",
        entity_id=user.id,
        details={"username": user.username, "role": user.role, "email": user.email},
        request_id=getattr(request.state, "request_id", None),
    )
    db.commit()
    return UserOut.model_validate(user)


@router.patch("/{user_id}", response_model=UserOut)
def update_user(
    user_id: int,
    body: UserUpdateRequest,
    request: Request,
    admin: User = Depends(require_roles("ADMIN")),
    db: Session = Depends(get_db),
) -> UserOut:
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    before = {
        "full_name": target.full_name,
        "role": target.role,
        "is_active": target.is_active,
    }

    would_demote = body.role is not None and target.role == "ADMIN" and body.role != "ADMIN"
    would_deactivate = body.is_active is False and target.is_active and target.role == "ADMIN"

    if would_demote or would_deactivate:
        active_admins = (
            db.scalar(
                select(func.count(User.id))
                .where(User.role == "ADMIN")
                .where(User.is_active.is_(True))
            )
            or 0
        )
        if active_admins <= 1:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cannot deactivate or demote the last active administrator.",
            )

    if body.full_name is not None:
        target.full_name = body.full_name.strip()
    if body.role is not None:
        target.role = body.role
    if body.is_active is not None:
        target.is_active = body.is_active
        if body.is_active:
            target.failed_attempts = 0
            target.locked_until = None

    password_reset = False
    if body.reset_password is not None:
        try:
            validate_password_policy(body.reset_password)
            target.password_hash = hash_password(body.reset_password)
            target.failed_attempts = 0
            target.locked_until = None
            password_reset = True
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    after = {
        "full_name": target.full_name,
        "role": target.role,
        "is_active": target.is_active,
    }
    request_id = getattr(request.state, "request_id", None)
    write_audit(
        db,
        actor_id=admin.id,
        event_type="USER_UPDATED",
        entity_type="USER",
        entity_id=target.id,
        details={"username": target.username, "before": before, "after": after, "password_reset": password_reset},
        request_id=request_id,
    )
    if password_reset:
        write_audit(
            db,
            actor_id=admin.id,
            event_type="PASSWORD_CHANGED",
            entity_type="USER",
            entity_id=target.id,
            details={"username": target.username, "admin_reset": True},
            request_id=request_id,
        )
    db.commit()
    return UserOut.model_validate(target)
