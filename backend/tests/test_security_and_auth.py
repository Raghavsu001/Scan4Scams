"""Tests for bcrypt security, password policy, JWT sessions, lockout, RBAC, and api_logs redaction."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import ApiLog, AuditLog, LoginAttempt, User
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
