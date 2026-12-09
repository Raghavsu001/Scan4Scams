"""Authentication router: login with lockout, logout with session revocation, me, change-password."""

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_session_and_user, get_current_user
from app.middleware import get_client_ip
from app.models import LoginAttempt, User, UserSession, utc_now_iso
from app.schemas import ChangePasswordRequest, LoginRequest, LoginResponse, UserOut
from app.security import (
    create_access_token,
    hash_password,
    validate_password_policy,
    verify_dummy_password,
    verify_password,
)
from app.services.audit import write_audit

router = APIRouter(prefix="/auth", tags=["auth"])

MAX_FAILED_ATTEMPTS = 5
LOCKOUT_MINUTES = 15
GENERIC_AUTH_ERROR = "Invalid username or password."


def _parse_iso(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


@router.post("/login", response_model=LoginResponse)
def login(body: LoginRequest, request: Request, db: Session = Depends(get_db)) -> LoginResponse:
    ip = get_client_ip(request)
    request_id = getattr(request.state, "request_id", None)
    username = body.username.strip()
    now_dt = datetime.now(UTC)
    now_iso = now_dt.strftime("%Y-%m-%dT%H:%M:%SZ")

    user = db.scalar(select(User).where(User.username == username))

    if user is None:
        verify_dummy_password(body.password)
        db.add(LoginAttempt(username=username, ip=ip, success=False, reason="unknown_user", created_at=now_iso))
        write_audit(
            db,
            actor_id=None,
            event_type="LOGIN_FAILED",
            entity_type="AUTH",
            entity_id=username,
            details={"username": username, "reason": "invalid_credentials", "ip": ip},
            request_id=request_id,
        )
        db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=GENERIC_AUTH_ERROR)

    if not user.is_active:
        db.add(LoginAttempt(username=username, ip=ip, success=False, reason="inactive_user", created_at=now_iso))
        write_audit(
            db,
            actor_id=user.id,
            event_type="LOGIN_FAILED",
            entity_type="USER",
            entity_id=user.id,
            details={"username": username, "reason": "inactive_user", "ip": ip},
            request_id=request_id,
        )
        db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=GENERIC_AUTH_ERROR)

    # Check active lockout
    if user.locked_until:
        locked_dt = _parse_iso(user.locked_until)
        if locked_dt > now_dt:
            remaining_min = max(1, int((locked_dt - now_dt).total_seconds() // 60) + 1)
            db.add(LoginAttempt(username=username, ip=ip, success=False, reason="account_locked", created_at=now_iso))
            write_audit(
                db,
                actor_id=user.id,
                event_type="LOGIN_FAILED",
                entity_type="USER",
                entity_id=user.id,
                details={"username": username, "reason": "account_locked", "ip": ip},
                request_id=request_id,
            )
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_423_LOCKED,
                detail=f"Account is temporarily locked due to repeated failed attempts. Try again in ~{remaining_min} minute(s).",
            )
        # Lock expired; clear stale lockout state
        user.locked_until = None
        user.failed_attempts = 0

    if not verify_password(body.password, user.password_hash):
        user.failed_attempts += 1
        reason = "invalid_password"
        if user.failed_attempts >= MAX_FAILED_ATTEMPTS:
            lock_until_dt = now_dt + timedelta(minutes=LOCKOUT_MINUTES)
            user.locked_until = lock_until_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
            reason = "locked_after_failures"
        db.add(LoginAttempt(username=username, ip=ip, success=False, reason=reason, created_at=now_iso))
        write_audit(
            db,
            actor_id=user.id,
            event_type="LOGIN_FAILED",
            entity_type="USER",
            entity_id=user.id,
            details={
                "username": username,
                "reason": reason,
                "failed_attempts": user.failed_attempts,
                "ip": ip,
            },
            request_id=request_id,
        )
        db.commit()
        if user.failed_attempts >= MAX_FAILED_ATTEMPTS:
            raise HTTPException(
                status_code=status.HTTP_423_LOCKED,
                detail=f"Account locked for {LOCKOUT_MINUTES} minutes after {MAX_FAILED_ATTEMPTS} consecutive failed login attempts.",
            )
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=GENERIC_AUTH_ERROR)

    # Success
    user.failed_attempts = 0
    user.locked_until = None
    user.last_login_at = now_iso

    token, jti, issued_at, expires_at = create_access_token(user_id=user.id, role=user.role)
    db.add(
        UserSession(
            jti=jti,
            user_id=user.id,
            issued_at=issued_at,
            expires_at=expires_at,
            revoked=False,
            ip=ip,
            created_at=now_iso,
        )
    )
    db.add(LoginAttempt(username=username, ip=ip, success=True, reason="ok", created_at=now_iso))
    write_audit(
        db,
        actor_id=user.id,
        event_type="LOGIN_SUCCESS",
        entity_type="USER",
        entity_id=user.id,
        details={"username": username, "role": user.role, "ip": ip},
        request_id=request_id,
    )
    db.commit()
    request.state.user_id = user.id
    request.state.user_role = user.role

    return LoginResponse(
        access_token=token,
        token_type="bearer",
        expires_at=expires_at,
        user=UserOut.model_validate(user),
    )


@router.post("/logout")
def logout(
    request: Request,
    pair: tuple[UserSession, User] = Depends(get_current_session_and_user),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    session_row, user = pair
    now_iso = utc_now_iso()
    session_row.revoked = True
    session_row.revoked_at = now_iso
    write_audit(
        db,
        actor_id=user.id,
        event_type="LOGOUT",
        entity_type="USER",
        entity_id=user.id,
        details={"jti": session_row.jti},
        request_id=getattr(request.state, "request_id", None),
    )
    db.commit()
    return {"status": "ok", "message": "Signed out successfully."}


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)) -> UserOut:
    return UserOut.model_validate(user)


@router.post("/change-password")
def change_password(
    body: ChangePasswordRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect.",
        )
    if body.current_password == body.new_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="New password must be different from your current password.",
        )
    try:
        validate_password_policy(body.new_password)
        user.password_hash = hash_password(body.new_password)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    write_audit(
        db,
        actor_id=user.id,
        event_type="PASSWORD_CHANGED",
        entity_type="USER",
        entity_id=user.id,
        details={"username": user.username, "self_service": True},
        request_id=getattr(request.state, "request_id", None),
    )
    db.commit()
    return {"status": "ok", "message": "Password updated successfully."}
