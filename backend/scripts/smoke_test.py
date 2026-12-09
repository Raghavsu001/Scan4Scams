"""Smoke test exercising the live API end-to-end (Phase 1 & 2 verification gate)."""

import os
import sys

import httpx
from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))

BASE_URL = os.getenv("SMOKE_BASE_URL", "http://127.0.0.1:8000")
ADMIN_PW = os.environ["SEED_ADMIN_PASSWORD"]
ANALYST_PW = os.environ["SEED_ANALYST_PASSWORD"]
VIEWER_PW = os.environ["SEED_VIEWER_PASSWORD"]


def main() -> None:
    with httpx.Client(base_url=BASE_URL, timeout=15.0) as client:
        h = client.get("/health")
        print(f"GET /health -> {h.status_code} {h.json()}")
        assert h.status_code == 200

        # Login as each role
        tokens: dict[str, str] = {}
        for role, username, pw in [
            ("ADMIN", "admin", ADMIN_PW),
            ("ANALYST", "analyst.priya", ANALYST_PW),
            ("VIEWER", "viewer.anita", VIEWER_PW),
        ]:
            r = client.post("/auth/login", json={"username": username, "password": pw})
            print(f"POST /auth/login ({role}) -> {r.status_code} req_id={r.headers.get('x-request-id')}")
            assert r.status_code == 200, r.text
            tokens[role] = r.json()["access_token"]

        admin_h = {"Authorization": f"Bearer {tokens['ADMIN']}"}
        analyst_h = {"Authorization": f"Bearer {tokens['ANALYST']}"}
        viewer_h = {"Authorization": f"Bearer {tokens['VIEWER']}"}

        # Create normal LOW transaction
        r_low = client.post(
            "/transactions",
            headers=analyst_h,
            json={
                "customer_code": "CUST-1001",
                "amount_paise": 150_000,
                "merchant_name": "BigBasket",
                "merchant_category": "groceries",
                "channel": "UPI",
                "device_id": "DEV-001-A",
                "ip_address": "103.21.10.5",
                "city": "Chennai",
                "country": "India",
                "txn_time": "2026-12-09T11:30:00Z",
            },
        )
        print(f"POST /transactions (LOW) -> {r_low.status_code} tier={r_low.json().get('risk_tier')}")
        assert r_low.status_code == 201

        # Create suspicious CRITICAL transaction
        r_high = client.post(
            "/transactions",
            headers=analyst_h,
            json={
                "customer_code": "CUST-1001",
                "amount_paise": 7_500_000,
                "merchant_name": "CoinVault Exchange",
                "merchant_category": "crypto",
                "channel": "NETBANKING",
                "device_id": "DEV-ROGUE-77",
                "ip_address": "185.220.10.99",
                "city": "Dubai",
                "country": "UAE",
                "txn_time": "2026-12-09T02:15:00Z",
            },
        )
        high_data = r_high.json()
        print(
            f"POST /transactions (SUSPICIOUS) -> {r_high.status_code} "
            f"score={high_data.get('risk_score')} tier={high_data.get('risk_tier')} "
            f"rules={[b['rule_key'] for b in high_data.get('score_breakdown', [])]}"
        )
        assert r_high.status_code == 201 and high_data["risk_tier"] in ("HIGH", "CRITICAL")

        # Make decision
        r_dec = client.post(
            f"/transactions/{high_data['id']}/decision",
            headers=analyst_h,
            json={"decision": "FLAGGED", "note": "Smoke test confirmed high-risk crypto anomaly."},
        )
        print(f"POST /transactions/{high_data['id']}/decision -> {r_dec.status_code}")
        assert r_dec.status_code == 200

        # Edit rule as admin
        rules = client.get("/rules", headers=admin_h).json()
        amt_rule = next(r for r in rules if r["rule_key"] == "AMOUNT_MULTIPLE")
        r_rule = client.put(
            f"/rules/{amt_rule['id']}",
            headers=admin_h,
            json={
                "threshold_value": amt_rule["threshold_value"],
                "point_weight": amt_rule["point_weight"],
                "params": amt_rule["params"],
                "enabled": amt_rule["enabled"],
                "change_note": "Smoke test rule audit check",
            },
        )
        print(f"PUT /rules/{amt_rule['id']} -> {r_rule.status_code} version={r_rule.json().get('version')}")
        assert r_rule.status_code == 200

        # Dry-run simulate
        r_sim = client.post(
            "/rules/simulate",
            headers=analyst_h,
            json={"rules": [{"rule_key": "AMOUNT_MULTIPLE", "threshold_value": 2.5}]},
        )
        print(f"POST /rules/simulate -> {r_sim.status_code} evaluated={r_sim.json().get('total_evaluated')}")
        assert r_sim.status_code == 200

        # Export CSV
        r_csv = client.get("/export/transactions.csv", headers=analyst_h)
        print(f"GET /export/transactions.csv -> {r_csv.status_code} bytes={len(r_csv.content)}")
        assert r_csv.status_code == 200

        # Metrics as VIEWER
        r_met = client.get("/metrics", headers=viewer_h)
        print(f"GET /metrics -> {r_met.status_code} txns={r_met.json().get('transaction_count')}")
        assert r_met.status_code == 200

        # Verify audit_logs and api_logs
        r_aud = client.get("/audit-logs?page_size=10", headers=admin_h)
        r_api = client.get("/admin/api-logs?page_size=10", headers=admin_h)
        print(f"GET /audit-logs -> {r_aud.status_code} total={r_aud.json().get('total')}")
        print(f"GET /admin/api-logs -> {r_api.status_code} total={r_api.json().get('total')}")
        assert r_aud.status_code == 200 and r_aud.json()["total"] >= 5
        assert r_api.status_code == 200 and r_api.json()["total"] >= 8

        # OpenAPI docs
        r_docs = client.get("/openapi.json")
        paths = sorted(r_docs.json()["paths"].keys())
        print(f"OpenAPI endpoints ({len(paths)}): {', '.join(paths)}")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"SMOKE TEST FAILED: {exc}", file=sys.stderr)
        sys.exit(1)
