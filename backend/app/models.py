"""SQLAlchemy 2.x ORM models for SentinelPay Risk Console."""

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

VALID_ROLES = ("ADMIN", "ANALYST", "VIEWER")
VALID_WATCHLIST_STATUSES = ("NONE", "WATCHLIST", "ALLOWLIST")
VALID_CHANNELS = ("CARD", "UPI", "NETBANKING", "ATM")
VALID_RISK_TIERS = ("LOW", "MEDIUM", "HIGH", "CRITICAL")
VALID_TXN_STATUSES = ("PENDING", "APPROVED", "ON_HOLD", "FLAGGED")
VALID_CASE_STATUSES = ("OPEN", "IN_REVIEW", "CLOSED")
VALID_ENTITY_TYPES = ("TRANSACTION", "CASE")
VALID_TAGS = (
    "velocity_spike",
    "unusual_hour",
    "amount_outlier",
    "watchlist_match",
    "new_device",
    "location_jump",
    "category_mismatch",
    "other",
)


def utc_now_iso() -> str:
    """Return current UTC timestamp formatted as ISO-8601 string."""
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    full_name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str] = mapped_column(String(160), unique=True, index=True, nullable=False)
    role: Mapped[str] = mapped_column(String(16), index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    failed_attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    locked_until: Mapped[str | None] = mapped_column(String(32), nullable=True)
    last_login_at: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, nullable=False)

    sessions: Mapped[list["UserSession"]] = relationship(back_populates="user")


class UserSession(Base):
    __tablename__ = "sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    jti: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    issued_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, nullable=False)
    expires_at: Mapped[str] = mapped_column(String(32), nullable=False)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    revoked_at: Mapped[str | None] = mapped_column(String(32), nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, nullable=False)

    user: Mapped["User"] = relationship(back_populates="sessions")


class LoginAttempt(Base):
    __tablename__ = "login_attempts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    ip: Mapped[str] = mapped_column(String(64), nullable=False)
    success: Mapped[bool] = mapped_column(Boolean, nullable=False)
    reason: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, index=True, nullable=False)


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    expires_at: Mapped[str] = mapped_column(String(32), nullable=False)
    used: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    used_at: Mapped[str | None] = mapped_column(String(32), nullable=True)
    requested_ip: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, index=True, nullable=False)

    user: Mapped["User"] = relationship()


class Customer(Base):
    __tablename__ = "customers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    customer_code: Mapped[str] = mapped_column(String(32), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), index=True, nullable=False)
    home_city: Mapped[str] = mapped_column(String(64), nullable=False)
    home_country: Mapped[str] = mapped_column(String(64), default="India", nullable=False)
    avg_txn_paise: Mapped[int] = mapped_column(Integer, nullable=False)
    typical_start_hour: Mapped[int] = mapped_column(Integer, default=8, nullable=False)
    typical_end_hour: Mapped[int] = mapped_column(Integer, default=22, nullable=False)
    known_devices: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    known_cities: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    total_prior_flags: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    watchlist_status: Mapped[str] = mapped_column(String(16), default="NONE", index=True, nullable=False)
    created_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, nullable=False)

    transactions: Mapped[list["Transaction"]] = relationship(back_populates="customer")
    cases: Mapped[list["Case"]] = relationship(back_populates="customer")


class Case(Base):
    __tablename__ = "cases"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    case_ref: Mapped[str] = mapped_column(String(32), unique=True, index=True, nullable=False)
    customer_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("customers.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), index=True, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="OPEN", index=True, nullable=False)
    assigned_to: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), index=True, nullable=True
    )
    sla_due_at: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    opened_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, nullable=False)
    closed_at: Mapped[str | None] = mapped_column(String(32), nullable=True)
    total_amount_paise: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    txn_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, nullable=False)

    customer: Mapped["Customer"] = relationship(back_populates="cases")
    assignee: Mapped["User | None"] = relationship(foreign_keys=[assigned_to])
    transactions: Mapped[list["Transaction"]] = relationship(back_populates="case")


class Transaction(Base):
    __tablename__ = "transactions"
    __table_args__ = (
        Index(
            "ix_transactions_status_tier_time_customer",
            "status",
            "risk_tier",
            "txn_time",
            "customer_id",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    txn_ref: Mapped[str] = mapped_column(String(40), unique=True, index=True, nullable=False)
    customer_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("customers.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    amount_paise: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), default="INR", nullable=False)
    merchant_name: Mapped[str] = mapped_column(String(120), index=True, nullable=False)
    merchant_category: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    channel: Mapped[str] = mapped_column(String(24), index=True, nullable=False)
    device_id: Mapped[str] = mapped_column(String(64), nullable=False)
    ip_address: Mapped[str] = mapped_column(String(64), nullable=False)
    city: Mapped[str] = mapped_column(String(64), nullable=False)
    country: Mapped[str] = mapped_column(String(64), default="India", nullable=False)
    txn_time: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    risk_score: Mapped[int] = mapped_column(Integer, default=0, index=True, nullable=False)
    risk_tier: Mapped[str] = mapped_column(String(16), default="LOW", index=True, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="PENDING", index=True, nullable=False)
    case_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("cases.id", ondelete="SET NULL"), index=True, nullable=True
    )
    score_breakdown: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    created_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, nullable=False)
    scored_at: Mapped[str | None] = mapped_column(String(32), nullable=True)

    customer: Mapped["Customer"] = relationship(back_populates="transactions")
    case: Mapped["Case | None"] = relationship(back_populates="transactions")
    review_actions: Mapped[list["ReviewAction"]] = relationship(
        back_populates="transaction", order_by="ReviewAction.created_at.desc()"
    )


class Rule(Base):
    __tablename__ = "rules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    rule_key: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    threshold_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    point_weight: Mapped[int] = mapped_column(Integer, nullable=False)
    params: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    updated_by: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), index=True, nullable=True
    )
    updated_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, nullable=False)
    created_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, nullable=False)

    editor: Mapped["User | None"] = relationship(foreign_keys=[updated_by])
    versions: Mapped[list["RuleVersion"]] = relationship(
        back_populates="rule", order_by="RuleVersion.version.desc()"
    )


class RuleVersion(Base):
    __tablename__ = "rule_versions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    rule_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("rules.id", ondelete="CASCADE"), index=True, nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    threshold_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    point_weight: Mapped[int] = mapped_column(Integer, nullable=False)
    params: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False)
    changed_by: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), index=True, nullable=True
    )
    change_note: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, nullable=False)

    rule: Mapped["Rule"] = relationship(back_populates="versions")
    editor: Mapped["User | None"] = relationship(foreign_keys=[changed_by])


class ReviewAction(Base):
    __tablename__ = "review_actions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    transaction_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("transactions.id", ondelete="CASCADE"), index=True, nullable=False
    )
    previous_status: Mapped[str] = mapped_column(String(16), nullable=False)
    new_status: Mapped[str] = mapped_column(String(16), nullable=False)
    analyst_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, index=True, nullable=False)

    transaction: Mapped["Transaction"] = relationship(back_populates="review_actions")
    analyst: Mapped["User"] = relationship(foreign_keys=[analyst_id])


class Note(Base):
    __tablename__ = "notes"
    __table_args__ = (Index("ix_notes_entity", "entity_type", "entity_id"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    entity_type: Mapped[str] = mapped_column(String(16), nullable=False)
    entity_id: Mapped[int] = mapped_column(Integer, nullable=False)
    author_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    body: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, index=True, nullable=False)

    author: Mapped["User"] = relationship(foreign_keys=[author_id])


class Tag(Base):
    __tablename__ = "tags"
    __table_args__ = (
        UniqueConstraint("entity_type", "entity_id", "tag", name="uq_tags_entity_tag"),
        Index("ix_tags_entity", "entity_type", "entity_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    entity_type: Mapped[str] = mapped_column(String(16), nullable=False)
    entity_id: Mapped[int] = mapped_column(Integer, nullable=False)
    tag: Mapped[str] = mapped_column(String(32), nullable=False)
    added_by: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    created_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, nullable=False)

    author: Mapped["User"] = relationship(foreign_keys=[added_by])


class AuditLog(Base):
    __tablename__ = "audit_logs"
    __table_args__ = (Index("ix_audit_logs_created_event", "created_at", "event_type"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    actor_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), index=True, nullable=True
    )
    event_type: Mapped[str] = mapped_column(String(40), index=True, nullable=False)
    entity_type: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    entity_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    details: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    request_id: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    created_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, index=True, nullable=False)

    actor: Mapped["User | None"] = relationship(foreign_keys=[actor_id])


class ApiLog(Base):
    __tablename__ = "api_logs"
    __table_args__ = (Index("ix_api_logs_created_path_status", "created_at", "path", "status_code"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    request_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    timestamp: Mapped[str] = mapped_column(String(32), default=utc_now_iso, nullable=False)
    method: Mapped[str] = mapped_column(String(12), nullable=False)
    path: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    query_string: Mapped[str] = mapped_column(String(512), default="", nullable=False)
    user_id: Mapped[int | None] = mapped_column(Integer, index=True, nullable=True)
    user_role: Mapped[str | None] = mapped_column(String(16), nullable=True)
    client_ip: Mapped[str] = mapped_column(String(64), nullable=False)
    request_body: Mapped[str | None] = mapped_column(Text, nullable=True)
    status_code: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    response_body: Mapped[str | None] = mapped_column(Text, nullable=True)
    duration_ms: Mapped[float] = mapped_column(Float, nullable=False)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[str] = mapped_column(String(32), default=utc_now_iso, index=True, nullable=False)
