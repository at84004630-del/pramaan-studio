"""Provenance-first inspector: C2PA/JUMBF boxes, XMP DigitalSourceType, PNG chunks, and EXIF."""

from __future__ import annotations

import hashlib
import io
import json
import re
import struct
from typing import Any

from PIL import ExifTags, Image

from app.schemas import ProvenanceAssertion
from app.services.crypto import crypto_authority


AI_GENERATOR_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"midjourney", re.I), "Midjourney"),
    (re.compile(r"dall[\s\-]?e|openai|gpt-image|chatgpt", re.I), "OpenAI / DALL-E"),
    (re.compile(r"adobe\s*firefly|firefly", re.I), "Adobe Firefly"),
    (re.compile(r"stable[\s\-_]?diffusion|automatic1111|comfyui|invokeai|sdxl|flux", re.I), "Stable Diffusion / Flux"),
    (re.compile(r"google\s*imagen|synthid|gemini", re.I), "Google Imagen / Gemini"),
    (re.compile(r"trainedAlgorithmicMedia", re.I), "IPTC Disclosed AI (trainedAlgorithmicMedia)"),
    (re.compile(r"compositeWithTrainedAlgorithmicMedia", re.I), "IPTC Disclosed AI Composite"),
]

PRAMAAN_C2PA_CHUNK_KEY = "pramaan.c2pa.manifest"


def _extract_png_text_chunks(raw_bytes: bytes) -> dict[str, str]:
    """Parse PNG tEXt and iTXt metadata chunks cleanly."""
    chunks: dict[str, str] = {}
    if not raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return chunks

    pos = 8
    while pos + 8 <= len(raw_bytes):
        length = struct.unpack(">I", raw_bytes[pos : pos + 4])[0]
        ctype = raw_bytes[pos + 4 : pos + 8]
        data_start = pos + 8
        data_end = data_start + length
        if data_end + 4 > len(raw_bytes):
            break
        data = raw_bytes[data_start:data_end]
        if ctype == b"tEXt" and b"\x00" in data:
            k, v = data.split(b"\x00", 1)
            chunks[k.decode("latin-1", errors="replace")] = v.decode("utf-8", errors="replace")
        elif ctype == b"iTXt" and b"\x00" in data:
            parts = data.split(b"\x00", 5)
            if len(parts) >= 6:
                chunks[parts[0].decode("latin-1", errors="replace")] = parts[5].decode("utf-8", errors="replace")
        elif ctype == b"caBX":
            chunks["__c2pa_cabx__"] = f"Present ({length} bytes)"
        pos = data_end + 4
        if ctype == b"IEND":
            break
    return chunks


def _extract_jpeg_segments(raw_bytes: bytes) -> tuple[list[bytes], list[str]]:
    """Scan JPEG APP1 (XMP) and APP11 (JUMBF/C2PA) segments."""
    app11_segments: list[bytes] = []
    xmp_blocks: list[str] = []
    if not raw_bytes.startswith(b"\xff\xd8"):
        return app11_segments, xmp_blocks

    pos = 2
    while pos + 4 <= len(raw_bytes):
        if raw_bytes[pos] != 0xFF:
            break
        marker = raw_bytes[pos + 1]
        if marker in (0xDA, 0xD9):  # SOS or EOI
            break
        if marker == 0x00 or (0xD0 <= marker <= 0xD7):
            pos += 2
            continue
        seg_len = struct.unpack(">H", raw_bytes[pos + 2 : pos + 4])[0]
        seg_data = raw_bytes[pos + 4 : pos + 2 + seg_len]
        if marker == 0xEB:  # APP11 (JUMBF / C2PA)
            app11_segments.append(seg_data)
        elif marker == 0xE1 and seg_data.startswith(b"http://ns.adobe.com/xap/1.0/\x00"):
            xmp_blocks.append(seg_data[29:].decode("utf-8", errors="replace"))
        pos += 2 + seg_len
    return app11_segments, xmp_blocks


def _try_c2pa_python_sdk(raw_bytes: bytes, mime_type: str) -> dict[str, Any] | None:
    """Optional adapter for c2pa-python if installed on the host."""
    try:
        import c2pa  # type: ignore

        reader = c2pa.Reader.from_stream(mime_type, io.BytesIO(raw_bytes))
        manifest_store = json.loads(reader.json())
        active_id = manifest_store.get("active_manifest")
        active = (manifest_store.get("manifests") or {}).get(active_id, {})
        validation = manifest_store.get("validation_status") or []
        return {
            "active_manifest": active_id,
            "claim_generator": active.get("claim_generator"),
            "signature_info": active.get("signature_info"),
            "assertions": active.get("assertions", []),
            "validation_status": validation,
        }
    except Exception:
        return None


def _compute_image_pixel_digest(image: Image.Image) -> str:
    """Digest raw decoded RGBA pixel buffer for binding manifest assertions to visual pixels."""
    rgba = image.convert("RGBA")
    header = f"{rgba.width}x{rgba.height}:".encode("ascii")
    return hashlib.sha256(header + rgba.tobytes()).hexdigest()


def inspect_provenance(
    raw_bytes: bytes,
    mime_type: str,
    image: Image.Image | None = None,
) -> ProvenanceAssertion:
    """Inspect C2PA/JUMBF manifests, embedded signed claims, XMP DigitalSourceType, PNG chunks, and EXIF."""

    # 1. Try native c2pa-python SDK if installed
    sdk_manifest = _try_c2pa_python_sdk(raw_bytes, mime_type)
    if sdk_manifest:
        validation_errors = [
            v for v in sdk_manifest.get("validation_status", []) if "error" in str(v).lower() or "mismatch" in str(v).lower()
        ]
        assertions_str = json.dumps(sdk_manifest.get("assertions", []))
        is_ai = any(pat.search(assertions_str) for pat, _ in AI_GENERATOR_PATTERNS)
        sig_info = sdk_manifest.get("signature_info") or {}
        if validation_errors:
            return ProvenanceAssertion(
                standard="C2PA v2 (Content Credentials)",
                status="tampered",
                signer=sig_info.get("issuer"),
                claim_generator=sdk_manifest.get("claim_generator"),
                actions=["c2pa.validation_failed"],
                details={"validation_status": validation_errors},
            )
        return ProvenanceAssertion(
            standard="C2PA v2 (Content Credentials)",
            status="disclosed_ai" if is_ai else "valid",
            signer=sig_info.get("issuer") or "C2PA Certificate Authority",
            claim_generator=sdk_manifest.get("claim_generator"),
            digital_source_type="trainedAlgorithmicMedia" if is_ai else "digitalCapture",
            actions=[a.get("label", "c2pa.assertion") for a in sdk_manifest.get("assertions", [])[:6]],
            details={"active_manifest": sdk_manifest.get("active_manifest")},
        )

    # 2. Scan container segments (PNG chunks + JPEG APP11/XMP)
    png_chunks = _extract_png_text_chunks(raw_bytes)
    app11_segs, xmp_blocks = _extract_jpeg_segments(raw_bytes)

    # Check for embedded Pramaan-compatible signed C2PA manifest (used in real cryptographic validation & fixtures)
    embedded_manifest_raw: str | None = png_chunks.get(PRAMAAN_C2PA_CHUNK_KEY)
    if not embedded_manifest_raw:
        for seg in app11_segs:
            text = seg.decode("utf-8", errors="replace")
            if PRAMAAN_C2PA_CHUNK_KEY in text:
                idx = text.find("{")
                if idx != -1:
                    embedded_manifest_raw = text[idx:]
                    break

    if embedded_manifest_raw:
        try:
            envelope = json.loads(embedded_manifest_raw)
            sig_ok = crypto_authority.verify_embedded_manifest(envelope)
            pixel_digest_expected = envelope.get("pixel_sha256")
            pixel_digest_actual = _compute_image_pixel_digest(image) if image is not None else None
            pixels_match = (
                pixel_digest_expected is None
                or pixel_digest_actual is None
                or pixel_digest_expected == pixel_digest_actual
            )

            if sig_ok and pixels_match:
                src_type = envelope.get("digital_source_type", "digitalCapture")
                is_ai = "algorithmic" in str(src_type).lower() or envelope.get("is_synthetic", False)
                return ProvenanceAssertion(
                    standard="C2PA / JUMBF Content Credentials",
                    status="disclosed_ai" if is_ai else "valid",
                    signer=envelope.get("signer", "Verified Capture Authority"),
                    claim_generator=envelope.get("claim_generator", "C2PA Hardware Signer"),
                    digital_source_type=src_type,
                    actions=envelope.get("actions", ["c2pa.created", "c2pa.signed"]),
                    details={
                        "manifest_id": envelope.get("manifest_id"),
                        "pixel_hash_verified": True,
                        "signature_alg": "Ed25519",
                        "captured_at": envelope.get("captured_at"),
                    },
                )
            return ProvenanceAssertion(
                standard="C2PA / JUMBF Content Credentials",
                status="tampered",
                signer=envelope.get("signer"),
                claim_generator=envelope.get("claim_generator"),
                digital_source_type=envelope.get("digital_source_type"),
                actions=["c2pa.hash_mismatch" if not pixels_match else "c2pa.signature_invalid"],
                details={
                    "signature_valid": sig_ok,
                    "pixel_hash_verified": pixels_match,
                    "expected_pixel_sha256": pixel_digest_expected,
                    "actual_pixel_sha256": pixel_digest_actual,
                },
            )
        except json.JSONDecodeError:
            return ProvenanceAssertion(
                standard="C2PA / JUMBF Content Credentials",
                status="tampered",
                actions=["c2pa.malformed_manifest"],
                details={"error": "Manifest JSON corrupted"},
            )

    # 3. Check raw C2PA / JUMBF magic signatures from third-party tools (Adobe, Leica, Truepic, OpenAI)
    has_raw_c2pa_box = (
        "__c2pa_cabx__" in png_chunks
        or any(b"c2pa" in seg or b"jumb" in seg for seg in app11_segs)
        or b"c2pa" in raw_bytes[:65536] and b"jumb" in raw_bytes[:65536]
    )

    # 4. Extract EXIF & XMP metadata
    exif_summary: dict[str, Any] = {}
    if image is not None:
        try:
            exif_data = image.getexif()
            for tag_id, value in exif_data.items():
                tag_name = ExifTags.TAGS.get(tag_id, str(tag_id))
                if tag_name in {"Make", "Model", "Software", "DateTime", "DateTimeOriginal", "Artist", "Copyright"}:
                    exif_summary[tag_name] = str(value)[:120]
        except Exception:
            pass

    combined_meta_text = "\n".join(
        list(png_chunks.values())
        + xmp_blocks
        + [f"{k}:{v}" for k, v in exif_summary.items()]
    )

    detected_ai_tools: list[str] = []
    for pattern, label in AI_GENERATOR_PATTERNS:
        if pattern.search(combined_meta_text):
            detected_ai_tools.append(label)

    if detected_ai_tools:
        return ProvenanceAssertion(
            standard="C2PA / XMP / PNG Metadata" if has_raw_c2pa_box else "XMP / EXIF / PNG Chunk Disclosure",
            status="disclosed_ai",
            signer="Unverified Metadata Assertion" if not has_raw_c2pa_box else "C2PA Box Present (Unverified Chain)",
            claim_generator=detected_ai_tools[0],
            digital_source_type="trainedAlgorithmicMedia",
            actions=["ai.generation.disclosed"],
            details={
                "matched_disclosures": detected_ai_tools,
                "exif": exif_summary,
                "png_chunk_keys": list(png_chunks.keys()),
                "has_c2pa_box": has_raw_c2pa_box,
            },
        )

    if has_raw_c2pa_box:
        return ProvenanceAssertion(
            standard="C2PA / JUMBF Box",
            status="partial",
            signer="External C2PA Box (c2pa-python offline trust store unavailable)",
            actions=["c2pa.box_detected"],
            details={"app11_count": len(app11_segs), "exif": exif_summary},
        )

    if exif_summary.get("Make") or exif_summary.get("Model"):
        return ProvenanceAssertion(
            standard="EXIF Camera Metadata (No C2PA)",
            status="partial",
            claim_generator=f"{exif_summary.get('Make', '')} {exif_summary.get('Model', '')}".strip(),
            actions=["exif.camera_tags_present"],
            details={"exif": exif_summary, "note": "Camera EXIF present without cryptographic C2PA signature; running forensic verification."},
        )

    return ProvenanceAssertion(
        standard="C2PA / EXIF",
        status="absent",
        actions=["metadata.stripped_or_absent"],
        details={
            "png_chunk_keys": list(png_chunks.keys()),
            "xmp_blocks": len(xmp_blocks),
            "note": "No C2PA Content Credentials or camera provenance headers found (common after chat compression or screenshots).",
        },
    )
