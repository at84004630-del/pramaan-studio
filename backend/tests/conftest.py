"""Isolated temporary database & Ed25519 key fixtures for Pramaan API tests."""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

import pytest


_TMP_DIR = Path(tempfile.mkdtemp(prefix="pramaan_test_"))
os.environ["PRAMAAN_DB_PATH"] = str(_TMP_DIR / "test_pramaan.db")
os.environ["PRAMAAN_PRIVATE_KEY_PATH"] = str(_TMP_DIR / "test_ed25519.pem")


@pytest.fixture(scope="session")
def client():
    from fastapi.testclient import TestClient
    from app.main import app

    with TestClient(app) as tc:
        yield tc
