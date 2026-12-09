"""Security utilities: bcrypt hashing (cost 12), password policy, and HS256 JWT."""

import hmac
import re
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import bcrypt
import jwt

from app.config import get_settings

BCRYPT_ROUNDS = 12
MAX_PASSWORD_BYTES = 72
JWT_ALGORITHM = "HS256"

# Pre-computed dummy bcrypt hash (cost 12) used when a username is not found
# so login timing remains consistent across existing and unknown accounts.
_DUMMY_BCRYPT_HASH = bcrypt.hashpw(b"Dummy@TimingGuard2026!", bcrypt.gensalt(rounds=BCRYPT_ROUNDS)).decode("utf-8")


def validate_password_policy(password: str) -> None:
    """Enforce password complexity and bcrypt's 72-byte ceiling."""
    if not isinstance(password, str):
        raise ValueError("Password must be a string.")
    pw_bytes = password.encode("utf-8")
    if len(pw_bytes) > MAX_PASSWORD_BYTES:
        raise ValueError("Password must not exceed 72 bytes in UTF-8 encoding.")
    if len(password) < 10:
        raise ValueError("Password must be at least 10 characters long.")
    if not re.search(r"[A-Z]", password):
        raise ValueError("Password must contain at least one uppercase letter.")
    if not re.search(r"[a-z]", password):
        raise ValueError("Password must contain at least one lowercase letter.")
    if not re.search(r"\d", password):
        raise ValueError("Password must contain at least one digit.")
    if not re.search(r"[^A-Za-z0-9]", password):
        raise ValueError("Password must contain at least one symbol.")


def hash_password(password: str) -> str:
    """Hash a password with bcrypt (cost 12), rejecting inputs over 72 bytes."""
    pw_bytes = password.encode("utf-8")
    if len(pw_bytes) > MAX_PASSWORD_BYTES:
        raise ValueError("Password must not exceed 72 bytes in UTF-8 encoding.")
    salt = bcrypt.gensalt(rounds=BCRYPT_ROUNDS)
    return bcrypt.hashpw(pw_bytes, salt).decode("utf-8")


def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verify a password against a stored bcrypt hash safely."""
    pw_bytes = plain_password.encode("utf-8")
    if len(pw_bytes) > MAX_PASSWORD_BYTES:
        return False
    try:
        return bcrypt.checkpw(pw_bytes, password_hash.encode("utf-8"))
    except ValueError:
        return False


def verify_dummy_password(plain_password: str) -> None:
    """Perform a dummy bcrypt check to keep timing uniform on unknown usernames."""
    pw_bytes = plain_password.encode("utf-8")[:MAX_PASSWORD_BYTES]
    bcrypt.checkpw(pw_bytes, _DUMMY_BCRYPT_HASH.encode("utf-8"))


def constant_time_equals(a: str, b: str) -> bool:
    """Compare two strings in constant time."""
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))


def create_access_token(
    user_id: int,
    role: str,
    jti: str | None = None,
    expires_minutes: int | None = None,
) -> tuple[str, str, str, str]:
    """Create a signed HS256 JWT and return (token, jti, issued_at_iso, expires_at_iso)."""
    settings = get_settings()
    token_jti = jti or str(uuid.uuid4())
    now = datetime.now(UTC)
    ttl = expires_minutes if expires_minutes is not None else settings.JWT_EXPIRE_MINUTES
    exp = now + timedelta(minutes=ttl)

    payload: dict[str, Any] = {
        "sub": str(user_id),
        "role": role,
        "jti": token_jti,
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    token = jwt.encode(payload, settings.SECRET_KEY, algorithm=JWT_ALGORITHM)
    return (
        token,
        token_jti,
        now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        exp.strftime("%Y-%m-%dT%H:%M:%SZ"),
    )


def decode_access_token(token: str) -> dict[str, Any]:
    """Decode and verify a signed HS256 JWT."""
    settings = get_settings()
    payload = jwt.decode(
        token,
        settings.SECRET_KEY,
        algorithms=[JWT_ALGORITHM],
        options={"require": ["sub", "role", "jti", "exp"]},
    )
    return dict(payload)
