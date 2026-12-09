"""FastAPI application factory, CORS, middleware, health check, and global error handlers."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.config import get_settings
from app.database import SessionLocal, init_db
from app.middleware import RequestAuditAndSecurityMiddleware
from app.routers import admin, audit, auth, cases, metrics, rules, transactions, users


def _error_response(status_code: int, code: str, message: str, request: Request) -> JSONResponse:
    request_id = getattr(request.state, "request_id", "unknown")
    return JSONResponse(
        status_code=status_code,
        content={
            "error": {
                "code": code,
                "message": message,
                "request_id": request_id,
            }
        },
    )


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    settings.validate_runtime_security()
    init_db()
    yield


def create_app() -> FastAPI:
    """Create and configure the SentinelPay Risk Console FastAPI application."""
    settings = get_settings()
    app = FastAPI(
        title="SentinelPay Risk Console API",
        version=settings.APP_VERSION,
        description="Deterministic rule-based fraud & anomaly flagging platform.",
        lifespan=lifespan,
    )
    app.state.session_factory = SessionLocal

    # Request/response audit logging & security headers (inner) + CORS (outer so CORS headers attach even on errors)
    app.add_middleware(RequestAuditAndSecurityMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.FRONTEND_ORIGIN],
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
        expose_headers=["X-Request-ID", "Content-Disposition"],
    )

    @app.exception_handler(HTTPException)
    async def http_exception_handler(request: Request, exc: HTTPException) -> JSONResponse:
        code_map = {
            400: "BAD_REQUEST",
            401: "UNAUTHORIZED",
            403: "FORBIDDEN",
            404: "NOT_FOUND",
            409: "CONFLICT",
            413: "PAYLOAD_TOO_LARGE",
            422: "VALIDATION_ERROR",
            423: "ACCOUNT_LOCKED",
            429: "TOO_MANY_REQUESTS",
        }
        code = code_map.get(exc.status_code, f"HTTP_{exc.status_code}")
        message = exc.detail if isinstance(exc.detail, str) else "Request failed."
        return _error_response(exc.status_code, code, message, request)

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
        parts = []
        for err in exc.errors()[:5]:
            loc = ".".join(str(x) for x in err.get("loc", []) if x != "body")
            msg = err.get("msg", "Invalid value")
            parts.append(f"{loc}: {msg}" if loc else msg)
        message = "; ".join(parts) if parts else "Request validation failed."
        return _error_response(status.HTTP_422_UNPROCESSABLE_ENTITY, "VALIDATION_ERROR", message, request)

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, _exc: Exception) -> JSONResponse:
        return _error_response(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "INTERNAL_SERVER_ERROR",
            "An unexpected error occurred.",
            request,
        )

    @app.get("/health", tags=["health"])
    def health(request: Request) -> dict[str, object]:
        db_ok = False
        session_factory = getattr(request.app.state, "session_factory", SessionLocal)
        db = session_factory()
        try:
            db.execute(text("SELECT 1"))
            db_ok = True
        finally:
            db.close()
        return {
            "status": "ok" if db_ok else "degraded",
            "db": "ok" if db_ok else "error",
            "version": settings.APP_VERSION,
        }

    app.include_router(auth.router)
    app.include_router(users.router)
    app.include_router(transactions.router)
    app.include_router(cases.router)
    app.include_router(rules.router)
    app.include_router(audit.router)
    app.include_router(metrics.router)
    app.include_router(admin.router)

    return app


app = create_app()
