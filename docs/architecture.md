# SentinelPay Risk Console — Architecture

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
  users ||--o{ sessions : "has"
  users ||--o{ password_reset_tokens : "resets"
  users ||--o{ review_actions : "performs"
  users ||--o{ notes : "authors"
  users ||--o{ tags : "applies"
  users ||--o{ audit_logs : "triggers"
  users ||--o{ cases : "assigned_to"
  users ||--o{ rules : "updates"
  users ||--o{ rule_versions : "changes"
  customers ||--o{ transactions : "initiates"
  customers ||--o{ cases : "grouped_into"
  cases ||--o{ transactions : "contains"
  transactions ||--o{ review_actions : "history"
  rules ||--o{ rule_versions : "versions"

  users {
    int id PK
    string username UK
    string role
    string password_hash
    bool is_active
    int failed_attempts
    string locked_until
  }
  sessions {
    int id PK
    string jti UK
    int user_id FK
    string expires_at
    bool revoked
  }
  customers {
    int id PK
    string customer_code UK
    int avg_txn_paise
    json known_devices
    json known_cities
    int total_prior_flags
    string watchlist_status
  }
  transactions {
    int id PK
    string txn_ref UK
    int customer_id FK
    int amount_paise
    int risk_score
    string risk_tier
    string status
    int case_id FK
    json score_breakdown
  }
  cases {
    int id PK
    string case_ref UK
    int customer_id FK
    string severity
    string status
    int assigned_to FK
    string sla_due_at
    int total_amount_paise
    int txn_count
  }
  rules {
    int id PK
    string rule_key UK
    float threshold_value
    int point_weight
    json params
    bool enabled
    int version
  }
  audit_logs {
    int id PK
    int actor_id FK
    string event_type
    string entity_type
    string entity_id
    json details
    string request_id
  }
  api_logs {
    int id PK
    string request_id
    string method
    string path
    int status_code
    float duration_ms
  }
```

## 2. Authentication & Session Lifecycle

```mermaid
sequenceDiagram
  participant Client as React App
  participant MW as ASGI Audit Middleware
  participant Auth as /auth Router
  participant DB as SQLite

  Client->>MW: POST /auth/login {username, password}
  MW->>Auth: Forward request (assign X-Request-ID)
  Auth->>DB: Load user, check lockout, verify bcrypt(cost 12)
  alt Invalid credentials
    Auth->>DB: Increment failed_attempts (lock 15m at 5), write login_attempts & audit_logs
    Auth-->>MW: 401 Generic "Invalid username or password." (or 423 Locked)
  else Valid credentials
    Auth->>DB: Reset failures, insert sessions(jti), login_attempts, audit_logs
    Auth-->>MW: 200 {access_token, expires_at, user}
  end
  MW->>DB: Persist api_logs row (password & access_token replaced with [REDACTED])
  MW-->>Client: Response + X-Request-ID + Security Headers
```

## 3. Request, Scoring & Atomic Decision Flow

1. Every HTTP request passes through `RequestAuditAndSecurityMiddleware` (pure ASGI), which assigns a UUID `X-Request-ID`, enforces the 2 MB payload limit, adds security headers, and records a redacted `api_logs` row (storing `[binary/stream omitted]` for streaming CSV downloads).
2. Protected endpoints validate the Bearer HS256 JWT signature, expiry, non-revoked `sessions.jti`, and `users.is_active`, then enforce `require_roles(...)`.
3. `POST /transactions` and `POST /transactions/batch` evaluate transactions through the pure-function `services/rule_engine.py`, persist `risk_score`, `risk_tier`, and `score_breakdown`, and auto-group `MEDIUM+` transactions into a customer's 24-hour open case via `services/cases.py`.
4. `POST /transactions/{id}/decision` runs status update, `review_actions` insert, `customer.total_prior_flags` increment (for `FLAGGED`), linked case update, and `audit_logs` insert in **one atomic database transaction**, rolling back completely on error.
