# SentinelPay Risk Console

**SentinelPay Risk Console** is a full-stack, rule-based fraud & anomaly flagging platform built with **React (Vite + TypeScript + Tailwind CSS)**, **Python (FastAPI + SQLAlchemy 2.x)**, and **SQLite**. Risk analysts inspect deterministically scored transactions, review explainable per-rule breakdowns and customer behavior shifts, triage SLA-tracked cases, run in-memory policy simulations before deployment, and audit every decision and HTTP call.

---

## Features

- **Deterministic Explainable Rule Engine**: 10 configurable rules (amount multiple, velocity burst, off-hours, high-risk merchant category, unrecognized device, location jump, first high-value risky purchase, category mismatch, watchlist match, allowlist discount) producing clamped `0–100` scores, tiers (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`), and plain-English explanations.
- **Integer-Paise Money Handling**: All monetary values are stored as exact integer paise in SQLite and formatted in INR (`en-IN`, e.g., `₹1,25,000.00`) strictly on the frontend.
- **Auto-Grouped SLA Cases**: Transactions scoring `MEDIUM` or above automatically group into an open customer case within a 24-hour window, with 10× exposure severity bumping and live SLA countdown timers (`CRITICAL` 1h, `HIGH` 4h, `MEDIUM` 24h, `LOW` 72h).
- **Atomic Analyst Decisions**: Approving, holding, or flagging a transaction updates status, inserts `review_actions`, increments customer prior flags, updates linked cases, and writes `audit_logs` inside a single SQLite transaction.
- **Dry-Run Policy Simulator**: Test proposed rule weights and thresholds against all stored transactions in memory with before/after tier charts and top changed transactions—without mutating the database.
- **Enterprise Auth, RBAC & Complete Traceability**:
  - `bcrypt` (cost 12, 72-byte guard) + strict password complexity policy
  - HS256 JWT with database-backed revocable `sessions` table
  - Brute-force lockout (5 consecutive failures → 15-minute lockout)
  - Role guards enforced on the backend (`ADMIN`, `ANALYST`, `VIEWER`) and mirrored in the UI
  - Pure ASGI middleware logging every API request/response to `api_logs` with `X-Request-ID` correlation and recursive secret redaction
  - Formula-injection-safe streaming CSV exports for transactions and audit logs

---

## Architecture

```mermaid
flowchart LR
  UI["React + Vite + TS<br/>(TanStack Query, Axios, Recharts)"]
  MW["Pure ASGI Middleware<br/>(X-Request-ID, Redaction, Security Headers, api_logs)"]
  API["FastAPI Routers<br/>(RBAC Dependencies & Pydantic v2)"]
  ENG["Pure Rule Engine<br/>& Case Auto-Grouper"]
  DB[("SQLite (WAL + FK ON)<br/>backend/data/app.db")]

  UI -- "Bearer JWT + JSON / CSV" --> MW
  MW --> API
  API --> ENG
  API --> DB
  MW -- "Redacted HTTP Log" --> DB
```

See [docs/architecture.md](docs/architecture.md) for the full Entity-Relationship Diagram, authentication flow, and request/audit lifecycle, and [docs/api.md](docs/api.md) for the endpoint matrix.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| **Backend** | Python 3.11+, FastAPI, Uvicorn, SQLAlchemy 2.x, Pydantic v2, pydantic-settings, PyJWT, bcrypt, pytest, httpx, ruff |
| **Database** | SQLite (`backend/data/app.db`, WAL mode + `PRAGMA foreign_keys=ON`) |
| **Frontend** | React 18, Vite, TypeScript (strict), Tailwind CSS, React Router, TanStack Query, Axios, Recharts, lucide-react, Vitest, React Testing Library, MSW |

---

## Quick Start (Clean Clone)

### Prerequisites
- Python 3.11 or 3.12
- Node.js 20 LTS or 22 LTS (24+ also supported)

### 1. Backend Setup & Seed

```bash
cd backend
python -m venv .venv
# Windows:
.venv\Scripts\activate
# macOS / Linux:
# source .venv/bin/activate

python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

Create `backend/.env` from `backend/.env.example` and set strong passwords (10+ chars, uppercase, lowercase, digit, symbol):

```bash
# Windows PowerShell:
Copy-Item .env.example .env
# macOS / Linux:
# cp .env.example .env
```

Initialize and seed the SQLite database (idempotent):

```bash
python seed.py
```

Start the FastAPI backend:

```bash
uvicorn app.main:app --reload --port 8000
```

Interactive OpenAPI documentation is available at `http://localhost:8000/docs`.

### 2. Frontend Setup & Run

Open a second terminal from the repository root:

```bash
cd frontend
# Windows PowerShell:
Copy-Item .env.example .env
# macOS / Linux:
# cp .env.example .env

npm install
npm run dev
```

Open `http://localhost:5173`.

---

## Seeded Accounts

Passwords are loaded exclusively from `backend/.env` (`SEED_ADMIN_PASSWORD`, `SEED_ANALYST_PASSWORD`, `SEED_VIEWER_PASSWORD`) and stored as `$2b$12$` bcrypt hashes. Never commit `.env`.

| Username | Role | Capabilities |
| --- | --- | --- |
| `admin` | `ADMIN` | Full access: rules editing, user management, API logs, seed/reset, decisions |
| `analyst.priya` | `ANALYST` | Review queue, decisions, notes/tags, cases, dry-run simulate, CSV export, audit log |
| `analyst.rahul` | `ANALYST` | Same as `analyst.priya` |
| `viewer.anita` | `VIEWER` | Read-only dashboards, queue, cases, and rules |

---

## Running Tests, Lint & Build

### Backend
```bash
cd backend
ruff check .
pytest -q --cov=app
```

### Frontend
```bash
cd frontend
npm run lint
npx tsc --noEmit
npm run test -- --run
npm run build
```

---

## Scoring Rules Reference

| Rule Key | Default Threshold / Params | Default Weight | Description |
| --- | --- | ---: | --- |
| `AMOUNT_MULTIPLE` | `5.0x` customer average | `+30` | Triggers when `amount_paise >= threshold * avg_txn_paise` |
| `VELOCITY_BURST` | `4` txns in `10` min | `+25` | Rapid burst of customer transactions in rolling window |
| `OFF_HOURS` | `00:00–05:00` UTC | `+15` | Late-night / early-morning transaction activity |
| `HIGH_RISK_CATEGORY` | `crypto, gambling, wire_transfer, gift_cards, forex` | `+20` | Elevated-risk merchant category |
| `NEW_DEVICE` | Not in `known_devices` | `+15` | Unrecognized device fingerprint |
| `LOCATION_JUMP` | Unknown city or foreign country | `+20` | Transaction outside customer's known locations |
| `FIRST_HIGH_VALUE_RISKY` | `>= ₹50,000.00` (`5000000` paise) | `+25` | First-ever purchase in a risky category above threshold |
| `MERCHANT_CATEGORY_MISMATCH` | Unseen category & `> avg_txn_paise` | `+10` | First transaction in category exceeding average spend |
| `WATCHLIST_MATCH` | `watchlist_status == WATCHLIST` | `+40` | Customer flagged on internal watchlist |
| `ALLOWLIST_DISCOUNT` | `watchlist_status == ALLOWLIST` | `-30` | Verified allowlist risk score reduction |

Final score is clamped to `[0, 100]` and mapped to tiers: `LOW` (`0–29`), `MEDIUM` (`30–59`), `HIGH` (`60–79`), `CRITICAL` (`80–100`).

---

## Screenshots

Save demo captures into `docs/screenshots/` for showcase presentation:
- `docs/screenshots/01-overview.png` — Executive KPI overview & Recharts analytics
- `docs/screenshots/02-queue-drawer.png` — Review Queue with Risk Breakdown & Customer Behavior Shifts drawer
- `docs/screenshots/03-rule-simulator.png` — Rules & Dry-Run Policy Simulator impact comparison
- `docs/screenshots/04-audit-trail.png` — Audit Log with Before/After JSON diff & Request ID linkage

---

## Security Notes

- Passwords hashed with `bcrypt` cost 12; inputs exceeding 72 UTF-8 bytes are rejected explicitly.
- Application refuses to boot in non-dev environments (`APP_ENV != dev/test`) if `SECRET_KEY` is default or under 32 characters.
- Sensitive keys (`password`, `new_password`, `current_password`, `token`, `access_token`, `authorization`, `password_hash`) are recursively redacted before storing in `api_logs`.
- All SQL queries use SQLAlchemy ORM / parameterized bindings; CSV exports neutralize spreadsheet formula prefixes (`=`, `+`, `-`, `@`).
- Request bodies are capped at 2 MB; responses include `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `X-Request-ID`.

---

## Known Limitations & Roadmap

- **SQLite single-node persistence**: Ideal for local risk sandboxes and demos; production deployments can switch `DATABASE_URL` to PostgreSQL with Alembic migrations.
- **Deterministic rules only**: Future roadmap includes shadow ML anomaly scores alongside deterministic rules, webhook alert delivery, and bulk queue disposition actions.

See [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) for a guided 3-minute walkthrough.
