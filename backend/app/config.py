"""Application configuration loaded via pydantic-settings."""

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
DEFAULT_SECRET_KEY = "change-me-in-production-use-64-char-random-hex-string"


class Settings(BaseSettings):
    """Runtime configuration backed by backend/.env and environment variables."""

    model_config = SettingsConfigDict(
        env_file=str(BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    APP_ENV: str = "dev"
    APP_VERSION: str = "1.0.0"
    SECRET_KEY: str = DEFAULT_SECRET_KEY
    JWT_EXPIRE_MINUTES: int = 60
    DATABASE_URL: str = "sqlite:///./data/app.db"
    FRONTEND_ORIGIN: str = "http://localhost:5173"
    SEED_ADMIN_PASSWORD: str = ""
    SEED_ANALYST_PASSWORD: str = ""
    SEED_VIEWER_PASSWORD: str = ""
    MAX_REQUEST_BODY_BYTES: int = 2 * 1024 * 1024

    def resolved_database_url(self) -> str:
        """Resolve relative SQLite file paths against the backend directory."""
        if self.DATABASE_URL.startswith("sqlite:///./"):
            rel = self.DATABASE_URL.removeprefix("sqlite:///./")
            abs_path = (BACKEND_DIR / rel).resolve()
            return f"sqlite:///{abs_path.as_posix()}"
        return self.DATABASE_URL

    def validate_runtime_security(self) -> None:
        """Refuse to start in non-dev environments with a default or weak secret."""
        env = self.APP_ENV.strip().lower()
        if env not in {"dev", "development", "test"} and (
            not self.SECRET_KEY
            or self.SECRET_KEY == DEFAULT_SECRET_KEY
            or self.SECRET_KEY.startswith("change-me")
            or len(self.SECRET_KEY) < 32
        ):
            raise RuntimeError(
                "Refusing to start in non-dev mode with default or weak SECRET_KEY. "
                "Set a strong 32+ character SECRET_KEY in backend/.env."
            )


@lru_cache
def get_settings() -> Settings:
    """Return cached Settings instance."""
    return Settings()
