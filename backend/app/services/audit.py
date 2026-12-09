"""Centralized audit logging helper."""

from typing import Any

from sqlalchemy.orm import Session

from app.models import AuditLog, utc_now_iso


def write_audit(
    db: Session,
    actor_id: int | None,
    event_type: str,
    entity_type: str,
    entity_id: str | int | None,
    details: dict[str, Any] | None = None,
    request_id: str | None = None,
) -> AuditLog:
    """Insert an audit_logs row in the caller's database transaction."""
    row = AuditLog(
        actor_id=actor_id,
        event_type=event_type,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
        details=details or {},
        request_id=request_id,
        created_at=utc_now_iso(),
    )
    db.add(row)
    return row
