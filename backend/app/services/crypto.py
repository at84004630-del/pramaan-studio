"""Cryptographic identity, Ed25519 Proof Card signing, JWT receipts, and HMAC webhooks."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import jwt
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)

from app.config import settings
from app.schemas import ProofCardClaim, ProofCardSignature, ProofVerifyResult, SignedProofCard


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text: str) -> bytes:
    padding = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode((text + padding).encode("ascii"))


import math

def _jcs_normalize(value: Any) -> Any:
    """Normalize whole-valued floats to ints (RFC 8785 JCS) for Python/JS JSON byte parity."""
    if isinstance(value, dict):
        return {k: _jcs_normalize(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_jcs_normalize(item) for item in value]
    if isinstance(value, float) and math.isfinite(value) and value.is_integer():
        return int(value)
    return value


def canonical_claim_bytes(claim: ProofCardClaim | dict[str, Any]) -> bytes:
    """Serialize claim deterministically so signature verification is invariant across JS/Python JSON."""
    payload = claim.model_dump(mode="json") if isinstance(claim, ProofCardClaim) else claim
    normalized = _jcs_normalize(payload)
    return json.dumps(normalized, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


class CryptoAuthority:
    """Manages Ed25519 signing keys, JWKS export, Proof Card verification, and webhook HMAC."""

    def __init__(self, key_path: Path = settings.private_key_path) -> None:
        self.key_path = key_path
        self.private_key, self.public_key = self._load_or_create_keypair(key_path)
        self.public_raw = self.public_key.public_bytes(
            encoding=serialization.Encoding.Raw,
            format=serialization.PublicFormat.Raw,
        )
        self.key_id = "pramaan-ed25519-" + hashlib.sha256(self.public_raw).hexdigest()[:12]

    @staticmethod
    def _load_or_create_keypair(key_path: Path) -> tuple[Ed25519PrivateKey, Ed25519PublicKey]:
        if settings.ed25519_private_key_pem:
            pem_text = settings.ed25519_private_key_pem.replace("\\n", "\n").encode("utf-8")
            priv = serialization.load_pem_private_key(pem_text, password=None)
            if not isinstance(priv, Ed25519PrivateKey):
                raise ValueError("PRAMAAN_ED25519_PRIVATE_KEY_PEM is not an Ed25519 private key.")
            return priv, priv.public_key()

        if key_path.exists():
            pem_bytes = key_path.read_bytes()
            priv = serialization.load_pem_private_key(pem_bytes, password=None)
            if not isinstance(priv, Ed25519PrivateKey):
                raise ValueError("Existing key file is not an Ed25519 private key.")
            return priv, priv.public_key()

        key_path.parent.mkdir(parents=True, exist_ok=True)
        priv = Ed25519PrivateKey.generate()
        pem_bytes = priv.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        )
        key_path.write_bytes(pem_bytes)
        return priv, priv.public_key()

    def get_jwks(self) -> dict[str, Any]:
        """Return RFC 8037 OKP Ed25519 JWK set for external offline verification."""
        return {
            "keys": [
                {
                    "kty": "OKP",
                    "crv": "Ed25519",
                    "alg": "EdDSA",
                    "use": "sig",
                    "kid": self.key_id,
                    "x": _b64url_encode(self.public_raw),
                }
            ]
        }

    def sign_claim(self, claim: ProofCardClaim) -> SignedProofCard:
        canonical = canonical_claim_bytes(claim)
        payload_sha256 = hashlib.sha256(canonical).hexdigest()
        raw_sig = self.private_key.sign(canonical)
        sig_b64url = _b64url_encode(raw_sig)

        jwt_payload = {
            "iss": claim.issuer,
            "sub": claim.asset.sha256,
            "jti": claim.proof_id,
            "iat": int(time.time()),
            "pramaan_claim": claim.model_dump(mode="json"),
        }
        token = jwt.encode(
            jwt_payload,
            self.private_key,
            algorithm="EdDSA",
            headers={"kid": self.key_id, "typ": "pramaan-proof+jwt"},
        )

        return SignedProofCard(
            claim=claim,
            signature=ProofCardSignature(
                algorithm="Ed25519",
                key_id=self.key_id,
                payload_sha256=payload_sha256,
                signature_b64url=sig_b64url,
                jwt_token=token,
            ),
        )

    def sign_embedded_manifest(self, manifest_body: dict[str, Any]) -> dict[str, Any]:
        """Sign an embedded C2PA-style specimen manifest for real cryptographic fast-path testing."""
        canonical = json.dumps(manifest_body, sort_keys=True, separators=(",", ":")).encode("utf-8")
        sig = self.private_key.sign(canonical)
        return {
            **manifest_body,
            "signature": {
                "alg": "Ed25519",
                "kid": self.key_id,
                "sig": _b64url_encode(sig),
            },
        }

    def verify_embedded_manifest(self, envelope: dict[str, Any]) -> bool:
        sig_block = envelope.get("signature")
        if not isinstance(sig_block, dict) or not sig_block.get("sig"):
            return False
        body = {k: v for k, v in envelope.items() if k != "signature"}
        canonical = json.dumps(body, sort_keys=True, separators=(",", ":")).encode("utf-8")
        try:
            self.public_key.verify(_b64url_decode(sig_block["sig"]), canonical)
            return True
        except (InvalidSignature, ValueError, TypeError):
            return False

    def verify_proof_card(self, card: SignedProofCard) -> ProofVerifyResult:
        now_iso = datetime.now(timezone.utc).isoformat()
        canonical = canonical_claim_bytes(card.claim)
        actual_hash = hashlib.sha256(canonical).hexdigest()
        hash_matches = hmac.compare_digest(actual_hash, card.signature.payload_sha256)

        sig_valid = False
        try:
            raw_sig = _b64url_decode(card.signature.signature_b64url)
            self.public_key.verify(raw_sig, canonical)
            sig_valid = True
        except (InvalidSignature, ValueError, TypeError):
            sig_valid = False

        valid = bool(hash_matches and sig_valid)
        if valid:
            reason = "Ed25519 signature and canonical claim SHA-256 verified against Pramaan Trust Authority key."
        elif not sig_valid and not hash_matches:
            reason = "Tampering detected: both canonical payload SHA-256 and Ed25519 signature failed verification."
        elif not hash_matches:
            reason = "Payload hash mismatch: claim contents were modified after signing."
        else:
            reason = "Ed25519 signature verification failed for the supplied claim payload."

        return ProofVerifyResult(
            valid=valid,
            signature_valid=sig_valid,
            payload_hash_matches=hash_matches,
            key_id=card.signature.key_id,
            proof_id=card.claim.proof_id,
            asset_sha256=card.claim.asset.sha256,
            verdict=card.claim.verdict,
            reason=reason,
            checked_at=now_iso,
        )

    def verify_jwt_token(self, token: str) -> ProofVerifyResult:
        now_iso = datetime.now(timezone.utc).isoformat()
        try:
            decoded = jwt.decode(
                token,
                self.public_key,
                algorithms=["EdDSA"],
                options={"require": ["iss", "sub", "jti"]},
            )
            claim_data = decoded.get("pramaan_claim", {})
            return ProofVerifyResult(
                valid=True,
                signature_valid=True,
                payload_hash_matches=True,
                key_id=self.key_id,
                proof_id=claim_data.get("proof_id") or decoded.get("jti"),
                asset_sha256=decoded.get("sub"),
                verdict=claim_data.get("verdict"),
                reason="EdDSA JWT token signature and claims verified.",
                checked_at=now_iso,
            )
        except jwt.PyJWTError as exc:
            return ProofVerifyResult(
                valid=False,
                signature_valid=False,
                payload_hash_matches=False,
                key_id=self.key_id,
                reason=f"JWT verification failed: {exc}",
                checked_at=now_iso,
            )

    @staticmethod
    def sign_webhook_hmac(secret: str, timestamp: str, body_bytes: bytes) -> str:
        signed_payload = f"{timestamp}.".encode("utf-8") + body_bytes
        digest = hmac.new(secret.encode("utf-8"), signed_payload, hashlib.sha256).hexdigest()
        return f"t={timestamp},v1={digest}"

    @staticmethod
    def verify_webhook_hmac(secret: str, signature_header: str, body_bytes: bytes) -> bool:
        try:
            parts = dict(item.split("=", 1) for item in signature_header.split(",") if "=" in item)
            timestamp = parts["t"]
            provided = parts["v1"]
            signed_payload = f"{timestamp}.".encode("utf-8") + body_bytes
            expected = hmac.new(secret.encode("utf-8"), signed_payload, hashlib.sha256).hexdigest()
            return hmac.compare_digest(expected, provided)
        except (KeyError, ValueError):
            return False


crypto_authority = CryptoAuthority()
