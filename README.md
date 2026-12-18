# SentinelPay Risk Console

SentinelPay Risk Console is a full-stack fraud and anomaly review dashboard built with React (TypeScript), FastAPI, and SQLite.

When a payment comes in, the backend scores it against 10 deterministic rules using the customer's baseline behavior (average spend, usual hours, known devices, and cities). Higher-risk transactions are grouped into SLA-tracked cases so analysts can inspect why an alert fired and approve, hold, or flag it with a full audit trail.

## What It Does

- **Rule-based transaction scoring**: Evaluates incoming transactions (single form, CSV batch upload up to 1,000 rows, or seeded data) and produces a `0–100` score, risk tier (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`), and a plain-English breakdown of every triggered rule.
- **Review queue & case triage**: Analysts can filter/sort the queue, inspect customer behavior shifts (new device, location jump, off-hours, category mismatch), attach notes and reason tags, bulk-approve pending items, or hold/flag transactions with a mandatory justification note. Medium-and-above alerts automatically group into 24-hour customer cases with live SLA countdown timers (`CRITICAL` 1h, `HIGH` 4h, `MEDIUM` 24h, `LOW` 72h).
- **In-memory rule simulator**: Before changing live rules, admins and analysts can adjust thresholds or weights and run a dry-run preview across all stored transactions to see how many extra or fewer transactions would be flagged. Nothing is saved until an admin applies the change with a version note.
- **Role-based authentication & account recovery**: Supports `ADMIN`, `ANALYST`, and `VIEWER` roles enforced on the API, self-registration (`ANALYST`/`VIEWER`), login lockout after 5 failed attempts, session revocation on logout, and one-time hashed password reset tokens.
- **Audit & request logging**: Business actions (decisions, rule edits, logins, exports) are written to `audit_logs` with before/after details and linked via `X-Request-ID` to `api_logs`, where passwords and tokens are redacted automatically.
- **Exact money handling**: All monetary amounts are stored as integer paise in SQLite and formatted in INR (`en-IN`, e.g. `₹1,25,000.00`) in the browser.

## Tech Stack

- **Backend**: Python 3.11+, FastAPI, Uvicorn, SQLAlchemy 2.x, Pydantic v2, PyJWT, `bcrypt`, SQLite (WAL mode, foreign keys enabled)
- **Frontend**: React 18, Vite, TypeScript (strict), Tailwind CSS, React Router, TanStack Query, Axios, Recharts, lucide-react
- **Testing & Linting**: pytest, httpx, ruff, Vitest, React Testing Library, MSW, ESLint

## Architecture

```mermaid
flowchart LR
  UI["React + Vite + TypeScript"]
  MW["ASGI Middleware<br/>(X-Request-ID, Redaction, api_logs)"]
  API["FastAPI Routers & RBAC"]
  ENG["Rule Engine & Case Grouper"]
  DB[("SQLite (backend/data/app.db)")]

  UI -- "Bearer JWT + JSON / CSV" --> MW
  MW --> API
  API --> ENG
  API --> DB
  MW --> DB
```

More details are in [docs/architecture.md](docs/architecture.md) (ERD and auth flow), [docs/api.md](docs/api.md) (endpoint reference), and [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) (walkthrough steps).

## Project Structure

```text
.
├── backend/
│   ├── app/
│   │   ├── main.py          # App factory, CORS, health check, error handlers
│   │   ├── config.py        # Environment settings via pydantic-settings
│   │   ├── database.py      # SQLite engine, WAL + foreign key PRAGMAs
│   │   ├── models.py        # 14 SQLAlchemy ORM tables and indexes
│   │   ├── schemas.py       # Pydantic v2 request/response models
│   │   ├── security.py      # bcrypt (cost 12), password policy, HS256 JWT
│   │   ├── deps.py          # Session verification and role guards
│   │   ├── middleware.py    # Request ID, security headers, secret redaction, api_logs
│   │   ├── services/        # rule_engine, cases, audit, seeding, export
│   │   └── routers/         # auth, users, transactions, cases, rules, audit, metrics, admin
│   ├── tests/               # Unit and integration tests (pytest)
│   ├── scripts/             # Live API smoke test
│   ├── seed.py              # Idempotent database seeder
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── api/             # Axios client + typed endpoint helpers
│   │   ├── components/      # Shared UI kit, layout shell, drawers, ingest modal
│   │   ├── context/         # AuthContext and ToastContext
│   │   ├── pages/           # Overview, Queue, Cases, Rules, Audit, Users, API Logs, Auth
│   │   └── test/            # Vitest + React Testing Library + MSW tests
│   └── package.json
└── docs/                    # Architecture diagrams, API table, demo walkthrough
```

## Getting Started

### Prerequisites

- Python 3.11 or 3.12
- Node.js 20+ (LTS)

### 1. Backend setup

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

Copy the example env file and set passwords that meet the policy (10+ characters, uppercase, lowercase, number, and symbol):

```bash
# Windows PowerShell:
Copy-Item .env.example .env
# macOS / Linux:
# cp .env.example .env
```

Seed the local SQLite database and start the API server:

```bash
python seed.py
uvicorn app.main:app --reload --port 8000
```

Swagger UI is available at `http://localhost:8000/docs`.

### 2. Frontend setup

In a second terminal:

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

## Demo Accounts

The seeder creates four accounts using the passwords configured in `backend/.env` (`SEED_ADMIN_PASSWORD`, `SEED_ANALYST_PASSWORD`, `SEED_VIEWER_PASSWORD`). You can also register a new `ANALYST` or `VIEWER` account from `/signup`.

| Username | Role | Access |
| --- | --- | --- |
| `admin` | `ADMIN` | Full access (rules editing, user management, API logs, seed/reset, decisions) |
| `analyst.priya` | `ANALYST` | Queue triage, transaction/CSV ingest, decisions, notes/tags, cases, rule dry-run, exports, audit log |
| `analyst.rahul` | `ANALYST` | Same as `analyst.priya` |
| `viewer.anita` | `VIEWER` | Read-only access to Overview, Review Queue, Cases, and Rules |

## Scoring Rules

Each rule contributes points when triggered; the final score is clamped to `0–100` (`LOW` 0–29, `MEDIUM` 30–59, `HIGH` 60–79, `CRITICAL` 80–100).

| Rule Key | Default Condition | Points |
| --- | --- | ---: |
| `AMOUNT_MULTIPLE` | Amount >= `5.0x` customer's average spend | `+30` |
| `VELOCITY_BURST` | `4` or more transactions within `10` minutes | `+25` |
| `OFF_HOURS` | Transaction hour between `00:00` and `05:00` UTC | `+15` |
| `HIGH_RISK_CATEGORY` | `crypto`, `gambling`, `wire_transfer`, `gift_cards`, `forex` | `+20` |
| `NEW_DEVICE` | Device ID not in customer's known devices | `+15` |
| `LOCATION_JUMP` | City not in known cities, or foreign country | `+20` |
| `FIRST_HIGH_VALUE_RISKY` | First purchase in a risky category >= `₹50,000.00` | `+25` |
| `MERCHANT_CATEGORY_MISMATCH` | First time using category and amount > customer average | `+10` |
| `WATCHLIST_MATCH` | Customer is on the internal watchlist | `+40` |
| `ALLOWLIST_DISCOUNT` | Customer is on the verified allowlist | `-30` |

## Running Tests and Checks

**Backend**
```bash
cd backend
ruff check .
pytest -q --cov=app
```

**Frontend**
```bash
cd frontend
npm run lint
npx tsc --noEmit
npm run test -- --run
npm run build
```

## Security & Design Notes

- Passwords are hashed directly with `bcrypt` (cost 12) and inputs longer than 72 UTF-8 bytes are rejected.
- In non-dev environments (`APP_ENV` other than `dev`/`test`), the server refuses to start if `SECRET_KEY` is still the default or shorter than 32 characters.
- Password reset tokens are stored as SHA-256 hashes, expire after 15 minutes, are single-use, and revoke all existing sessions once used. In local dev mode, the token is previewed in the UI since no external email service is configured.
- Multi-table updates such as analyst decisions run inside a single SQLite transaction and roll back completely if an error occurs.
- CSV exports prefix cells starting with `=`, `+`, `-`, or `@` with a single quote to guard against spreadsheet formula injection.

## Limitations

- Uses SQLite locally for zero-config setup; for multi-instance deployment, `DATABASE_URL` would need to point to PostgreSQL with migrations.
- Runs as a standalone sandbox without live card/UPI payment rail integrations, so flagging a transaction updates internal risk records rather than declining a live payment.
- Password reset uses a local dev preview instead of an external SMTP provider.
