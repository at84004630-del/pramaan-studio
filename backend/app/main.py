"""FastAPI entrypoint and versioned /api/v1 endpoints for Pramaan."""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Optional

import httpx
from fastapi import APIRouter, FastAPI, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.schemas import (
    AuthLoginRequest,
    AuthRegisterRequest,
    AuthResponse,
    BatchVerificationItem,
    BatchVerificationResponse,
    LedgerListResponse,
    ProofVerifyRequest,
    ProofVerifyResult,
    SpecimenDescriptor,
    UserProfile,
    VerificationResponse,
    WebhookDeliveryRecord,
    WebhookTestRequest,
)
from app.services.auth import login_demo_user, login_user, register_user, verify_session_token
from app.services.crypto import crypto_authority
from app.services.pipeline import verify_media_bytes
from app.services.rate_limit import RequestContextMiddleware
from app.services.specimens import generate_specimen, list_specimens
from app.services.storage import audit_store
from app.services.url_ingest import UnsafeUrlError, fetch_remote_media, validate_public_http_url


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description="Provenance-first cryptographic C2PA validation paired with explainable forensic fallback and Ed25519 signed Proof Cards.",
)

app.add_middleware(RequestContextMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=settings.cors_origin_regex,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Request-ID", "X-Response-Time-Ms", "X-RateLimit-Limit", "X-RateLimit-Remaining"],
)

router = APIRouter(prefix=settings.api_prefix)
_idempotency_cache: dict[str, VerificationResponse] = {}


@router.get("/health")
async def get_health(request: Request) -> dict[str, Any]:
    ledger = audit_store.list_proofs(limit=1, offset=0)
    return {
        "status": "ok",
        "service": settings.app_name,
        "version": settings.app_version,
        "key_id": crypto_authority.key_id,
        "algorithms": ["Ed25519", "EdDSA-JWT", "SHA-256", "HMAC-SHA256"],
        "modalities": ["image", "audio_wav_baseline"],
        "stored_proofs": ledger.total,
        "request_id": getattr(request.state, "request_id", None),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/.well-known/jwks.json")
async def get_jwks() -> dict[str, Any]:
    return crypto_authority.get_jwks()


@router.post("/auth/register", response_model=AuthResponse)
async def auth_register(payload: AuthRegisterRequest) -> AuthResponse:
    try:
        return register_user(
            email=payload.email,
            password=payload.password,
            full_name=payload.full_name,
            role=payload.role,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except KeyError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/auth/login", response_model=AuthResponse)
async def auth_login(payload: AuthLoginRequest) -> AuthResponse:
    try:
        return login_user(email=payload.email, password=payload.password)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


@router.post("/auth/demo", response_model=AuthResponse)
async def auth_demo() -> AuthResponse:
    return login_demo_user()


@router.get("/auth/me", response_model=UserProfile)
async def auth_me(authorization: Optional[str] = Header(default=None)) -> UserProfile:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer session token.")
    token = authorization.split(" ", 1)[1].strip()
    try:
        return verify_session_token(token)
    except PermissionError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


@router.get("/specimens", response_model=list[SpecimenDescriptor])
async def get_specimens() -> list[SpecimenDescriptor]:
    return list_specimens()


@router.post("/specimens/{specimen_id}/verify", response_model=VerificationResponse)
async def verify_specimen(
    specimen_id: str,
    request: Request,
    force_recompute: bool = Query(default=False),
) -> VerificationResponse:
    try:
        specimen = generate_specimen(specimen_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    req_id = getattr(request.state, "request_id", None)
    return verify_media_bytes(
        raw_bytes=specimen.raw_bytes,
        filename=specimen.filename,
        declared_mime=specimen.mime_type,
        request_id=req_id,
        force_recompute=force_recompute,
    )


@router.post("/verify", response_model=VerificationResponse)
async def verify_media(
    request: Request,
    file: Optional[UploadFile] = File(default=None),
    source_url: Optional[str] = Form(default=None),
    force_recompute: bool = Form(default=False),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
) -> VerificationResponse:
    req_id = getattr(request.state, "request_id", None)
    if idempotency_key and idempotency_key in _idempotency_cache and not force_recompute:
        return _idempotency_cache[idempotency_key]

    # Also support JSON body `{ "source_url": "...", "force_recompute": false }` cleanly
    content_type = request.headers.get("content-type", "")
    if file is None and not source_url and "application/json" in content_type:
        body = await request.json()
        source_url = body.get("source_url")
        force_recompute = bool(body.get("force_recompute", False))

    if file is not None:
        raw_bytes = await file.read()
        if not raw_bytes:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")
        if len(raw_bytes) > settings.max_upload_bytes:
            raise HTTPException(
                status_code=413,
                detail=f"File exceeds maximum size limit ({settings.max_upload_bytes // (1024 * 1024)} MB).",
            )
        filename = file.filename or "upload_media"
        declared_mime = file.content_type
    elif source_url:
        try:
            raw_bytes, filename, declared_mime = await fetch_remote_media(source_url)
        except UnsafeUrlError as exc:
            raise HTTPException(status_code=400, detail=f"URL security validation failed: {exc}") from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=502, detail=f"Failed fetching remote URL: {exc}") from exc
    else:
        raise HTTPException(status_code=400, detail="Provide either a multipart 'file' or a public 'source_url'.")

    try:
        result = verify_media_bytes(
            raw_bytes=raw_bytes,
            filename=filename,
            declared_mime=declared_mime,
            request_id=req_id,
            force_recompute=force_recompute,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    if idempotency_key:
        if len(_idempotency_cache) > 200:
            _idempotency_cache.clear()
        _idempotency_cache[idempotency_key] = result

    return result


@router.post("/verify/batch", response_model=BatchVerificationResponse)
async def verify_batch(
    request: Request,
    files: list[UploadFile] = File(...),
    force_recompute: bool = Form(default=False),
) -> BatchVerificationResponse:
    req_id = getattr(request.state, "request_id", None) or f"req_{uuid.uuid4().hex[:12]}"
    if not files:
        raise HTTPException(status_code=400, detail="At least one file is required.")
    if len(files) > 8:
        raise HTTPException(status_code=400, detail="Batch triage supports up to 8 files per request.")

    sem = asyncio.Semaphore(4)

    async def _process_one(up: UploadFile) -> BatchVerificationItem:
        fname = up.filename or "unnamed"
        raw = await up.read()
        if not raw:
            return BatchVerificationItem(filename=fname, ok=False, error="Empty file")
        if len(raw) > settings.max_upload_bytes:
            return BatchVerificationItem(filename=fname, ok=False, error="Exceeds 15 MB size limit")
        async with sem:
            try:
                res = await asyncio.to_thread(
                    verify_media_bytes,
                    raw,
                    fname,
                    up.content_type,
                    req_id,
                    force_recompute,
                )
                return BatchVerificationItem(filename=fname, ok=True, result=res)
            except ValueError as exc:
                return BatchVerificationItem(filename=fname, ok=False, error=str(exc))

    items = await asyncio.gather(*(_process_one(f) for f in files))
    succeeded = sum(1 for item in items if item.ok)
    return BatchVerificationResponse(
        request_id=req_id,
        total=len(items),
        succeeded=succeeded,
        failed=len(items) - succeeded,
        items=items,
    )


@router.get("/proofs", response_model=LedgerListResponse)
async def get_proof_ledger(
    verdict: Optional[str] = Query(default=None),
    modality: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
) -> LedgerListResponse:
    return audit_store.list_proofs(verdict=verdict, modality=modality, query=q, limit=limit, offset=offset)


@router.delete("/proofs/{proof_id}")
async def delete_proof_by_id(proof_id: str) -> dict[str, Any]:
    deleted = audit_store.delete_proof(proof_id)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Proof Card '{proof_id}' not found.")
    return {"deleted": True, "proof_id": proof_id}


@router.get("/proofs/by-hash/{sha256}", response_model=VerificationResponse)
async def get_proof_by_hash(sha256: str, request: Request) -> VerificationResponse:
    found = audit_store.get_by_sha256(sha256.lower(), increment_hit=False)
    if found is None:
        raise HTTPException(status_code=404, detail=f"No Proof Card recorded for SHA-256 {sha256}.")
    card, artifacts = found
    return VerificationResponse(
        request_id=getattr(request.state, "request_id", "lookup"),
        cache_hit=True,
        timings_ms={"ingest": 1.0, "provenance": 0.0, "forensics": 0.0, "signing": 0.0, "total": 1.0},
        stages=[],
        proof_card=card,
        artifacts=artifacts,
    )


@router.get("/proofs/{proof_id}", response_model=VerificationResponse)
async def get_proof_by_id(proof_id: str, request: Request) -> VerificationResponse:
    found = audit_store.get_by_proof_id(proof_id)
    if found is None:
        raise HTTPException(status_code=404, detail=f"Proof Card '{proof_id}' not found.")
    card, artifacts = found
    return VerificationResponse(
        request_id=getattr(request.state, "request_id", "lookup"),
        cache_hit=True,
        timings_ms={"ingest": 1.0, "provenance": 0.0, "forensics": 0.0, "signing": 0.0, "total": 1.0},
        stages=[],
        proof_card=card,
        artifacts=artifacts,
    )


@router.post("/proofs/verify", response_model=ProofVerifyResult)
async def verify_proof_signature(payload: ProofVerifyRequest) -> ProofVerifyResult:
    if payload.proof_card is not None:
        return crypto_authority.verify_proof_card(payload.proof_card)
    if payload.jwt_token:
        return crypto_authority.verify_jwt_token(payload.jwt_token.strip())
    raise HTTPException(status_code=400, detail="Provide either 'proof_card' JSON or 'jwt_token'.")


@router.post("/integrations/webhooks/sink")
async def internal_webhook_sink(
    request: Request,
    x_pramaan_signature: str = Header(default="", alias="X-Pramaan-Signature"),
) -> dict[str, Any]:
    """Built-in test receiver verifying inbound HMAC-SHA256 webhook signatures."""
    body_bytes = await request.body()
    valid_hmac = crypto_authority.verify_webhook_hmac(settings.webhook_secret, x_pramaan_signature, body_bytes)
    if not valid_hmac:
        raise HTTPException(status_code=401, detail="Invalid X-Pramaan-Signature HMAC header.")
    parsed = json.loads(body_bytes.decode("utf-8"))
    return {
        "accepted": True,
        "hmac_verified": True,
        "event_id": parsed.get("delivery_id"),
        "proof_id": parsed.get("data", {}).get("proof_id"),
    }


@router.post("/integrations/webhooks/test", response_model=WebhookDeliveryRecord)
async def dispatch_test_webhook(req: WebhookTestRequest) -> WebhookDeliveryRecord:
    """Emit a real HMAC-SHA256 signed webhook payload to the built-in sink or a validated public URL."""
    target_card = None
    if req.proof_id:
        found = audit_store.get_by_proof_id(req.proof_id)
        if not found:
            raise HTTPException(status_code=404, detail=f"Proof ID '{req.proof_id}' not found.")
        target_card = found[0]
    else:
        recent = audit_store.list_proofs(limit=1, offset=0)
        if recent.items:
            found = audit_store.get_by_proof_id(recent.items[0].proof_id)
            if found:
                target_card = found[0]

    if target_card is None:
        # Run a quick calibration specimen so webhook testing works even on a fresh DB
        specimen = generate_specimen("c2pa-photo-authentic")
        res = verify_media_bytes(specimen.raw_bytes, specimen.filename, specimen.mime_type)
        target_card = res.proof_card

    delivery_id = f"whd_{uuid.uuid4().hex[:10]}"
    timestamp = str(int(time.time()))
    event_payload = {
        "delivery_id": delivery_id,
        "event_type": req.event_type,
        "issued_at": datetime.now(timezone.utc).isoformat(),
        "data": {
            "proof_id": target_card.claim.proof_id,
            "sha256": target_card.claim.asset.sha256,
            "filename": target_card.claim.asset.filename,
            "verdict": target_card.claim.verdict,
            "verdict_label": target_card.claim.verdict_label,
            "confidence": target_card.claim.confidence,
            "forensic_snr": target_card.claim.forensic_snr,
            "pipeline_path": target_card.claim.pipeline_path,
            "signature_key_id": target_card.signature.key_id,
        },
    }
    body_bytes = json.dumps(event_payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    sig_header = crypto_authority.sign_webhook_hmac(settings.webhook_secret, timestamp, body_bytes)

    t0 = time.perf_counter()
    if not req.target_url:
        # Dispatch through ASGI transport straight into our real HMAC-verifying sink route
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://pramaan-internal") as client:
            resp = await client.post(
                f"{settings.api_prefix}/integrations/webhooks/sink",
                content=body_bytes,
                headers={
                    "Content-Type": "application/json",
                    "X-Pramaan-Event": req.event_type,
                    "X-Pramaan-Signature": sig_header,
                },
            )
        target_label = f"internal://{settings.api_prefix}/integrations/webhooks/sink"
        status_code = resp.status_code
        resp_body = resp.text
        hmac_valid = resp.status_code == 200
    else:
        try:
            validated_url = validate_public_http_url(req.target_url)
        except UnsafeUrlError as exc:
            raise HTTPException(status_code=400, detail=f"Blocked webhook target URL: {exc}") from exc

        async with httpx.AsyncClient(timeout=8.0) as client:
            try:
                resp = await client.post(
                    validated_url,
                    content=body_bytes,
                    headers={
                        "Content-Type": "application/json",
                        "X-Pramaan-Event": req.event_type,
                        "X-Pramaan-Signature": sig_header,
                    },
                )
                status_code = resp.status_code
                resp_body = resp.text[:500]
            except httpx.HTTPError as exc:
                status_code = 502
                resp_body = str(exc)
        target_label = validated_url
        hmac_valid = crypto_authority.verify_webhook_hmac(settings.webhook_secret, sig_header, body_bytes)

    latency_ms = round((time.perf_counter() - t0) * 1000, 2)
    record = WebhookDeliveryRecord(
        delivery_id=delivery_id,
        event_type=req.event_type,
        target_url=target_label,
        proof_id=target_card.claim.proof_id,
        status_code=status_code,
        hmac_valid=hmac_valid,
        signature_header=sig_header,
        latency_ms=latency_ms,
        payload=event_payload,
        response_body=resp_body,
        delivered_at=datetime.now(timezone.utc).isoformat(),
    )
    audit_store.save_webhook_delivery(record)
    return record


@router.get("/integrations/webhooks/deliveries", response_model=list[WebhookDeliveryRecord])
async def get_webhook_deliveries(limit: int = Query(default=15, ge=1, le=50)) -> list[WebhookDeliveryRecord]:
    return audit_store.list_webhook_deliveries(limit=limit)


app.include_router(router)
