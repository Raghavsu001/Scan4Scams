# SentinelPay Risk Console — 3-Minute Demo Script

## Setup Before Recording
1. Start backend (`uvicorn app.main:app --port 8000`) and frontend (`npm run dev`).
2. Ensure database is freshly seeded (`python seed.py`).

## Walkthrough

### 0:00 – 0:30 · Authentication & Executive Overview
- Open `http://localhost:5173/login`. Show inline validation and attempt a wrong password to demonstrate the generic error + `Reference: <request_id>` trace ID.
- Sign in as `admin` (password from `backend/.env`).
- Walk through **Risk Overview**: point out INR integer-paise formatting (`₹` with `en-IN` grouping), pending queue KPI, flag rate %, SLA-breached cases, 14-day trend chart, status donut, and top triggered rules.

### 0:30 – 1:15 · Live Traffic & Review Queue Triage
- Navigate to **Users & Admin Tools** and click **Simulate 10 Live Transactions** to inject a realistic burst of normal UPI purchases plus high-risk off-hours crypto anomalies.
- Go to **Review Queue**:
  - Open a **LOW** risk transaction → inspect Summary & Risk Breakdown → click **Approve**.
  - Filter by `CRITICAL` tier → open a flagged crypto anomaly → walk through **Risk Breakdown** (exact points + plain-English explanations), **Customer** tab (baseline average spend + red behavior-shift chips for New Device, Location Jump, Off-Hours), add a reason tag (`new_device`), and click **Flag Fraud** with a 10+ char compliance justification.
  - Click **Export CSV** to download a formula-injection-safe report of the filtered queue.

### 1:15 – 2:00 · Auto-Grouped Cases & SLA Countdown
- Open **Cases**: show how the suspicious transaction automatically created or attached to a 24-hour customer case with a live SLA countdown timer.
- Click **Assign to me** and mark **In Review**.

### 2:00 – 2:40 · Rule Tuning & In-Memory Dry-Run Simulator
- Open **Rules & Simulator**.
- Lower `AMOUNT_MULTIPLE` threshold from `5.0x` to `2.5x`.
- Click **Dry-Run Preview**: highlight the amber *"Preview only — nothing has been saved"* banner, the Before vs Proposed tier bar chart, and the Newly Flagged table.
- Click **Apply**, enter a change note, confirm, and open **History** to verify version incremented (`v2`) with editor attribution.

### 2:40 – 3:00 · Full Audit Trail & Redacted API Logs
- Open **Audit Log**: expand `DECISION_MADE` and `RULE_UPDATED` rows to show structured **Before / After** diffs, then click the linked **Request ID**.
- In **API Logs**, expand the `POST /auth/login` row to prove passwords and JWT tokens are stored strictly as `[REDACTED]`.
