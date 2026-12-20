"""PBKDF2 password hashing and stateless Ed25519 session JWT authentication."""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
import sqlite3
import time
import uuid
from datetime import datetime, timezone

import jwt

from app.schemas import AuthResponse, UserProfile
from app.services.crypto import crypto_authority
from app.services.storage import audit_store


SESSION_TTL_SEC = 7 * 24 * 60 * 60
DEMO_EMAIL = "demo@pramaan.app"
DEMO_PASSWORD = "pramaan2026"


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
    return base64.b64encode(salt).decode("ascii") + "$" + base64.b64encode(dk).decode("ascii")


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        salt_b64, dk_b64 = stored_hash.split("$", 1)
        salt = base64.b64decode(salt_b64.encode("ascii"))
        expected = base64.b64decode(dk_b64.encode("ascii"))
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


def _issue_session(user: UserProfile) -> AuthResponse:
    now = int(time.time())
    payload = {
        "iss": "pramaan-auth",
        "sub": user.user_id,
        "email": user.email,
        "full_name": user.full_name,
        "role": user.role,
        "is_demo": user.is_demo,
        "created_at": user.created_at,
        "iat": now,
        "exp": now + SESSION_TTL_SEC,
    }
    token = jwt.encode(
        payload,
        crypto_authority.private_key,
        algorithm="EdDSA",
        headers={"kid": crypto_authority.key_id, "typ": "pramaan-session+jwt"},
    )
    return AuthResponse(
        access_token=token,
        expires_in_sec=SESSION_TTL_SEC,
        user=user,
    )


def register_user(email: str, password: str, full_name: str, role: str) -> AuthResponse:
    norm_email = email.strip().lower()
    if "@" not in norm_email or "." not in norm_email.split("@")[-1]:
        raise ValueError("Please enter a valid email address.")
    if norm_email == DEMO_EMAIL:
        raise ValueError("This reserved demo email already exists. Please sign in instead.")

    user_id = f"usr_{uuid.uuid4().hex[:12]}"
    created_at = datetime.now(timezone.utc).isoformat()
    pw_hash = hash_password(password)
    try:
        audit_store.create_user(user_id, norm_email, full_name, role, pw_hash, created_at)
    except sqlite3.IntegrityError as exc:
        raise KeyError("An account with this email already exists.") from exc

    profile = UserProfile(
        user_id=user_id,
        email=norm_email,
        full_name=full_name.strip(),
        role=role.strip(),
        is_demo=False,
        created_at=created_at,
    )
    return _issue_session(profile)


def login_user(email: str, password: str) -> AuthResponse:
    norm_email = email.strip().lower()
    if norm_email == DEMO_EMAIL and hmac.compare_digest(password, DEMO_PASSWORD):
        return login_demo_user()

    row = audit_store.get_user_by_email(norm_email)
    if not row or not verify_password(password, row["password_hash"]):
        raise PermissionError("Invalid email or password.")

    profile = UserProfile(
        user_id=row["user_id"],
        email=row["email"],
        full_name=row["full_name"],
        role=row["role"],
        is_demo=False,
        created_at=row["created_at"],
    )
    return _issue_session(profile)


def login_demo_user() -> AuthResponse:
    profile = UserProfile(
        user_id="usr_demo_pramaan",
        email=DEMO_EMAIL,
        full_name="Abhinav Tripathi",
        role="Media Reviewer (Demo)",
        is_demo=True,
        created_at="2026-12-20T00:00:00+00:00",
    )
    return _issue_session(profile)


def verify_session_token(token: str) -> UserProfile:
    try:
        decoded = jwt.decode(
            token,
            crypto_authority.public_key,
            algorithms=["EdDSA"],
            options={"require": ["iss", "sub", "exp", "email"]},
        )
        if decoded.get("iss") != "pramaan-auth":
            raise PermissionError("Invalid session issuer.")
        return UserProfile(
            user_id=str(decoded["sub"]),
            email=str(decoded["email"]),
            full_name=str(decoded.get("full_name") or "Pramaan User"),
            role=str(decoded.get("role") or "Reviewer"),
            is_demo=bool(decoded.get("is_demo", False)),
            created_at=str(decoded.get("created_at") or datetime.now(timezone.utc).isoformat()),
        )
    except jwt.PyJWTError as exc:
        raise PermissionError(f"Session expired or invalid: {exc}") from exc
