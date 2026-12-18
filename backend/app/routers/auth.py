"""Authentication router: login, self-signup, forgot/reset password, logout, me, change-password."""

import hashlib
import secrets
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.deps import get_current_session_and_user, get_current_user
from app.middleware import get_client_ip
from app.models import LoginAttempt, PasswordResetToken, User, UserSession, utc_now_iso
from app.schemas import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    LoginRequest,
    LoginResponse,
    ResetPasswordRequest,
    SignUpRequest,
    UserOut,
)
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
RESET_TOKEN_EXPIRE_MINUTES = 15
GENERIC_AUTH_ERROR = "Invalid username or password."
GENERIC_RESET_MESSAGE = (
    "If an active account matches that username or email, a one-time password reset token has been generated."
)


def _hash_reset_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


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


@router.post("/signup", response_model=LoginResponse, status_code=status.HTTP_201_CREATED)
def signup(body: SignUpRequest, request: Request, db: Session = Depends(get_db)) -> LoginResponse:
    """Self-register a new non-admin operator account (VIEWER or ANALYST) and open a session."""
    ip = get_client_ip(request)
    request_id = getattr(request.state, "request_id", None)
    username = body.username.strip()
    email = body.email.strip().lower()
    full_name = body.full_name.strip()
    now_iso = utc_now_iso()

    if db.scalar(select(User).where(User.username == username)) is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Username is already taken.")
    if db.scalar(select(User).where(User.email == email)) is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email address is already registered.")

    try:
        validate_password_policy(body.password)
        pw_hash = hash_password(body.password)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    user = User(
        username=username,
        full_name=full_name,
        email=email,
        role=body.role,
        password_hash=pw_hash,
        is_active=True,
        last_login_at=now_iso,
        created_at=now_iso,
    )
    db.add(user)
    db.flush()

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
    write_audit(
        db,
        actor_id=user.id,
        event_type="USER_REGISTERED",
        entity_type="USER",
        entity_id=user.id,
        details={"username": user.username, "email": user.email, "role": user.role, "ip": ip},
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


@router.post("/forgot-password", response_model=ForgotPasswordResponse)
def forgot_password(
    body: ForgotPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> ForgotPasswordResponse:
    """Generate a one-time SHA-256 hashed reset token stored in SQLite (15-min TTL)."""
    settings = get_settings()
    ip = get_client_ip(request)
    request_id = getattr(request.state, "request_id", None)
    ident = body.identifier.strip()
    ident_lower = ident.lower()
    now_dt = datetime.now(UTC)
    now_iso = now_dt.strftime("%Y-%m-%dT%H:%M:%SZ")

    user = db.scalar(
        select(User).where(or_(User.username == ident, User.email == ident_lower))
    )

    dev_token: str | None = None
    if user is not None and user.is_active:
        # Invalidate any existing unused reset tokens for this account
        db.execute(
            update(PasswordResetToken)
            .where(PasswordResetToken.user_id == user.id)
            .where(PasswordResetToken.used.is_(False))
            .values(used=True, used_at=now_iso)
        )
        raw_token = f"sp_{secrets.token_urlsafe(24)}"
        expires_iso = (now_dt + timedelta(minutes=RESET_TOKEN_EXPIRE_MINUTES)).strftime(
            "%Y-%m-%dT%H:%M:%SZ"
        )
        db.add(
            PasswordResetToken(
                user_id=user.id,
                token_hash=_hash_reset_token(raw_token),
                expires_at=expires_iso,
                used=False,
                requested_ip=ip,
                created_at=now_iso,
            )
        )
        write_audit(
            db,
            actor_id=user.id,
            event_type="PASSWORD_RESET_REQUESTED",
            entity_type="USER",
            entity_id=user.id,
            details={"username": user.username, "ip": ip, "expires_at": expires_iso},
            request_id=request_id,
        )
        db.commit()
        if settings.APP_ENV.strip().lower() in {"dev", "development", "test"}:
            dev_token = raw_token

    return ForgotPasswordResponse(
        status="ok",
        message=GENERIC_RESET_MESSAGE,
        expires_in_minutes=RESET_TOKEN_EXPIRE_MINUTES,
        dev_reset_token=dev_token,
    )


@router.post("/reset-password")
def reset_password(
    body: ResetPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Verify one-time reset token, update bcrypt hash, unlock account, and revoke active sessions."""
    ip = get_client_ip(request)
    request_id = getattr(request.state, "request_id", None)
    now_dt = datetime.now(UTC)
    now_iso = now_dt.strftime("%Y-%m-%dT%H:%M:%SZ")

    try:
        validate_password_policy(body.new_password)
        new_hash = hash_password(body.new_password)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    token_hash = _hash_reset_token(body.token.strip())
    reset_row = db.scalar(
        select(PasswordResetToken).where(PasswordResetToken.token_hash == token_hash)
    )
    if reset_row is None or reset_row.used or _parse_iso(reset_row.expires_at) <= now_dt:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Reset token is invalid or has expired.",
        )

    user = db.get(User, reset_row.user_id)
    if user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Reset token is invalid or has expired.",
        )

    # Atomic update: rotate password, clear lockout, mark token used, revoke all sessions, audit
    user.password_hash = new_hash
    user.failed_attempts = 0
    user.locked_until = None
    reset_row.used = True
    reset_row.used_at = now_iso

    db.execute(
        update(UserSession)
        .where(UserSession.user_id == user.id)
        .where(UserSession.revoked.is_(False))
        .values(revoked=True, revoked_at=now_iso)
    )
    write_audit(
        db,
        actor_id=user.id,
        event_type="PASSWORD_RESET_COMPLETED",
        entity_type="USER",
        entity_id=user.id,
        details={"username": user.username, "ip": ip, "sessions_revoked": True},
        request_id=request_id,
    )
    db.commit()
    return {"status": "ok", "message": "Password has been reset. You can now sign in with your new password."}
