"""Programmatic calibration test corpus (Specimens) generated deterministically in-memory."""

from __future__ import annotations

import io
import json
import math
import wave
from dataclasses import dataclass

import numpy as np
from PIL import Image, ImageDraw, PngImagePlugin

from app.schemas import SpecimenDescriptor
from app.services.crypto import crypto_authority
from app.services.provenance import PRAMAAN_C2PA_CHUNK_KEY, _compute_image_pixel_digest


@dataclass
class GeneratedSpecimen:
    descriptor: SpecimenDescriptor
    filename: str
    mime_type: str
    raw_bytes: bytes


def _make_natural_scene(width: int = 640, height: int = 440, seed: int = 42) -> Image.Image:
    """Synthesize a realistic photographic-like scene with smooth 1/f lighting, horizon, architecture, and micro-grain."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:height, 0:width].astype(np.float32)
    nx = xx / width
    ny = yy / height

    # Smooth sky-to-ground gradient
    r = 148 + 56 * (1.0 - ny) + 22 * np.sin(nx * math.pi * 1.3)
    g = 158 + 44 * (1.0 - ny) + 18 * np.cos(ny * math.pi * 1.7)
    b = 176 + 52 * (1.0 - ny) - 34 * ny

    # Distant hill silhouettes
    ridge = 0.56 + 0.05 * np.sin(nx * 6.5 + 0.4) + 0.025 * np.cos(nx * 14.0)
    hill_mask = ny > ridge
    r[hill_mask] = 74 + 28 * (ny[hill_mask] - 0.5)
    g[hill_mask] = 92 + 24 * (ny[hill_mask] - 0.5)
    b[hill_mask] = 84 + 16 * (ny[hill_mask] - 0.5)

    # Multi-scale smooth 1/f natural texture + fine sensor noise
    fft_noise = np.fft.rfft2(rng.normal(0, 1, size=(height, width)))
    fy = np.fft.fftfreq(height)[:, None]
    fx = np.fft.rfftfreq(width)[None, :]
    freq = np.sqrt(fx ** 2 + fy ** 2)
    freq[0, 0] = 1.0
    pink = np.fft.irfft2(fft_noise / (freq ** 1.05), s=(height, width))
    pink = (pink / max(np.std(pink), 1e-6)) * 9.5

    sensor_grain = rng.normal(0.0, 2.2, size=(height, width))
    canvas = np.stack([r, g, b], axis=2) + pink[..., None] + sensor_grain[..., None]
    img = Image.fromarray(np.clip(canvas, 0, 255).astype(np.uint8), mode="RGB")

    # Add natural architectural geometric structure (warm stone building silhouette)
    draw = ImageDraw.Draw(img)
    draw.rectangle([130, 195, 295, 395], fill=(166, 152, 134))
    draw.polygon([(122, 195), (212, 145), (303, 195)], fill=(122, 92, 78))
    for wx in (155, 200, 245):
        for wy in (220, 275):
            draw.rectangle([wx, wy, wx + 24, wy + 34], fill=(48, 62, 76))
    # Subtle soft sun glow
    draw.ellipse([475, 58, 535, 118], fill=(244, 228, 196))
    return img


SPECIMEN_DESCRIPTORS: list[SpecimenDescriptor] = [
    SpecimenDescriptor(
        id="c2pa-photo-authentic",
        title="Signed C2PA Original Photo",
        subtitle="Cryptographic Fast Path · PNG + Ed25519 Manifest",
        modality="image",
        expected_path="FAST_PATH_PROVENANCE",
        expected_verdict="AUTHENTIC_PROVENANCE",
        scenario_tag="FAST PATH",
        description="Embeds a real Ed25519-signed C2PA-structured manifest bound to the pixel buffer digest.",
    ),
    SpecimenDescriptor(
        id="whatsapp-recompressed-real",
        title="WhatsApp-Forwarded Photo",
        subtitle="Stripped EXIF/C2PA · Q=64 Uniform JPEG",
        modality="image",
        expected_path="FORENSIC_FALLBACK",
        expected_verdict="LIKELY_AUTHENTIC_SIGNALS",
        scenario_tag="NO FALSE FLAG",
        description="Simulates chat-app re-encoding that strips metadata while preserving uniform compression residuals.",
    ),
    SpecimenDescriptor(
        id="spliced-composite-tampered",
        title="Tampered Invoice / Badge Splice",
        subtitle="Localized ELA Compression Mismatch + FFT",
        modality="image",
        expected_path="FORENSIC_FALLBACK",
        expected_verdict="FORENSIC_ANOMALIES_DETECTED",
        scenario_tag="SPLICE DETECT",
        description="Base document saved at Q=52 with a forged high-quality patch spliced in before export.",
    ),
    SpecimenDescriptor(
        id="low-snr-screenshot",
        title="Heavily Degraded Chat Crop",
        subtitle="240×165 · Q=26 Thumbnail · Guardrail",
        modality="image",
        expected_path="FORENSIC_FALLBACK",
        expected_verdict="INCONCLUSIVE",
        scenario_tag="SNR GUARDRAIL",
        description="Demonstrates honest calibration: low SNR forces INCONCLUSIVE instead of guessing.",
    ),
    SpecimenDescriptor(
        id="disclosed-ai-art-eu",
        title="EU AI Act Disclosed Artwork",
        subtitle="IPTC trainedAlgorithmicMedia + Generator Tag",
        modality="image",
        expected_path="FAST_PATH_PROVENANCE",
        expected_verdict="PROVENANCE_AI_DISCLOSED",
        scenario_tag="EU AI ACT ART.50",
        description="Includes explicit generative-AI provenance disclosure markers in container metadata.",
    ),
    SpecimenDescriptor(
        id="voice-memo-sample",
        title="Voice Memo PCM Sample",
        subtitle="16 kHz Mono WAV · Natural Speech + Mic Room Tone",
        modality="audio",
        expected_path="AUDIO_BASELINE",
        expected_verdict="LIKELY_AUTHENTIC_SIGNALS",
        scenario_tag="VOICE NATURAL",
        description="2.4s natural speech-like WAV clip with consonant bursts, dynamic phrasing, and ambient mic floor.",
    ),
    SpecimenDescriptor(
        id="cloned-voice-sample",
        title="Suspected AI Cloned Voice",
        subtitle="16 kHz Mono WAV · Digital Zero Silence + Vocoder Grid",
        modality="audio",
        expected_path="AUDIO_BASELINE",
        expected_verdict="FORENSIC_ANOMALIES_DETECTED",
        scenario_tag="VOICE CLONE",
        description="2.4s synthetic TTS-style WAV clip with dead-digital pauses, rigid cadence, and vocoder HF cutoff.",
    ),
]


def list_specimens() -> list[SpecimenDescriptor]:
    return SPECIMEN_DESCRIPTORS


def generate_specimen(specimen_id: str) -> GeneratedSpecimen:
    desc = next((s for s in SPECIMEN_DESCRIPTORS if s.id == specimen_id), None)
    if desc is None:
        raise KeyError(f"Unknown specimen id: {specimen_id}")

    if specimen_id == "c2pa-photo-authentic":
        img = _make_natural_scene(640, 440, seed=101)
        pixel_digest = _compute_image_pixel_digest(img)
        signed_manifest = crypto_authority.sign_embedded_manifest(
            {
                "manifest_id": "urn:uuid:pramaan-c2pa-demo-001",
                "claim_generator": "Leica M11 Content Credentials Firmware 2.1",
                "signer": "Pramaan Verified Capture CA",
                "digital_source_type": "digitalCapture",
                "captured_at": "2026-12-19T14:22:09Z",
                "actions": ["c2pa.created", "c2pa.published"],
                "pixel_sha256": pixel_digest,
            }
        )
        pnginfo = PngImagePlugin.PngInfo()
        pnginfo.add_text(PRAMAAN_C2PA_CHUNK_KEY, json.dumps(signed_manifest))
        buf = io.BytesIO()
        img.save(buf, format="PNG", pnginfo=pnginfo)
        return GeneratedSpecimen(desc, "leica_street_c2pa_signed.png", "image/png", buf.getvalue())

    if specimen_id == "whatsapp-recompressed-real":
        img = _make_natural_scene(680, 460, seed=202)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=68)
        return GeneratedSpecimen(desc, "IMG-20261219-WA0042.jpg", "image/jpeg", buf.getvalue())

    if specimen_id == "spliced-composite-tampered":
        # Base scene compressed aggressively at Q=38 so background residuals differ starkly from fresh Q=98 spliced badge
        base_img = _make_natural_scene(640, 440, seed=303)
        base_buf = io.BytesIO()
        base_img.save(base_buf, format="JPEG", quality=38)
        base_buf.seek(0)
        reopened = Image.open(base_buf).convert("RGB")

        # Splice a sharp, high-frequency manipulated "VERIFIED STAMP / ALTERED AMOUNT" overlay patch
        rng = np.random.default_rng(777)
        patch_w, patch_h = 180, 110
        yy, xx = np.mgrid[0:patch_h, 0:patch_w]
        checker = ((xx % 4 < 2) ^ (yy % 4 < 2)).astype(np.float32) * 32.0
        patch_arr = np.zeros((patch_h, patch_w, 3), dtype=np.float32)
        patch_arr[..., 0] = 228 + checker + rng.normal(0, 6, (patch_h, patch_w))
        patch_arr[..., 1] = 232 - checker * 0.5 + rng.normal(0, 5, (patch_h, patch_w))
        patch_arr[..., 2] = 240 + rng.normal(0, 6, (patch_h, patch_w))
        patch_img = Image.fromarray(np.clip(patch_arr, 0, 255).astype(np.uint8), mode="RGB")
        draw = ImageDraw.Draw(patch_img)
        draw.rectangle([4, 4, patch_w - 5, patch_h - 5], outline=(24, 32, 48), width=3)
        draw.text((22, 26), "PAYABLE: $48,900", fill=(18, 24, 38))
        draw.text((22, 58), "AUTH: OVERRIDE #9", fill=(185, 28, 28))

        reopened.paste(patch_img, (355, 205))
        final_buf = io.BytesIO()
        # High quality save preserves sharp ELA mismatch between Q=38 background and fresh Q=97 splice
        reopened.save(final_buf, format="JPEG", quality=97, subsampling=0)
        return GeneratedSpecimen(desc, "forged_wire_receipt_splice.jpg", "image/jpeg", final_buf.getvalue())

    if specimen_id == "low-snr-screenshot":
        img = _make_natural_scene(240, 165, seed=404)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=24)
        return GeneratedSpecimen(desc, "forwarded_thumbnail_crop.jpg", "image/jpeg", buf.getvalue())

    if specimen_id == "disclosed-ai-art-eu":
        # Synthetic textured canvas with explicit IPTC/AI generator disclosure chunk
        rng = np.random.default_rng(505)
        w, h = 580, 400
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        r = 128 + 75 * np.sin(xx / 36.0) * np.cos(yy / 42.0) + rng.normal(0, 3, (h, w))
        g = 110 + 70 * np.cos(xx / 28.0 + yy / 34.0) + rng.normal(0, 3, (h, w))
        b = 155 + 65 * np.sin((xx + yy) / 48.0) + rng.normal(0, 3, (h, w))
        img = Image.fromarray(np.clip(np.stack([r, g, b], axis=2), 0, 255).astype(np.uint8), mode="RGB")

        pixel_digest = _compute_image_pixel_digest(img)
        signed_manifest = crypto_authority.sign_embedded_manifest(
            {
                "manifest_id": "urn:uuid:pramaan-ai-disclosed-005",
                "claim_generator": "Adobe Firefly / GPT-Image-1 Pipeline",
                "signer": "Disclosed Generative Media Issuer",
                "digital_source_type": "trainedAlgorithmicMedia",
                "is_synthetic": True,
                "captured_at": "2026-12-19T16:10:00Z",
                "actions": ["c2pa.created", "c2pa.ai_generated"],
                "pixel_sha256": pixel_digest,
            }
        )
        pnginfo = PngImagePlugin.PngInfo()
        pnginfo.add_text(PRAMAAN_C2PA_CHUNK_KEY, json.dumps(signed_manifest))
        pnginfo.add_text("Software", "Adobe Firefly")
        pnginfo.add_text("DigitalSourceType", "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia")
        buf = io.BytesIO()
        img.save(buf, format="PNG", pnginfo=pnginfo)
        return GeneratedSpecimen(desc, "firefly_disclosed_editorial.png", "image/png", buf.getvalue())

    if specimen_id == "voice-memo-sample":
        sr = 16000
        duration = 2.4
        n = int(sr * duration)
        t = np.linspace(0, duration, n, endpoint=False)
        rng = np.random.default_rng(606)
        # Organic speech phrasing with consonant breath bursts, pitch vibrato, and natural room tone
        f0 = 136.0 + 26.0 * np.sin(2 * math.pi * 1.6 * t) + 7.0 * np.sin(2 * math.pi * 5.2 * t)
        phase = 2 * math.pi * np.cumsum(f0) / sr
        voiced_env = (
            np.where((t > 0.15) & (t < 0.95), 0.55 * np.sin(math.pi * (t - 0.15) / 0.8), 0.0)
            + np.where((t > 1.25) & (t < 2.2), 0.62 * np.sin(math.pi * (t - 1.25) / 0.95), 0.0)
        )
        # Unvoiced consonant fricatives ("s"/"sh" energy) for real ZCR & spectral flux variance
        consonant_burst = (
            np.where((t > 0.38) & (t < 0.50), 0.24, 0.0)
            + np.where((t > 1.55) & (t < 1.69), 0.26, 0.0)
        ) * rng.normal(0.0, 1.0, size=n)
        voice = voiced_env * (0.58 * np.sin(phase) + 0.28 * np.sin(2 * phase) + 0.16 * np.sin(3 * phase)) + consonant_burst
        # Natural mic room floor with slight slow drift
        ambient = rng.normal(0.0, 0.008, size=n) * (0.8 + 0.4 * np.sin(2 * math.pi * 2.1 * t))
        pcm = np.clip((voice + ambient) * 26000.0, -32767, 32767).astype(np.int16)

        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(pcm.tobytes())
        return GeneratedSpecimen(desc, "exec_voicememo_16khz.wav", "audio/wav", buf.getvalue())

    if specimen_id == "cloned-voice-sample":
        sr = 16000
        duration = 2.4
        n = int(sr * duration)
        t = np.linspace(0, duration, n, endpoint=False)
        # Synthetic TTS-like monotone periodic pitch, abrupt gated digital-zero pauses, zero HF breath
        f0 = 152.0 + 3.0 * np.sin(2 * math.pi * 0.8 * t)
        phase = 2 * math.pi * np.cumsum(f0) / sr
        gate = np.where(((t > 0.18) & (t < 0.85)) | ((t > 1.25) & (t < 2.05)), 0.42, 0.0)
        synth = gate * (0.72 * np.sin(phase) + 0.22 * np.sin(2 * phase) + 0.06 * np.sin(3 * phase))
        # Exact digital zeros in gaps -> flags both dead silence floor & robotic cadence
        pcm = np.clip(synth * 26000.0, -32767, 32767).astype(np.int16)

        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            wf.writeframes(pcm.tobytes())
        return GeneratedSpecimen(desc, "ai_cloned_voice_16khz.wav", "audio/wav", buf.getvalue())

    raise KeyError(f"Unhandled specimen id: {specimen_id}")
