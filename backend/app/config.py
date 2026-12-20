"""Centralized configuration for the Pramaan backend (local + Vercel serverless)."""

from __future__ import annotations

import os
import tempfile
from pathlib import Path
from typing import Optional
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parent.parent
IS_VERCEL = bool(os.environ.get("VERCEL") or os.environ.get("VERCEL_ENV"))

_DEFAULT_RUNTIME_ROOT = (
    Path(tempfile.gettempdir()) / "pramaan" if IS_VERCEL else BASE_DIR
)


class Settings(BaseSettings):
    """Runtime settings loaded from environment or sensible defaults."""

    app_name: str = "Pramaan Verification API"
    app_version: str = "1.0.0"
    api_prefix: str = "/api/v1"

    data_dir: Path = _DEFAULT_RUNTIME_ROOT / "data"
    keys_dir: Path = _DEFAULT_RUNTIME_ROOT / "keys"
    db_path: Path = _DEFAULT_RUNTIME_ROOT / "data" / "pramaan.db"
    private_key_path: Path = _DEFAULT_RUNTIME_ROOT / "keys" / "pramaan_ed25519.pem"
    ed25519_private_key_pem: Optional[str] = None

    max_upload_bytes: int = 4 * 1024 * 1024 if IS_VERCEL else 15 * 1024 * 1024
    url_fetch_timeout_sec: float = 10.0
    rate_limit_requests_per_min: int = 120
    webhook_secret: str = "pramaan_dev_webhook_hmac_secret_2026"

    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ]
    cors_origin_regex: str = r"https://.*\.vercel\.app"

    model_config = SettingsConfigDict(env_prefix="PRAMAAN_", extra="ignore")


settings = Settings()
settings.data_dir.mkdir(parents=True, exist_ok=True)
settings.keys_dir.mkdir(parents=True, exist_ok=True)
