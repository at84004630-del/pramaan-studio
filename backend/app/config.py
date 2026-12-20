"""Centralized configuration for the Pramaan backend."""

from __future__ import annotations

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Runtime settings loaded from environment or sensible defaults."""

    app_name: str = "Pramaan Verification API"
    app_version: str = "1.0.0"
    api_prefix: str = "/api/v1"

    data_dir: Path = BASE_DIR / "data"
    keys_dir: Path = BASE_DIR / "keys"
    db_path: Path = BASE_DIR / "data" / "pramaan.db"
    private_key_path: Path = BASE_DIR / "keys" / "pramaan_ed25519.pem"

    max_upload_bytes: int = 15 * 1024 * 1024  # 15 MB cap
    url_fetch_timeout_sec: float = 10.0
    rate_limit_requests_per_min: int = 90
    webhook_secret: str = "pramaan_dev_webhook_hmac_secret_2026"

    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ]

    model_config = SettingsConfigDict(env_prefix="PRAMAAN_", extra="ignore")


settings = Settings()
settings.data_dir.mkdir(parents=True, exist_ok=True)
settings.keys_dir.mkdir(parents=True, exist_ok=True)
