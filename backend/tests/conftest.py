"""Pytest fixtures providing an isolated SQLite database and FastAPI TestClient."""

from collections.abc import Generator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.config import get_settings
from app.database import Base, build_engine, get_db
from app.main import create_app
from app.models import Customer, User, utc_now_iso
from app.security import hash_password
from app.services.seeding import seed_rules

TEST_ADMIN_PW = "Admin@TestPass2026!"
TEST_ANALYST_PW = "Analyst@TestPass2026!"
TEST_VIEWER_PW = "Viewer@TestPass2026!"


@pytest.fixture()
def db_session_factory(tmp_path: Path):
    db_file = tmp_path / "test_app.db"
    engine = build_engine(f"sqlite:///{db_file.as_posix()}")
    import app.models  # noqa: F401

    Base.metadata.create_all(bind=engine)
    factory = sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=False)
    yield factory
    engine.dispose()


@pytest.fixture()
def seeded_db(db_session_factory) -> Generator[Session, None, None]:
    db = db_session_factory()
    now = utc_now_iso()
    admin = User(
        username="admin",
        full_name="Test Admin",
        email="admin@test.local",
        role="ADMIN",
        password_hash=hash_password(TEST_ADMIN_PW),
        is_active=True,
        created_at=now,
    )
    analyst = User(
        username="analyst.priya",
        full_name="Priya Analyst",
        email="priya@test.local",
        role="ANALYST",
        password_hash=hash_password(TEST_ANALYST_PW),
        is_active=True,
        created_at=now,
    )
    viewer = User(
        username="viewer.anita",
        full_name="Anita Viewer",
        email="anita@test.local",
        role="VIEWER",
        password_hash=hash_password(TEST_VIEWER_PW),
        is_active=True,
        created_at=now,
    )
    db.add_all([admin, analyst, viewer])
    db.flush()

    seed_rules(db, admin.id)

    c1 = Customer(
        customer_code="CUST-2001",
        name="Aarav Sharma",
        home_city="Chennai",
        home_country="India",
        avg_txn_paise=500_000,
        typical_start_hour=8,
        typical_end_hour=22,
        known_devices=["DEV-001-A"],
        known_cities=["Chennai", "Bengaluru"],
        total_prior_flags=0,
        watchlist_status="NONE",
        created_at=now,
    )
    c2 = Customer(
        customer_code="CUST-2002",
        name="Watchlist Customer",
        home_city="Mumbai",
        home_country="India",
        avg_txn_paise=400_000,
        typical_start_hour=9,
        typical_end_hour=21,
        known_devices=["DEV-002-A"],
        known_cities=["Mumbai"],
        total_prior_flags=3,
        watchlist_status="WATCHLIST",
        created_at=now,
    )
    db.add_all([c1, c2])
    db.commit()
    try:
        yield db
    finally:
        db.close()


@pytest.fixture()
def client(db_session_factory, seeded_db: Session) -> Generator[TestClient, None, None]:
    get_settings.cache_clear()
    app = create_app()
    app.state.session_factory = db_session_factory

    def _override_get_db() -> Generator[Session, None, None]:
        db = db_session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _override_get_db
    with TestClient(app) as tc:
        yield tc


def auth_headers(client: TestClient, username: str, password: str) -> dict[str, str]:
    resp = client.post("/auth/login", json={"username": username, "password": password})
    assert resp.status_code == 200, resp.text
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}
