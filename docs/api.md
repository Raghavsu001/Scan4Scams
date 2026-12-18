# SentinelPay Risk Console — API Reference

Base URL (local): `http://localhost:8000`
Interactive Swagger UI: `http://localhost:8000/docs`

All error responses follow the envelope:
```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable explanation",
    "request_id": "uuid-v4"
  }
}
```

## Endpoints

| Method | Path | Allowed Roles | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | Service health, DB check, app version |
| `POST` | `/auth/login` | Public | Authenticate with lockout protection; returns HS256 JWT |
| `POST` | `/auth/signup` | Public | Self-register a new `VIEWER` or `ANALYST` account (bcrypt cost 12) and open session |
| `POST` | `/auth/forgot-password` | Public | Generate single-use SHA-256 hashed reset token (15-min TTL) in `password_reset_tokens` |
| `POST` | `/auth/reset-password` | Public | Verify reset token, update bcrypt hash, clear lockout, revoke active sessions |
| `POST` | `/auth/logout` | Any authenticated | Revoke current session `jti` |
| `GET` | `/auth/me` | Any authenticated | Return current user profile (never includes password hash) |
| `POST` | `/auth/change-password` | Any authenticated | Self-service password rotation enforcing complexity policy |
| `GET` | `/metrics` | ADMIN, ANALYST, VIEWER | KPI totals, deltas, tier/status counts, 14-day trend, top rules, SLA breaches |
| `GET` | `/customers` | ADMIN, ANALYST, VIEWER | List customer baseline profiles |
| `GET` | `/transactions` | ADMIN, ANALYST, VIEWER | Filtered, sorted, paginated transaction queue |
| `POST` | `/transactions` | ADMIN, ANALYST | Create, score via rule engine, and auto-group into case |
| `POST` | `/transactions/batch` | ADMIN, ANALYST | Batch ingest (JSON array or multipart CSV, up to 1000 rows, per-row results) |
| `GET` | `/transactions/{id}` | ADMIN, ANALYST, VIEWER | Full transaction detail with breakdown, customer snapshot, behavior shifts, history |
| `POST` | `/transactions/{id}/decision` | ADMIN, ANALYST | Atomic `APPROVED` / `ON_HOLD` / `FLAGGED` decision (note >= 10 chars for Hold/Flag) |
| `POST` | `/transactions/{id}/notes` | ADMIN, ANALYST | Attach investigation note to transaction |
| `POST` | `/transactions/{id}/tags` | ADMIN, ANALYST | Apply standardized fraud reason tag |
| `DELETE` | `/transactions/{id}/tags/{tag}` | ADMIN, ANALYST | Remove fraud reason tag |
| `GET` | `/cases` | ADMIN, ANALYST, VIEWER | Paginated risk cases with live SLA fields |
| `GET` | `/cases/{id}` | ADMIN, ANALYST, VIEWER | Case detail with linked transactions, customer snapshot, notes |
| `PATCH` | `/cases/{id}` | ADMIN, ANALYST | Assign case, transition status, close with mandatory resolution note |
| `POST` | `/cases/{id}/notes` | ADMIN, ANALYST | Add note to case |
| `GET` | `/rules` | ADMIN, ANALYST, VIEWER | List all scoring rules with version history |
| `PUT` | `/rules/{id}` | ADMIN | Update rule config, bump version, insert `rule_versions`, audit before/after |
| `POST` | `/rules/simulate` | ADMIN, ANALYST | In-memory dry-run scoring across all transactions (read-only) |
| `GET` | `/audit-logs` | ADMIN, ANALYST | Filterable paginated business audit log |
| `GET` | `/export/transactions.csv` | ADMIN, ANALYST | Streaming CSV export honoring queue filters (formula-injection safe) |
| `GET` | `/export/audit-logs.csv` | ADMIN, ANALYST | Streaming CSV export honoring audit filters (formula-injection safe) |
| `GET` | `/users` | ADMIN | List operator accounts |
| `POST` | `/users` | ADMIN | Create operator account enforcing password policy |
| `PATCH` | `/users/{id}` | ADMIN | Edit role, activate/deactivate, reset password (last-admin protected) |
| `GET` | `/admin/api-logs` | ADMIN | Paginated redacted HTTP request/response logs |
| `GET` | `/admin/api-logs/{request_id}` | ADMIN | Lookup single HTTP log by `X-Request-ID` |
| `POST` | `/admin/seed` | ADMIN | Idempotent seed of demo data |
| `POST` | `/admin/reset` | ADMIN | Reset business tables (`{"confirm": "RESET"}`) preserving users & sessions |
