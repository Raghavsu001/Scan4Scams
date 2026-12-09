"""End-to-end tests for transactions, atomic decisions, cases/SLA, batch, CSV export, rules, simulate, and users."""

from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.models import AuditLog, Customer, ReviewAction, Rule, RuleVersion, Transaction
from app.routers.transactions import apply_decision_atomic
from app.services.cases import compute_sla_due_iso
from app.services.export import sanitize_csv_cell
from tests.conftest import TEST_ADMIN_PW, TEST_ANALYST_PW, TEST_VIEWER_PW, auth_headers


def test_full_flow_create_score_case_decision_simulate_export(client: TestClient, seeded_db: Session) -> None:
    analyst_hdrs = auth_headers(client, "analyst.priya", TEST_ANALYST_PW)
    admin_hdrs = auth_headers(client, "admin", TEST_ADMIN_PW)
    viewer_hdrs = auth_headers(client, "viewer.anita", TEST_VIEWER_PW)

    # 1. Create a normal LOW transaction
    normal_resp = client.post(
        "/transactions",
        headers=analyst_hdrs,
        json={
            "customer_code": "CUST-2001",
            "amount_paise": 300_000,
            "merchant_name": "BigBasket",
            "merchant_category": "groceries",
            "channel": "UPI",
            "device_id": "DEV-001-A",
            "ip_address": "103.10.1.5",
            "city": "Chennai",
            "country": "India",
            "txn_time": "2026-12-09T11:00:00Z",
        },
    )
    assert normal_resp.status_code == 201, normal_resp.text
    normal = normal_resp.json()
    assert normal["risk_tier"] == "LOW"
    assert normal["case_id"] is None

    # 2. Create a suspicious CRITICAL transaction -> auto-creates a case
    sus_resp = client.post(
        "/transactions",
        headers=analyst_hdrs,
        json={
            "customer_code": "CUST-2001",
            "amount_paise": 6_000_000,
            "merchant_name": "=HYPERLINK(\"http://evil\")",
            "merchant_category": "crypto",
            "channel": "NETBANKING",
            "device_id": "DEV-UNKNOWN-99",
            "ip_address": "185.220.10.5",
            "city": "Dubai",
            "country": "UAE",
            "txn_time": "2026-12-09T02:30:00Z",
        },
    )
    assert sus_resp.status_code == 201, sus_resp.text
    sus = sus_resp.json()
    assert sus["risk_tier"] == "CRITICAL"
    assert sus["risk_score"] >= 80
    assert sus["case_id"] is not None
    assert len(sus["score_breakdown"]) >= 4

    # 3. Detail view includes customer snapshot & behavior shifts
    detail = client.get(f"/transactions/{sus['id']}", headers=viewer_hdrs)
    assert detail.status_code == 200
    d_json = detail.json()
    assert d_json["behavior_shifts"]["is_new_device"] is True
    assert d_json["behavior_shifts"]["is_location_jump"] is True

    # 4. Decision validation: FLAGGED requires >= 10 char note
    bad_dec = client.post(
        f"/transactions/{sus['id']}/decision",
        headers=analyst_hdrs,
        json={"decision": "FLAGGED", "note": "short"},
    )
    assert bad_dec.status_code == 422

    # VIEWER blocked from deciding
    assert (
        client.post(
            f"/transactions/{sus['id']}/decision",
            headers=viewer_hdrs,
            json={"decision": "FLAGGED", "note": "Long enough note for test"},
        ).status_code
        == 403
    )

    # Valid FLAGGED decision increments customer total_prior_flags and updates case
    good_dec = client.post(
        f"/transactions/{sus['id']}/decision",
        headers=analyst_hdrs,
        json={"decision": "FLAGGED", "note": "Confirmed unauthorized crypto transfer from unknown device."},
    )
    assert good_dec.status_code == 200
    assert good_dec.json()["status"] == "FLAGGED"

    # Duplicate / invalid transition returns 409
    dup_dec = client.post(
        f"/transactions/{sus['id']}/decision",
        headers=analyst_hdrs,
        json={"decision": "FLAGGED", "note": "Trying duplicate transition again."},
    )
    assert dup_dec.status_code == 409

    # Notes & tags
    assert (
        client.post(
            f"/transactions/{sus['id']}/notes",
            headers=analyst_hdrs,
            json={"body": "Escalated to fraud ops."},
        ).status_code
        == 201
    )
    assert (
        client.post(
            f"/transactions/{sus['id']}/tags",
            headers=analyst_hdrs,
            json={"tag": "new_device"},
        ).status_code
        == 201
    )

    # 5. Simulate does NOT mutate DB rules or transactions
    seeded_db.expire_all()
    amt_rule_before = seeded_db.scalar(select(Rule).where(Rule.rule_key == "AMOUNT_MULTIPLE"))
    assert amt_rule_before is not None
    orig_threshold = amt_rule_before.threshold_value

    sim_resp = client.post(
        "/rules/simulate",
        headers=analyst_hdrs,
        json={"rules": [{"rule_key": "AMOUNT_MULTIPLE", "threshold_value": 1.5, "point_weight": 65}]},
    )
    assert sim_resp.status_code == 200
    sim_data = sim_resp.json()
    assert sim_data["total_evaluated"] == 2
    seeded_db.expire_all()
    amt_rule_after = seeded_db.scalar(select(Rule).where(Rule.rule_key == "AMOUNT_MULTIPLE"))
    assert amt_rule_after is not None and amt_rule_after.threshold_value == orig_threshold

    # 6. Admin edits rule -> version bumps + RuleVersion created
    upd = client.put(
        f"/rules/{amt_rule_before.id}",
        headers=admin_hdrs,
        json={
            "threshold_value": 4.0,
            "point_weight": 35,
            "params": {},
            "enabled": True,
            "change_note": "Tightened amount threshold after Q4 audit",
        },
    )
    assert upd.status_code == 200
    assert upd.json()["version"] == 2
    seeded_db.expire_all()
    versions = list(
        seeded_db.scalars(select(RuleVersion).where(RuleVersion.rule_id == amt_rule_before.id)).all()
    )
    assert len(versions) == 2

    # 7. CSV export protects against formula injection
    csv_resp = client.get("/export/transactions.csv", headers=analyst_hdrs)
    assert csv_resp.status_code == 200
    assert "text/csv" in csv_resp.headers["content-type"]
    assert "'=HYPERLINK" in csv_resp.text

    # 8. Metrics endpoint returns valid totals
    m_resp = client.get("/metrics", headers=viewer_hdrs)
    assert m_resp.status_code == 200
    assert m_resp.json()["transaction_count"] == 2


def test_decision_atomic_rollback_on_failure(seeded_db: Session) -> None:
    cust = seeded_db.scalar(select(Customer).where(Customer.customer_code == "CUST-2001"))
    analyst = seeded_db.scalar(select(Customer))
    assert cust is not None and analyst is not None

    txn = Transaction(
        txn_ref="TXN-ROLLBACK-1",
        customer_id=cust.id,
        amount_paise=400_000,
        currency="INR",
        merchant_name="Test Merchant",
        merchant_category="retail",
        channel="UPI",
        device_id="DEV-001-A",
        ip_address="103.10.1.1",
        city="Chennai",
        country="India",
        txn_time="2026-12-09T10:00:00Z",
        risk_score=10,
        risk_tier="LOW",
        status="PENDING",
    )
    seeded_db.add(txn)
    seeded_db.commit()

    prior_flags_before = cust.total_prior_flags
    with (
        patch("app.routers.transactions.write_audit", side_effect=RuntimeError("simulated DB failure")),
        pytest.raises(RuntimeError, match="simulated DB failure"),
    ):
        apply_decision_atomic(
            db=seeded_db,
            txn=txn,
            decision="FLAGGED",
            note="Simulated failure should roll back all changes.",
            actor_id=1,
            request_id="req-rollback",
        )

    seeded_db.expire_all()
    refreshed_txn = seeded_db.get(Transaction, txn.id)
    refreshed_cust = seeded_db.get(Customer, cust.id)
    actions = list(
        seeded_db.scalars(select(ReviewAction).where(ReviewAction.transaction_id == txn.id)).all()
    )
    audits = list(
        seeded_db.scalars(select(AuditLog).where(AuditLog.request_id == "req-rollback")).all()
    )
    assert refreshed_txn is not None and refreshed_txn.status == "PENDING"
    assert refreshed_cust is not None and refreshed_cust.total_prior_flags == prior_flags_before
    assert len(actions) == 0
    assert len(audits) == 0


def test_batch_mixed_good_and_bad_rows_json_and_csv(client: TestClient) -> None:
    analyst_hdrs = auth_headers(client, "analyst.priya", TEST_ANALYST_PW)
    resp = client.post(
        "/transactions/batch",
        headers=analyst_hdrs,
        json=[
            {
                "customer_code": "CUST-2001",
                "amount_paise": 250_000,
                "merchant_name": "Swiggy",
                "merchant_category": "food_delivery",
                "channel": "UPI",
                "device_id": "DEV-001-A",
                "ip_address": "103.10.1.2",
                "city": "Chennai",
                "country": "India",
            },
            {
                "customer_code": "CUST-9999",  # nonexistent customer
                "amount_paise": 250_000,
                "merchant_name": "Swiggy",
                "merchant_category": "food_delivery",
                "channel": "UPI",
                "device_id": "DEV-001-A",
                "ip_address": "103.10.1.2",
                "city": "Chennai",
            },
            {
                "customer_code": "CUST-2001",
                "amount_paise": -500,  # invalid negative money
                "merchant_name": "Bad",
                "merchant_category": "retail",
                "channel": "UPI",
                "device_id": "DEV-001-A",
                "ip_address": "103.10.1.2",
                "city": "Chennai",
            },
        ],
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["total_rows"] == 3
    assert data["created_count"] == 1
    assert data["rejected_count"] == 2
    assert data["results"][0]["status"] == "created"
    assert data["results"][1]["status"] == "rejected"
    assert data["results"][2]["status"] == "rejected"

    csv_content = (
        "customer_code,amount_paise,merchant_name,merchant_category,channel,device_id,ip_address,city,country\n"
        "CUST-2001,180000,Zomato,dining,UPI,DEV-001-A,103.10.1.3,Chennai,India\n"
        "CUST-2001,not_a_number,Zomato,dining,UPI,DEV-001-A,103.10.1.3,Chennai,India\n"
    )
    csv_resp = client.post(
        "/transactions/batch",
        headers=analyst_hdrs,
        files={"file": ("batch.csv", csv_content.encode("utf-8"), "text/csv")},
    )
    assert csv_resp.status_code == 200
    assert csv_resp.json()["created_count"] == 1
    assert csv_resp.json()["rejected_count"] == 1


def test_last_admin_protection_and_csv_sanitization_and_sla(client: TestClient, seeded_db: Session) -> None:
    admin_hdrs = auth_headers(client, "admin", TEST_ADMIN_PW)
    users = client.get("/users", headers=admin_hdrs).json()
    admin_id = next(u["id"] for u in users if u["username"] == "admin")

    # Cannot deactivate last active admin
    r1 = client.patch(f"/users/{admin_id}", headers=admin_hdrs, json={"is_active": False})
    assert r1.status_code == 409
    # Cannot demote last active admin
    r2 = client.patch(f"/users/{admin_id}", headers=admin_hdrs, json={"role": "ANALYST"})
    assert r2.status_code == 409

    # CSV formula injection helper
    assert sanitize_csv_cell("=SUM(A1:A2)") == "'=SUM(A1:A2)"
    assert sanitize_csv_cell("+1234") == "'+1234"
    assert sanitize_csv_cell("-1234") == "'-1234"
    assert sanitize_csv_cell("@cmd") == "'@cmd"
    assert sanitize_csv_cell("Normal Merchant") == "Normal Merchant"

    # SLA due calculation
    assert compute_sla_due_iso("2026-12-09T10:00:00Z", "CRITICAL") == "2026-12-09T11:00:00Z"
    assert compute_sla_due_iso("2026-12-09T10:00:00Z", "HIGH") == "2026-12-09T14:00:00Z"
    assert compute_sla_due_iso("2026-12-09T10:00:00Z", "MEDIUM") == "2026-12-10T10:00:00Z"
    assert compute_sla_due_iso("2026-12-09T10:00:00Z", "LOW") == "2026-12-12T10:00:00Z"

    # Verify index usage via EXPLAIN QUERY PLAN for the main queue query
    plan_rows = seeded_db.execute(
        text(
            "EXPLAIN QUERY PLAN SELECT id FROM transactions "
            "WHERE status = 'PENDING' AND risk_tier = 'CRITICAL' ORDER BY txn_time DESC"
        )
    ).fetchall()
    plan_text = " ".join(str(r) for r in plan_rows)
    assert "USING" in plan_text and "INDEX" in plan_text


def test_case_close_requires_note(client: TestClient) -> None:
    analyst_hdrs = auth_headers(client, "analyst.priya", TEST_ANALYST_PW)
    sus = client.post(
        "/transactions",
        headers=analyst_hdrs,
        json={
            "customer_code": "CUST-2002",
            "amount_paise": 2_500_000,
            "merchant_name": "CoinVault",
            "merchant_category": "crypto",
            "channel": "CARD",
            "device_id": "DEV-NEW-X",
            "ip_address": "185.1.1.1",
            "city": "London",
            "country": "UK",
            "txn_time": "2026-12-09T02:00:00Z",
        },
    ).json()
    case_id = sus["case_id"]
    assert case_id is not None

    # Closing without note -> 422
    r_bad = client.patch(f"/cases/{case_id}", headers=analyst_hdrs, json={"status": "CLOSED"})
    assert r_bad.status_code == 422

    # Closing with valid note -> 200
    r_ok = client.patch(
        f"/cases/{case_id}",
        headers=analyst_hdrs,
        json={"status": "CLOSED", "note": "Customer contacted and fraud confirmed; card blocked."},
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["status"] == "CLOSED"
    assert r_ok.json()["closed_at"] is not None
