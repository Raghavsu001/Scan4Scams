"""Tests for bcrypt security, password policy, JWT sessions, lockout, RBAC, and api_logs redaction."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import ApiLog, AuditLog, LoginAttempt, PasswordResetToken, User
from app.security import hash_password, validate_password_policy, verify_password
from tests.conftest import TEST_ADMIN_PW, TEST_ANALYST_PW, TEST_VIEWER_PW, auth_headers


def test_bcrypt_hashing_and_72_byte_guard() -> None:
    pw = "Strong@Pass2026!"
    hashed = hash_password(pw)
    assert hashed != pw
    assert hashed.startswith("$2b$12$")
    assert verify_password(pw, hashed) is True
    assert verify_password("Wrong@Pass2026!", hashed) is False

    too_long = "A" * 73
    with pytest.raises(ValueError, match="72 bytes"):
        hash_password(too_long)
    assert verify_password(too_long, hashed) is False


@pytest.mark.parametrize(
    "bad_pw",
    [
        "Short1!",
        "alllowercase1!",
        "ALLUPPERCASE1!",
        "NoDigitsHere!!",
        "NoSymbolsHere12",
        "A1a!" + ("x" * 70),
    ],
)
def test_password_policy_rejects_weak_or_oversize(bad_pw: str) -> None:
    with pytest.raises(ValueError):
        validate_password_policy(bad_pw)


def test_password_policy_accepts_valid() -> None:
    validate_password_policy("Valid@Password2026!")


def test_health_and_security_headers(client: TestClient) -> None:
    resp = client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["db"] == "ok"
    assert "X-Request-ID" in resp.headers
    assert resp.headers["X-Content-Type-Options"] == "nosniff"
    assert resp.headers["X-Frame-Options"] == "DENY"


def test_login_logout_revoke_and_api_log_redaction(client: TestClient, seeded_db: Session) -> None:
    resp = client.post("/auth/login", json={"username": "admin", "password": TEST_ADMIN_PW})
    assert resp.status_code == 200
    body = resp.json()
    token = body["access_token"]
    assert "password_hash" not in body["user"]
    req_id = resp.headers["X-Request-ID"]

    # Verify api_logs recorded and redacted both password and access_token
    seeded_db.expire_all()
    api_log = seeded_db.scalar(select(ApiLog).where(ApiLog.request_id == req_id))
    assert api_log is not None
    assert api_log.status_code == 200
    assert TEST_ADMIN_PW not in (api_log.request_body or "")
    assert "[REDACTED]" in (api_log.request_body or "")
    assert token not in (api_log.response_body or "")
    assert "[REDACTED]" in (api_log.response_body or "")

    # Verify /auth/me works
    headers = {"Authorization": f"Bearer {token}"}
    me = client.get("/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["username"] == "admin"

    # Logout revokes session
    lo = client.post("/auth/logout", headers=headers)
    assert lo.status_code == 200

    # Subsequent call with revoked JWT must fail with 401
    after = client.get("/auth/me", headers=headers)
    assert after.status_code == 401


def test_login_generic_error_and_lockout_after_5_failures(client: TestClient, seeded_db: Session) -> None:
    unknown = client.post("/auth/login", json={"username": "no_such_user", "password": "Bad@Password1!"})
    wrong = client.post("/auth/login", json={"username": "viewer.anita", "password": "Wrong@Password1!"})
    assert unknown.status_code == 401
    assert wrong.status_code == 401
    assert unknown.json()["error"]["message"] == wrong.json()["error"]["message"]

    # 4 more wrong attempts -> 5th triggers 423 lockout
    for i in range(4):
        r = client.post("/auth/login", json={"username": "viewer.anita", "password": f"Wrong@Pass{i}!"})
        if i < 3:
            assert r.status_code == 401
        else:
            assert r.status_code == 423

    # Even correct password is blocked while locked
    locked = client.post("/auth/login", json={"username": "viewer.anita", "password": TEST_VIEWER_PW})
    assert locked.status_code == 423

    seeded_db.expire_all()
    attempts = list(
        seeded_db.scalars(select(LoginAttempt).where(LoginAttempt.username == "viewer.anita")).all()
    )
    assert len(attempts) >= 6
    user = seeded_db.scalar(select(User).where(User.username == "viewer.anita"))
    assert user is not None and user.locked_until is not None


def test_rbac_viewer_blocked_from_admin_and_analyst_routes(client: TestClient) -> None:
    viewer_hdrs = auth_headers(client, "viewer.anita", TEST_VIEWER_PW)
    analyst_hdrs = auth_headers(client, "analyst.priya", TEST_ANALYST_PW)

    assert client.get("/users", headers=viewer_hdrs).status_code == 403
    assert client.get("/users", headers=analyst_hdrs).status_code == 403
    assert client.get("/admin/api-logs", headers=viewer_hdrs).status_code == 403
    assert client.get("/admin/api-logs", headers=analyst_hdrs).status_code == 403
    assert client.get("/audit-logs", headers=viewer_hdrs).status_code == 403
    assert client.get("/audit-logs", headers=analyst_hdrs).status_code == 200
    assert client.get("/metrics", headers=viewer_hdrs).status_code == 200
    assert client.get("/transactions", headers=viewer_hdrs).status_code == 200


def test_change_password_flow(client: TestClient, seeded_db: Session) -> None:
    hdrs = auth_headers(client, "analyst.priya", TEST_ANALYST_PW)
    new_pw = "Analyst@Updated2026!"
    r = client.post(
        "/auth/change-password",
        headers=hdrs,
        json={"current_password": TEST_ANALYST_PW, "new_password": new_pw},
    )
    assert r.status_code == 200
    seeded_db.expire_all()
    audit_row = seeded_db.scalar(select(AuditLog).where(AuditLog.event_type == "PASSWORD_CHANGED"))
    assert audit_row is not None
    # Login works with new password
    assert client.post("/auth/login", json={"username": "analyst.priya", "password": new_pw}).status_code == 200


def test_signup_creates_user_and_rejects_admin_and_duplicates(
    client: TestClient, seeded_db: Session
) -> None:
    # Attempting to self-register as ADMIN is rejected
    bad_role = client.post(
        "/auth/signup",
        json={
            "username": "rogue.admin",
            "full_name": "Rogue Admin",
            "email": "rogue@test.local",
            "password": "Strong@SignUp2026!",
            "role": "ADMIN",
        },
    )
    assert bad_role.status_code == 422

    # Valid self-signup creates DB row, bcrypt hash, active session, and audit log
    resp = client.post(
        "/auth/signup",
        json={
            "username": "analyst.meera",
            "full_name": "Meera Krishnan",
            "email": "meera@test.local",
            "password": "Strong@SignUp2026!",
            "role": "ANALYST",
        },
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["user"]["username"] == "analyst.meera"
    assert body["user"]["role"] == "ANALYST"
    assert "password_hash" not in body["user"]

    # Returned JWT works immediately on /auth/me
    me = client.get("/auth/me", headers={"Authorization": f"Bearer {body['access_token']}"})
    assert me.status_code == 200
    assert me.json()["email"] == "meera@test.local"

    # Stored in SQLite with bcrypt cost-12 hash and USER_REGISTERED audit log
    seeded_db.expire_all()
    db_user = seeded_db.scalar(select(User).where(User.username == "analyst.meera"))
    assert db_user is not None
    assert db_user.password_hash.startswith("$2b$12$")
    audit = seeded_db.scalar(select(AuditLog).where(AuditLog.event_type == "USER_REGISTERED"))
    assert audit is not None

    # Duplicate username or email rejected with 409
    dup = client.post(
        "/auth/signup",
        json={
            "username": "analyst.meera",
            "full_name": "Duplicate",
            "email": "other@test.local",
            "password": "Strong@SignUp2026!",
            "role": "VIEWER",
        },
    )
    assert dup.status_code == 409


def test_forgot_and_reset_password_flow_and_redaction(
    client: TestClient, seeded_db: Session
) -> None:
    # Sign in as viewer to create an active session that must be revoked on reset
    old_hdrs = auth_headers(client, "viewer.anita", TEST_VIEWER_PW)
    assert client.get("/auth/me", headers=old_hdrs).status_code == 200

    # Unknown account returns generic response with no token
    unknown = client.post("/auth/forgot-password", json={"identifier": "nobody@test.local"})
    assert unknown.status_code == 200
    assert unknown.json()["dev_reset_token"] is None

    # Known account by email generates one-time hashed reset token
    fp = client.post("/auth/forgot-password", json={"identifier": "anita@test.local"})
    assert fp.status_code == 200
    raw_token = fp.json()["dev_reset_token"]
    assert raw_token is not None and raw_token.startswith("sp_")
    req_id = fp.headers["X-Request-ID"]

    # DB stores only SHA-256 hash (never raw token) and api_logs redacts dev_reset_token
    seeded_db.expire_all()
    reset_rows = list(seeded_db.scalars(select(PasswordResetToken)).all())
    assert len(reset_rows) == 1
    assert reset_rows[0].token_hash != raw_token
    api_row = seeded_db.scalar(select(ApiLog).where(ApiLog.request_id == req_id))
    assert api_row is not None
    assert raw_token not in (api_row.response_body or "")
    assert "[REDACTED]" in (api_row.response_body or "")

    # Complete reset with new strong password
    new_pw = "Viewer@ResetPass2026!"
    rp = client.post(
        "/auth/reset-password",
        json={"token": raw_token, "new_password": new_pw},
    )
    assert rp.status_code == 200, rp.text

    # Replaying the same token fails
    replay = client.post(
        "/auth/reset-password",
        json={"token": raw_token, "new_password": "Another@Pass2026!"},
    )
    assert replay.status_code == 400

    # Old JWT session was revoked
    assert client.get("/auth/me", headers=old_hdrs).status_code == 401

    # Old password fails; new password logs in
    assert (
        client.post("/auth/login", json={"username": "viewer.anita", "password": TEST_VIEWER_PW}).status_code
        == 401
    )
    assert (
        client.post("/auth/login", json={"username": "viewer.anita", "password": new_pw}).status_code == 200
    )

    seeded_db.expire_all()
    events = {r.event_type for r in seeded_db.scalars(select(AuditLog)).all()}
    assert "PASSWORD_RESET_REQUESTED" in events
    assert "PASSWORD_RESET_COMPLETED" in events
