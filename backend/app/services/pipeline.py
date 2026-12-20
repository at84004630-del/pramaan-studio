"""End-to-end 4-stage verification pipeline orchestrator."""

from __future__ import annotations

import hashlib
import io
import time
import uuid
from datetime import datetime, timezone

from PIL import Image, ImageOps, UnidentifiedImageError

from app.schemas import (
    AssetMetadata,
    PipelinePath,
    PipelineStageTrace,
    ProofCardClaim,
    ProvenanceAssertion,
    StandardsAlignment,
    TimingsBreakdown,
    VerificationResponse,
)
from app.services.crypto import crypto_authority
from app.services.forensics import analyze_audio_wav, run_image_forensics
from app.services.provenance import inspect_provenance
from app.services.storage import audit_store


SUPPORTED_IMAGE_FORMATS = {"PNG", "JPEG", "WEBP", "BMP"}


def _detect_modality_and_mime(raw_bytes: bytes, filename: str, declared_mime: str | None) -> tuple[str, str]:
    lower = filename.lower()
    if raw_bytes.startswith(b"RIFF") and raw_bytes[8:12] == b"WAVE":
        return "audio", "audio/wav"
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image", "image/png"
    if raw_bytes.startswith(b"\xff\xd8"):
        return "image", "image/jpeg"
    if raw_bytes.startswith(b"RIFF") and raw_bytes[8:12] == b"WEBP":
        return "image", "image/webp"
    if lower.endswith(".wav"):
        return "audio", "audio/wav"
    if any(lower.endswith(ext) for ext in (".mp3", ".m4a", ".aac", ".ogg", ".opus", ".webm", ".flac")):
        return "audio", declared_mime or "audio/mpeg"
    if declared_mime and declared_mime.startswith("audio/"):
        return "audio", declared_mime
    return "image", declared_mime or "application/octet-stream"


def _build_standards_alignment(provenance: ProvenanceAssertion, verdict: str) -> StandardsAlignment:
    if verdict == "AUTHENTIC_PROVENANCE":
        return StandardsAlignment(
            nist_ai_100_4="Layer 1 Provenance Verified (Cryptographic Content Credentials Intact)",
            eu_ai_act_art_50="Compliant Origin Attribution (Human / Camera Capture Verified)",
            c2pa_status="VALID_SIGNATURE_AND_PIXEL_HASH",
        )
    if verdict == "PROVENANCE_AI_DISCLOSED":
        return StandardsAlignment(
            nist_ai_100_4="Layer 1 Provenance Disclosed (Synthetic Marker Confirmed)",
            eu_ai_act_art_50="Disclosed AI Content (Article 50 Machine-Readable Transparency Present)",
            c2pa_status="AI_ORIGIN_DISCLOSED",
        )
    if verdict == "PROVENANCE_TAMPERED":
        return StandardsAlignment(
            nist_ai_100_4="Layer 1 Integrity Breach + Layer 2 Forensic Audit",
            eu_ai_act_art_50="Integrity Warning: Embedded Credential Modified Post-Signing",
            c2pa_status="TAMPERED_OR_INVALID_HASH",
        )
    if verdict == "INCONCLUSIVE":
        return StandardsAlignment(
            nist_ai_100_4="Layer 2 Forensic Fallback (Calibrated Uncertainty Guardrail Engaged)",
            eu_ai_act_art_50="No Embedded Disclosure; Signal Fidelity Below Decision Threshold",
            c2pa_status="STRIPPED_OR_ABSENT",
        )
    if verdict == "FORENSIC_ANOMALIES_DETECTED":
        return StandardsAlignment(
            nist_ai_100_4="Layer 2 Multi-Signal Forensic Fallback (Anomalies Surfaced)",
            eu_ai_act_art_50="No Machine Disclosure; Forensic Review Recommended Before Trust",
            c2pa_status="STRIPPED_OR_ABSENT",
        )
    return StandardsAlignment(
        nist_ai_100_4="Layer 2 Multi-Signal Forensic Fallback (Consistent Capture Signals)",
        eu_ai_act_art_50="No C2PA Metadata Present; Heuristic Signals Clean",
        c2pa_status="STRIPPED_OR_ABSENT",
    )


def verify_media_bytes(
    raw_bytes: bytes,
    filename: str,
    declared_mime: str | None = None,
    request_id: str | None = None,
    force_recompute: bool = False,
) -> VerificationResponse:
    """Execute Ingest -> Provenance -> Forensics -> Signed Proof Card pipeline."""
    req_id = request_id or f"req_{uuid.uuid4().hex[:12]}"
    t0 = time.perf_counter()

    # Stage 1: Ingest & SHA-256 Deduplication
    sha256_hex = hashlib.sha256(raw_bytes).hexdigest()
    modality, mime_type = _detect_modality_and_mime(raw_bytes, filename, declared_mime)

    if not force_recompute:
        cached = audit_store.get_by_sha256(sha256_hex, increment_hit=True)
        if cached is not None:
            cached_card, cached_artifacts = cached
            ingest_ms = round((time.perf_counter() - t0) * 1000, 2)
            return VerificationResponse(
                request_id=req_id,
                cache_hit=True,
                timings_ms=TimingsBreakdown(
                    ingest=ingest_ms,
                    provenance=0.0,
                    forensics=0.0,
                    signing=0.0,
                    total=ingest_ms,
                ),
                stages=[
                    PipelineStageTrace(
                        stage="ingest",
                        label="Ingest & SHA-256 Cache",
                        status="completed",
                        duration_ms=ingest_ms,
                        summary=f"Matched existing SHA-256 ledger entry ({sha256_hex[:12]}…); zero redundant inference.",
                    ),
                    PipelineStageTrace(
                        stage="provenance",
                        label="Provenance Validation",
                        status="bypassed",
                        duration_ms=0.0,
                        summary="Served from verified deduplication cache.",
                    ),
                    PipelineStageTrace(
                        stage="forensics",
                        label="Multi-Signal Forensics",
                        status="bypassed",
                        duration_ms=0.0,
                        summary="Served from verified deduplication cache.",
                    ),
                    PipelineStageTrace(
                        stage="proof_card",
                        label="Signed Proof Card",
                        status="completed",
                        duration_ms=0.0,
                        summary=f"Returned existing Ed25519 Proof Card {cached_card.claim.proof_id}.",
                    ),
                ],
                proof_card=cached_card,
                artifacts=cached_artifacts,
            )

    rgb_img: Image.Image | None = None
    width: int | None = None
    height: int | None = None
    duration_sec: float | None = None

    if modality == "image":
        try:
            pil_img = Image.open(io.BytesIO(raw_bytes))
            fmt = (pil_img.format or "PNG").upper()
            if fmt not in SUPPORTED_IMAGE_FORMATS:
                raise ValueError(f"Unsupported image format: {fmt}")
            mime_type = f"image/{fmt.lower()}"
            pil_img = ImageOps.exif_transpose(pil_img)
            rgb_img = pil_img.convert("RGB")
            width, height = rgb_img.size
        except (UnidentifiedImageError, OSError) as exc:
            raise ValueError(f"Invalid or corrupted image payload: {exc}") from exc

    t_ingest_end = time.perf_counter()
    ingest_ms = round((t_ingest_end - t0) * 1000, 2)

    # Stage 2: Provenance Inspection
    t_prov_start = time.perf_counter()
    if modality == "image" and rgb_img is not None:
        provenance = inspect_provenance(raw_bytes, mime_type, rgb_img)
    else:
        provenance = ProvenanceAssertion(
            standard="RIFF/WAV Container",
            status="absent",
            actions=["audio.no_c2pa_header"],
            details={"note": "Standard PCM WAV container evaluated via Phase 2 acoustic baseline."},
        )
    t_prov_end = time.perf_counter()
    provenance_ms = round((t_prov_end - t_prov_start) * 1000, 2)

    # Stage 3: Fast-Path Decision vs Forensic Fallback
    t_for_start = time.perf_counter()
    fast_path = modality == "image" and provenance.status in ("valid", "disclosed_ai")

    if modality == "image" and rgb_img is not None:
        outcome = run_image_forensics(
            raw_bytes=raw_bytes,
            rgb_img=rgb_img,
            mime_type=mime_type,
            provenance=provenance,
            fast_path=fast_path,
        )
        pipeline_path: PipelinePath = "FAST_PATH_PROVENANCE" if fast_path else "FORENSIC_FALLBACK"
    else:
        if not (raw_bytes.startswith(b"RIFF") and raw_bytes[8:12] == b"WAVE"):
            raise ValueError(
                "Direct API audio analysis requires PCM WAV bytes. In the Pramaan web app, MP3/M4A/OGG/WebM files are decoded in-browser to WAV automatically."
            )
        try:
            outcome, audio_meta = analyze_audio_wav(raw_bytes, provenance)
        except Exception as exc:
            raise ValueError(f"Invalid or unsupported WAV audio stream: {exc}") from exc
        duration_sec = audio_meta.get("duration_sec")
        pipeline_path = "AUDIO_BASELINE"

    t_for_end = time.perf_counter()
    forensics_ms = round((t_for_end - t_for_start) * 1000, 2)

    # Stage 4: Canonical Claim + Ed25519 Signed Proof Card
    t_sign_start = time.perf_counter()
    proof_id = f"prm_{datetime.now(timezone.utc).strftime('%Y%m%d')}_{uuid.uuid4().hex[:10]}"
    claim = ProofCardClaim(
        proof_id=proof_id,
        issued_at=datetime.now(timezone.utc).isoformat(),
        asset=AssetMetadata(
            sha256=sha256_hex,
            filename=filename,
            mime_type=mime_type,
            modality="audio" if modality == "audio" else "image",
            byte_size=len(raw_bytes),
            width=width,
            height=height,
            duration_sec=duration_sec,
        ),
        pipeline_path=pipeline_path,
        verdict=outcome.verdict,
        verdict_label=outcome.verdict_label,
        confidence=outcome.confidence,
        forensic_snr=outcome.forensic_snr,
        summary_plain_english=outcome.summary_plain_english,
        standards_alignment=_build_standards_alignment(provenance, outcome.verdict),
        provenance=provenance,
        signals=outcome.signals,
        caveats=outcome.caveats,
    )
    signed_card = crypto_authority.sign_claim(claim)
    audit_store.save_proof(signed_card, outcome.artifacts)
    t_sign_end = time.perf_counter()
    signing_ms = round((t_sign_end - t_sign_start) * 1000, 2)
    total_ms = round((t_sign_end - t0) * 1000, 2)

    stages = [
        PipelineStageTrace(
            stage="ingest",
            label="Ingest & SHA-256",
            status="completed",
            duration_ms=ingest_ms,
            summary=f"Validated {mime_type} ({len(raw_bytes):,} B); SHA-256 {sha256_hex[:12]}…",
        ),
        PipelineStageTrace(
            stage="provenance",
            label="Provenance Inspect",
            status="warning" if provenance.status == "tampered" else "completed",
            duration_ms=provenance_ms,
            summary=f"{provenance.standard}: {provenance.status.replace('_', ' ')}",
        ),
        PipelineStageTrace(
            stage="forensics",
            label="Forensic Fallback" if not fast_path else "Forensics (Fast Path)",
            status="bypassed" if fast_path else ("warning" if outcome.verdict == "INCONCLUSIVE" else "completed"),
            duration_ms=forensics_ms,
            summary=(
                "Heavy inference bypassed via verified cryptographic credentials."
                if fast_path
                else f"Computed {len(outcome.signals)} calibrated forensic signals (SNR {outcome.forensic_snr:.2f})."
            ),
        ),
        PipelineStageTrace(
            stage="proof_card",
            label="Ed25519 Proof Card",
            status="completed",
            duration_ms=signing_ms,
            summary=f"Signed {proof_id} with key {signed_card.signature.key_id}.",
        ),
    ]

    return VerificationResponse(
        request_id=req_id,
        cache_hit=False,
        timings_ms=TimingsBreakdown(
            ingest=ingest_ms,
            provenance=provenance_ms,
            forensics=forensics_ms,
            signing=signing_ms,
            total=total_ms,
        ),
        stages=stages,
        proof_card=signed_card,
        artifacts=outcome.artifacts,
    )
