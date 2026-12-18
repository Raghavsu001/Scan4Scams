"""Pure ASGI middleware for X-Request-ID, API request/response logging, redaction, size limits, and security headers."""

import json
import re
import time
import uuid
from typing import Any

from fastapi import Request
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.config import get_settings
from app.database import SessionLocal
from app.models import ApiLog, utc_now_iso
from app.security import decode_access_token

MAX_LOG_BODY_BYTES = 10 * 1024
REDACTED = "[REDACTED]"
STREAM_OMITTED = "[binary/stream omitted]"

SENSITIVE_KEYS = {
    "password",
    "new_password",
    "current_password",
    "token",
    "access_token",
    "reset_token",
    "dev_reset_token",
    "authorization",
    "password_hash",
}

_SENSITIVE_TEXT_PATTERN = re.compile(
    r'("(?:password|new_password|current_password|token|access_token|reset_token|dev_reset_token|authorization|password_hash)"\s*:\s*)"[^"]*"',
    re.IGNORECASE,
)


def redact_value(obj: Any) -> Any:
    """Recursively redact sensitive keys from JSON structures."""
    if isinstance(obj, dict):
        result: dict[str, Any] = {}
        for k, v in obj.items():
            if str(k).lower() in SENSITIVE_KEYS:
                result[k] = REDACTED
            else:
                result[k] = redact_value(v)
        return result
    if isinstance(obj, list):
        return [redact_value(item) for item in obj]
    return obj


def _truncate(text: str) -> str:
    encoded = text.encode("utf-8")
    if len(encoded) <= MAX_LOG_BODY_BYTES:
        return text
    truncated = encoded[:MAX_LOG_BODY_BYTES].decode("utf-8", errors="ignore")
    return f"{truncated}...[truncated]"


def sanitize_body_for_log(raw_bytes: bytes, content_type: str) -> str | None:
    """Redact sensitive fields and truncate body to 10 KB for api_logs."""
    if not raw_bytes:
        return None
    ct = (content_type or "").lower()
    if any(
        marker in ct
        for marker in ("text/csv", "application/octet-stream", "image/", "application/pdf", "multipart/form-data")
    ):
        return STREAM_OMITTED

    try:
        text = raw_bytes.decode("utf-8")
    except UnicodeDecodeError:
        return STREAM_OMITTED

    if "application/json" in ct or text.lstrip().startswith(("{", "[")):
        try:
            parsed = json.loads(text)
            redacted = redact_value(parsed)
            serialized = json.dumps(redacted, ensure_ascii=False)
            return _truncate(serialized)
        except (json.JSONDecodeError, TypeError):
            pass

    sanitized = _SENSITIVE_TEXT_PATTERN.sub(rf'\1"{REDACTED}"', text)
    return _truncate(sanitized)


def get_client_ip(request: Request) -> str:
    """Extract client IP address from a FastAPI Request."""
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _header_value(headers: list[tuple[bytes, bytes]], name: bytes) -> str:
    target = name.lower()
    for k, v in headers:
        if k.lower() == target:
            return v.decode("latin-1")
    return ""


def _extract_error_message(raw_body: bytes) -> str | None:
    try:
        data = json.loads(raw_body.decode("utf-8"))
        if isinstance(data, dict):
            if isinstance(data.get("error"), dict) and data["error"].get("message"):
                return str(data["error"]["message"])
            if data.get("detail"):
                return str(data["detail"])
    except Exception:
        pass
    return None


class RequestAuditAndSecurityMiddleware:
    """Pure ASGI middleware that avoids BaseHTTPMiddleware body-stream deadlocks."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        settings = get_settings()
        request_id = str(uuid.uuid4())
        state = scope.setdefault("state", {})
        state["request_id"] = request_id
        state["user_id"] = None
        state["user_role"] = None

        start_ts = time.perf_counter()
        timestamp = utc_now_iso()
        raw_headers: list[tuple[bytes, bytes]] = list(scope.get("headers", []))
        req_content_type = _header_value(raw_headers, b"content-type")
        forwarded = _header_value(raw_headers, b"x-forwarded-for")
        client_tuple = scope.get("client")
        client_ip = forwarded.split(",")[0].strip() if forwarded else (client_tuple[0] if client_tuple else "unknown")

        # Best-effort decode user info from Bearer header
        auth_header = _header_value(raw_headers, b"authorization")
        if auth_header.lower().startswith("bearer "):
            raw_token = auth_header[7:].strip()
            try:
                payload = decode_access_token(raw_token)
                state["user_id"] = int(payload["sub"])
                state["user_role"] = str(payload.get("role"))
            except Exception:
                pass

        # Read full request body once and check size limit, then replay cleanly to downstream app
        body_chunks: list[bytes] = []
        total_req_bytes = 0
        too_large = False
        content_length_hdr = _header_value(raw_headers, b"content-length")
        if content_length_hdr.isdigit() and int(content_length_hdr) > settings.MAX_REQUEST_BODY_BYTES:
            too_large = True

        if not too_large:
            while True:
                message = await receive()
                if message["type"] == "http.request":
                    chunk = message.get("body", b"")
                    if chunk:
                        total_req_bytes += len(chunk)
                        if total_req_bytes > settings.MAX_REQUEST_BODY_BYTES:
                            too_large = True
                            break
                        body_chunks.append(chunk)
                    if not message.get("more_body", False):
                        break
                elif message["type"] == "http.disconnect":
                    break

        if too_large:
            payload_obj = {
                "error": {
                    "code": "PAYLOAD_TOO_LARGE",
                    "message": "Request payload exceeds the maximum allowed size.",
                    "request_id": request_id,
                }
            }
            resp_bytes = json.dumps(payload_obj).encode("utf-8")
            await send(
                {
                    "type": "http.response.start",
                    "status": 413,
                    "headers": [
                        (b"content-type", b"application/json"),
                        (b"content-length", str(len(resp_bytes)).encode("ascii")),
                        (b"x-request-id", request_id.encode("ascii")),
                        (b"x-content-type-options", b"nosniff"),
                        (b"x-frame-options", b"DENY"),
                        (b"referrer-policy", b"strict-origin-when-cross-origin"),
                        (b"permissions-policy", b"camera=(), microphone=(), geolocation=()"),
                        (b"x-xss-protection", b"0"),
                        (b"cache-control", b"no-store"),
                    ],
                }
            )
            await send({"type": "http.response.body", "body": resp_bytes, "more_body": False})
            duration_ms = round((time.perf_counter() - start_ts) * 1000.0, 2)
            self._persist_api_log(
                scope=scope,
                request_id=request_id,
                timestamp=timestamp,
                client_ip=client_ip,
                req_body="[payload too large]",
                status_code=413,
                resp_body=resp_bytes.decode("utf-8"),
                duration_ms=duration_ms,
                error_message="Request payload exceeds the maximum allowed size.",
            )
            return

        raw_req_body = b"".join(body_chunks)
        logged_req_body = sanitize_body_for_log(raw_req_body, req_content_type)
        body_sent = False

        async def replay_receive() -> Message:
            nonlocal body_sent
            if not body_sent:
                body_sent = True
                return {"type": "http.request", "body": raw_req_body, "more_body": False}
            return await receive()

        status_code = 500
        resp_content_type = ""
        is_streaming = False
        resp_chunks: list[bytes] = []
        resp_captured_len = 0
        error_message: str | None = None

        async def send_wrapper(message: Message) -> None:
            nonlocal status_code, resp_content_type, is_streaming, resp_captured_len
            if message["type"] == "http.response.start":
                status_code = int(message["status"])
                headers = MutableHeaders(scope=message)
                resp_content_type = headers.get("content-type", "")
                is_streaming = (
                    "text/csv" in resp_content_type.lower()
                    or "application/octet-stream" in resp_content_type.lower()
                    or headers.get("x-stream-response") == "1"
                )
                headers["X-Request-ID"] = request_id
                headers["X-Content-Type-Options"] = "nosniff"
                headers["X-Frame-Options"] = "DENY"
                headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
                headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
                headers["X-XSS-Protection"] = "0"
                if "cache-control" not in headers:
                    headers["Cache-Control"] = "no-store"
            elif message["type"] == "http.response.body" and not is_streaming:
                chunk = message.get("body", b"")
                if chunk and resp_captured_len < MAX_LOG_BODY_BYTES * 2:
                    resp_chunks.append(chunk)
                    resp_captured_len += len(chunk)
            await send(message)

        try:
            await self.app(scope, replay_receive, send_wrapper)
        except Exception as exc:
            error_message = f"{type(exc).__name__}: internal server error"
            err_payload = {
                "error": {
                    "code": "INTERNAL_SERVER_ERROR",
                    "message": "An unexpected error occurred.",
                    "request_id": request_id,
                }
            }
            err_bytes = json.dumps(err_payload).encode("utf-8")
            status_code = 500
            resp_chunks = [err_bytes]
            await send(
                {
                    "type": "http.response.start",
                    "status": 500,
                    "headers": [
                        (b"content-type", b"application/json"),
                        (b"content-length", str(len(err_bytes)).encode("ascii")),
                        (b"x-request-id", request_id.encode("ascii")),
                        (b"x-content-type-options", b"nosniff"),
                        (b"x-frame-options", b"DENY"),
                    ],
                }
            )
            await send({"type": "http.response.body", "body": err_bytes, "more_body": False})

        raw_resp_body = b"".join(resp_chunks)
        logged_resp_body = (
            STREAM_OMITTED if is_streaming else sanitize_body_for_log(raw_resp_body, resp_content_type)
        )
        if status_code >= 400 and not error_message:
            error_message = _extract_error_message(raw_resp_body)

        duration_ms = round((time.perf_counter() - start_ts) * 1000.0, 2)
        self._persist_api_log(
            scope=scope,
            request_id=request_id,
            timestamp=timestamp,
            client_ip=client_ip,
            req_body=logged_req_body,
            status_code=status_code,
            resp_body=logged_resp_body,
            duration_ms=duration_ms,
            error_message=error_message,
        )

    @staticmethod
    def _persist_api_log(
        scope: Scope,
        request_id: str,
        timestamp: str,
        client_ip: str,
        req_body: str | None,
        status_code: int,
        resp_body: str | None,
        duration_ms: float,
        error_message: str | None,
    ) -> None:
        app_obj = scope.get("app")
        session_factory = (
            getattr(app_obj.state, "session_factory", SessionLocal) if app_obj is not None else SessionLocal
        )
        state = scope.get("state") or {}
        query_bytes = scope.get("query_string", b"")
        query_str = query_bytes.decode("latin-1") if isinstance(query_bytes, bytes) else str(query_bytes)

        db = session_factory()
        try:
            row = ApiLog(
                request_id=request_id,
                timestamp=timestamp,
                method=str(scope.get("method", "GET")),
                path=str(scope.get("path", "")),
                query_string=query_str,
                user_id=state.get("user_id"),
                user_role=state.get("user_role"),
                client_ip=client_ip,
                request_body=req_body,
                status_code=status_code,
                response_body=resp_body,
                duration_ms=duration_ms,
                error_message=error_message,
                created_at=timestamp,
            )
            db.add(row)
            db.commit()
        except Exception:
            db.rollback()
        finally:
            db.close()
