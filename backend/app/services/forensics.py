"""Deterministic multi-signal forensic engine (ELA, 2D FFT, SNR calibration, WAV spectral baseline)."""

from __future__ import annotations

import base64
import io
import math
import wave
from dataclasses import dataclass
from typing import Any

import numpy as np
from PIL import Image

from app.schemas import (
    ElaHotspot,
    ForensicArtifacts,
    ForensicSignal,
    ProvenanceAssertion,
    RadialSpectrumPoint,
    VerdictType,
)


def _image_to_png_data_uri(image: Image.Image) -> str:
    buf = io.BytesIO()
    image.save(buf, format="PNG", optimize=True)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{b64}"


def _colormap_thermal(norm_values: np.ndarray) -> np.ndarray:
    """Map normalized [0, 1] error intensities to a calibrated darkroom thermal RGBA palette."""
    v = np.clip(norm_values, 0.0, 1.0)
    # 5-stop palette: obsidian (#0D1117) -> slate teal (#0E7490) -> ochre (#D97706) -> crimson (#E11D48) -> white-hot (#FFF1F2)
    stops = np.array([0.0, 0.22, 0.50, 0.78, 1.0], dtype=np.float32)
    colors = np.array(
        [
            [13, 17, 23],
            [14, 116, 144],
            [217, 119, 6],
            [225, 29, 72],
            [255, 241, 242],
        ],
        dtype=np.float32,
    )
    rgb = np.zeros((*v.shape, 3), dtype=np.uint8)
    for c in range(3):
        rgb[..., c] = np.clip(np.interp(v, stops, colors[:, c]), 0, 255).astype(np.uint8)
    return rgb


def _compute_shannon_entropy(gray: np.ndarray) -> float:
    hist, _ = np.histogram(gray.ravel(), bins=256, range=(0, 256))
    probs = hist[hist > 0].astype(np.float64) / gray.size
    return float(-np.sum(probs * np.log2(probs)))


def _analyze_ela(rgb_img: Image.Image, preview_size: tuple[int, int]) -> tuple[ForensicSignal, str, list[ElaHotspot]]:
    """Compute Error Level Analysis via Q=90 JPEG recompression and detect localized spatial anomalies."""
    orig_arr = np.asarray(rgb_img, dtype=np.float32)

    buf = io.BytesIO()
    rgb_img.save(buf, format="JPEG", quality=90, subsampling=0)
    buf.seek(0)
    recomp_img = Image.open(buf).convert("RGB")
    recomp_arr = np.asarray(recomp_img, dtype=np.float32)

    diff = np.abs(orig_arr - recomp_arr)
    err_map = diff.mean(axis=2)  # H x W

    global_mean = float(np.mean(err_map))
    global_std = float(np.std(err_map))
    p95 = float(np.percentile(err_map, 95))
    p99 = float(np.percentile(err_map, 99))

    # Partition into 8x8 tiles to detect spatial compression mismatch (splices / local edits)
    h, w = err_map.shape
    grid_rows, grid_cols = 8, 8
    tile_stats: list[tuple[int, int, float, float]] = []
    for r in range(grid_rows):
        y0, y1 = int(r * h / grid_rows), int((r + 1) * h / grid_rows)
        for c in range(grid_cols):
            x0, x1 = int(c * w / grid_cols), int((c + 1) * w / grid_cols)
            patch = err_map[y0:y1, x0:x1]
            if patch.size == 0:
                continue
            tile_stats.append((r, c, float(np.mean(patch)), float(np.percentile(patch, 90))))

    means = np.array([t[2] for t in tile_stats], dtype=np.float32)
    med = float(np.median(means))
    mad = float(np.median(np.abs(means - med)))
    robust_scale = max(mad * 1.4826, 0.35)
    z_scores = (means - med) / robust_scale

    max_z = float(np.max(z_scores)) if len(z_scores) else 0.0
    elevated_ratio = float(np.mean(z_scores > 2.6)) if len(z_scores) else 0.0
    coeff_var = float(np.std(means) / max(med, 0.4)) if len(means) else 0.0

    hotspots: list[ElaHotspot] = []
    ranked = sorted(zip(tile_stats, z_scores), key=lambda item: item[1], reverse=True)
    for (r, c, t_mean, _), z in ranked:
        if z >= 3.0 and len(hotspots) < 4:
            hotspots.append(
                ElaHotspot(
                    x_pct=round((c / grid_cols) * 100.0, 2),
                    y_pct=round((r / grid_rows) * 100.0, 2),
                    w_pct=round(100.0 / grid_cols, 2),
                    h_pct=round(100.0 / grid_rows, 2),
                    z_score=round(float(z), 2),
                    mean_error=round(t_mean, 2),
                )
            )

    # Calibrated ELA anomaly score in [0, 1]
    z_component = min(max((max_z - 2.4) / 5.5, 0.0), 1.0)
    var_component = min(max((coeff_var - 0.32) / 0.85, 0.0), 1.0)
    tail_component = min(max((p99 - global_mean * 3.5) / 28.0, 0.0), 1.0)
    ela_score = float(np.clip(0.55 * z_component + 0.30 * var_component + 0.15 * tail_component, 0.0, 1.0))

    # Render heatmap matched 1:1 to preview_size
    scale_denom = max(float(np.percentile(err_map, 99.2)), 14.0)
    norm_err = np.power(np.clip(err_map / scale_denom, 0.0, 1.0), 0.72)
    heatmap_rgb = _colormap_thermal(norm_err)
    heatmap_img = Image.fromarray(heatmap_rgb, mode="RGB").resize(preview_size, Image.Resampling.BILINEAR)
    heatmap_b64 = _image_to_png_data_uri(heatmap_img)

    if ela_score >= 0.56:
        status = "anomalous"
        summary = (
            f"Detected {len(hotspots) or 1} localized ELA compression hotspot(s) "
            f"(peak z={max_z:.2f}, CV={coeff_var:.2f}), suggesting patched or differentially saved regions."
        )
    elif ela_score >= 0.34:
        status = "elevated"
        summary = (
            f"Moderate spatial compression variance (peak z={max_z:.2f}, mean err={global_mean:.2f}); "
            "may reflect high-contrast edges or localized retouching."
        )
    else:
        status = "clean"
        summary = (
            f"Error residuals remain spatially uniform across 8×8 regions (peak z={max_z:.2f}, "
            f"mean={global_mean:.2f}), consistent with single-generation re-encoding."
        )

    signal = ForensicSignal(
        id="ela",
        name="Error Level Analysis (ELA)",
        score=round(ela_score, 3),
        weight=0.45,
        status=status,
        plain_english=summary,
        metrics={
            "global_mean_error": round(global_mean, 3),
            "global_std": round(global_std, 3),
            "p95_error": round(p95, 3),
            "p99_error": round(p99, 3),
            "max_tile_z_score": round(max_z, 3),
            "spatial_cv": round(coeff_var, 3),
            "elevated_tile_ratio": round(elevated_ratio, 3),
            "hotspot_count": len(hotspots),
        },
    )
    return signal, heatmap_b64, hotspots


def _analyze_fft(rgb_img: Image.Image) -> tuple[ForensicSignal, str, list[RadialSpectrumPoint]]:
    """Compute Hann-windowed 2D FFT magnitude spectrum & azimuthal 1/f^alpha radial anomaly score."""
    analysis_dim = 384
    w, h = rgb_img.size
    # Preserve aspect geometry (avoid stretching widescreen/tall screenshots before FFT)
    if w != h:
        side = min(w, h)
        left = (w - side) // 2
        top = (h - side) // 2
        square_img = rgb_img.crop((left, top, left + side, top + side))
    else:
        square_img = rgb_img
    gray_img = square_img.convert("L").resize((analysis_dim, analysis_dim), Image.Resampling.BILINEAR)
    gray = np.asarray(gray_img, dtype=np.float64)
    gray = gray - np.mean(gray)

    hann_1d = np.hanning(analysis_dim)
    window = np.outer(hann_1d, hann_1d)
    f_transform = np.fft.fftshift(np.fft.fft2(gray * window))
    log_mag = np.log1p(np.abs(f_transform))

    # Build radial coordinates normalized to [0, 1] Nyquist
    cy, cx = analysis_dim // 2, analysis_dim // 2
    yy, xx = np.ogrid[:analysis_dim, :analysis_dim]
    radius = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / (analysis_dim / 2.0)

    n_bins = 28
    edges = np.linspace(0.05, 0.94, n_bins + 1)
    freq_centers: list[float] = []
    observed_powers: list[float] = []

    for i in range(n_bins):
        mask = (radius >= edges[i]) & (radius < edges[i + 1])
        if np.any(mask):
            freq_centers.append(float((edges[i] + edges[i + 1]) / 2.0))
            observed_powers.append(float(np.mean(log_mag[mask])))

    freqs = np.array(freq_centers, dtype=np.float64)
    obs = np.array(observed_powers, dtype=np.float64)

    # Fit natural 1/f^alpha log-linear trend
    log_f = np.log(freqs)
    slope, intercept = np.polyfit(log_f, obs, 1)
    expected = slope * log_f + intercept
    residuals = obs - expected
    residual_rms = float(np.sqrt(np.mean(residuals ** 2)))

    # Periodic spike detection in mid/high frequencies (GAN / diffusion upsampling peaks)
    mid_high = residuals[freqs >= 0.24]
    spike_prominence = 0.0
    if len(mid_high) >= 5:
        local_peaks = []
        for idx in range(1, len(mid_high) - 1):
            local_avg = 0.5 * (mid_high[idx - 1] + mid_high[idx + 1])
            local_peaks.append(max(0.0, float(mid_high[idx] - local_avg)))
        spike_prominence = float(np.max(local_peaks)) if local_peaks else 0.0

    # High-frequency vs mid-frequency energy slope check
    hf_energy = float(np.mean(obs[freqs >= 0.65])) if np.any(freqs >= 0.65) else 0.0
    mf_energy = float(np.mean(obs[(freqs >= 0.20) & (freqs < 0.45)])) if np.any(freqs >= 0.20) else 1.0
    hf_ratio = hf_energy / max(mf_energy, 0.25)

    # Normalize FFT anomaly score
    rms_comp = min(max((residual_rms - 0.14) / 0.35, 0.0), 1.0)
    spike_comp = min(max((spike_prominence - 0.08) / 0.32, 0.0), 1.0)
    # Extreme positive slope or unnatural flat HF boost
    slope_comp = min(max((slope + 0.55) / 1.2, 0.0), 1.0) if slope > -0.55 else 0.0
    fft_score = float(np.clip(0.45 * spike_comp + 0.40 * rms_comp + 0.15 * slope_comp, 0.0, 1.0))

    # Render crisp 320x320 darkroom FFT spectrum plate
    p_low, p_high = np.percentile(log_mag, 2), np.percentile(log_mag, 99.6)
    norm_spec = np.clip((log_mag - p_low) / max(p_high - p_low, 1e-6), 0.0, 1.0)
    spec_rgb = _colormap_thermal(norm_spec)
    spec_img = Image.fromarray(spec_rgb, mode="RGB").resize((320, 320), Image.Resampling.BILINEAR)
    fft_b64 = _image_to_png_data_uri(spec_img)

    radial_points = [
        RadialSpectrumPoint(
            freq_bin=round(float(f), 3),
            observed_power=round(float(o), 3),
            expected_natural=round(float(e), 3),
            residual=round(float(r), 3),
        )
        for f, o, e, r in zip(freqs, obs, expected, residuals)
    ]

    if fft_score >= 0.56:
        status = "anomalous"
        summary = (
            f"Spectral deviations detected relative to natural 1/f^α roll-off "
            f"(spike={spike_prominence:.2f}, RMS={residual_rms:.2f}), consistent with synthetic upsampling or periodic patterns."
        )
    elif fft_score >= 0.35:
        status = "elevated"
        summary = (
            f"Mild mid-to-high frequency spectral irregularity (spike={spike_prominence:.2f}, slope={slope:.2f}); "
            "may stem from sharpening filters or synthetic synthesis."
        )
    else:
        status = "clean"
        summary = (
            f"Azimuthal power spectrum follows smooth natural 1/f^α decay (slope={slope:.2f}, "
            f"RMS residual={residual_rms:.2f}) without prominent upsampling peaks."
        )

    signal = ForensicSignal(
        id="fft_spectral",
        name="2D FFT Spectral Analysis",
        score=round(fft_score, 3),
        weight=0.40,
        status=status,
        plain_english=summary,
        metrics={
            "spectral_slope": round(float(slope), 3),
            "radial_residual_rms": round(residual_rms, 3),
            "periodic_spike_prominence": round(spike_prominence, 3),
            "hf_to_mf_ratio": round(hf_ratio, 3),
        },
    )
    return signal, fft_b64, radial_points


def _analyze_metadata_and_snr(
    raw_bytes: bytes,
    rgb_img: Image.Image,
    mime_type: str,
    provenance: ProvenanceAssertion,
) -> tuple[ForensicSignal, ForensicSignal, float]:
    """Evaluate structural metadata hygiene and compute calibrated Forensic Signal-to-Noise Ratio."""
    w, h = rgb_img.size
    pixels = max(w * h, 1)
    min_dim = min(w, h)
    bpp = (len(raw_bytes) * 8.0) / pixels
    gray = np.asarray(rgb_img.convert("L"), dtype=np.uint8)
    entropy = _compute_shannon_entropy(gray)

    # Estimate SNR in [0.10, 0.98]
    res_factor = min(min_dim / 520.0, 1.0) * min(pixels / (640 * 480), 1.0)
    res_factor = float(np.clip(res_factor ** 0.55, 0.12, 1.0))
    bpp_factor = float(np.clip((bpp - 0.12) / 0.95, 0.20, 1.0)) if "jpeg" in mime_type else 0.94
    entropy_factor = float(np.clip((entropy - 2.0) / 4.8, 0.25, 1.0))
    snr = float(np.clip(0.50 * res_factor + 0.30 * bpp_factor + 0.20 * entropy_factor, 0.10, 0.98))

    # Metadata hygiene risk score
    meta_risk = 0.25
    notes: list[str] = []
    if provenance.status == "absent":
        meta_risk = 0.42
        notes.append("All camera EXIF and C2PA headers stripped.")
    elif provenance.status == "partial":
        meta_risk = 0.18
        notes.append("Camera/tool metadata present without cryptographic signature.")
    elif provenance.status == "disclosed_ai":
        meta_risk = 0.85
        notes.append("Explicit AI generation disclosure found in metadata.")
    elif provenance.status == "tampered":
        meta_risk = 0.95
        notes.append("Manifest integrity check failed.")

    if min_dim < 320:
        notes.append(f"Low resolution ({w}×{h}) limits micro-texture observability.")
    if "jpeg" in mime_type and bpp < 0.45:
        notes.append(f"Aggressive JPEG compression ({bpp:.2f} bpp) suppresses high-frequency cues.")

    meta_signal = ForensicSignal(
        id="metadata_hygiene",
        name="Container & Metadata Hygiene",
        score=round(meta_risk, 3),
        weight=0.15,
        status="anomalous" if meta_risk >= 0.7 else ("elevated" if meta_risk >= 0.35 else "clean"),
        plain_english=" ".join(notes) if notes else "Container structure and density look balanced.",
        metrics={
            "width": w,
            "height": h,
            "bits_per_pixel": round(bpp, 3),
            "shannon_entropy": round(entropy, 3),
            "provenance_status": provenance.status,
        },
    )

    snr_status = "degraded" if snr < 0.42 else "clean"
    snr_signal = ForensicSignal(
        id="snr_calibration",
        name="Forensic SNR & Calibration",
        score=round(snr, 3),
        weight=0.0,
        status=snr_status,
        plain_english=(
            f"Forensic SNR is {snr:.2f} ({w}×{h}, {bpp:.2f} bpp, entropy {entropy:.2f}). "
            + (
                "Below 0.42 reliability floor — INCONCLUSIVE guardrail engaged."
                if snr < 0.42
                else "Sufficient signal clarity for calibrated multi-signal triage."
            )
        ),
        metrics={
            "snr": round(snr, 3),
            "resolution_factor": round(res_factor, 3),
            "bpp_factor": round(bpp_factor, 3),
            "entropy_factor": round(entropy_factor, 3),
            "guardrail_triggered": snr < 0.42,
        },
    )
    return meta_signal, snr_signal, snr


@dataclass
class ForensicsOutcome:
    verdict: VerdictType
    verdict_label: str
    confidence: float
    forensic_snr: float
    summary_plain_english: str
    signals: list[ForensicSignal]
    caveats: list[str]
    artifacts: ForensicArtifacts


def run_image_forensics(
    raw_bytes: bytes,
    rgb_img: Image.Image,
    mime_type: str,
    provenance: ProvenanceAssertion,
    fast_path: bool = False,
) -> ForensicsOutcome:
    """Run preview rendering and, unless bypassed by valid fast-path provenance, full ELA+FFT forensics."""
    max_preview = 1080
    w, h = rgb_img.size
    scale = min(max_preview / max(w, h), 1.0)
    preview_size = (max(1, int(round(w * scale))), max(1, int(round(h * scale))))
    preview_img = rgb_img.resize(preview_size, Image.Resampling.LANCZOS)
    original_preview_b64 = _image_to_png_data_uri(preview_img)

    meta_signal, snr_signal, snr = _analyze_metadata_and_snr(raw_bytes, rgb_img, mime_type, provenance)

    if fast_path:
        # Fast path when cryptographic C2PA provenance is valid or validly disclosed
        if provenance.status == "valid":
            verdict: VerdictType = "AUTHENTIC_PROVENANCE"
            label = "Verified C2PA Provenance"
            summary = (
                f"Cryptographic {provenance.standard} credentials signed by "
                f"'{provenance.signer}' match this asset's pixel content hash. Heavy forensic inference was bypassed."
            )
            conf = 0.98
        elif provenance.status == "disclosed_ai":
            verdict = "PROVENANCE_AI_DISCLOSED"
            label = "AI Origin Disclosed (Provenance)"
            summary = (
                f"Provenance metadata explicitly discloses synthetic generation via "
                f"{provenance.claim_generator or 'AI tooling'}, aligning with EU AI Act Article 50 transparency."
            )
            conf = 0.95
        else:
            verdict = "PROVENANCE_TAMPERED"
            label = "Provenance Tampering Detected"
            summary = (
                "An embedded C2PA/Content Credentials manifest was found, but its cryptographic signature or pixel "
                "content hash failed verification — indicating post-signing modification."
            )
            conf = 0.96

        bypassed_ela = ForensicSignal(
            id="ela",
            name="Error Level Analysis (ELA)",
            score=0.0,
            weight=0.0,
            status="bypassed",
            plain_english="Bypassed via Pramaan Fast Path (cryptographic provenance resolved deterministically).",
            metrics={"bypassed": True},
        )
        bypassed_fft = ForensicSignal(
            id="fft_spectral",
            name="2D FFT Spectral Analysis",
            score=0.0,
            weight=0.0,
            status="bypassed",
            plain_english="Bypassed via Pramaan Fast Path (cryptographic provenance resolved deterministically).",
            metrics={"bypassed": True},
        )
        return ForensicsOutcome(
            verdict=verdict,
            verdict_label=label,
            confidence=conf,
            forensic_snr=round(snr, 3),
            summary_plain_english=summary,
            signals=[bypassed_ela, bypassed_fft, meta_signal, snr_signal],
            caveats=[
                "Fast-path validation relies on the integrity of the upstream signing certificate chain.",
                "Raw media bytes were processed strictly in ephemeral memory and auto-purged.",
            ],
            artifacts=ForensicArtifacts(original_preview_b64=original_preview_b64),
        )

    # Full Forensic Fallback Path
    ela_signal, ela_heatmap_b64, hotspots = _analyze_ela(rgb_img, preview_size)
    fft_signal, fft_spectrum_b64, radial_points = _analyze_fft(rgb_img)

    signals = [ela_signal, fft_signal, meta_signal, snr_signal]
    composite_anomaly = (
        ela_signal.score * ela_signal.weight
        + fft_signal.score * fft_signal.weight
        + meta_signal.score * meta_signal.weight
    )
    max_tile_z = float(ela_signal.metrics.get("max_tile_z_score", 0.0))

    caveats = [
        "Heuristic signal analysis cannot yield 100% certainty on stripped media; interpret alongside context.",
        "Heavy re-encoding, messaging app compression, or screenshots degrade forensic SNR.",
    ]

    if provenance.status == "tampered":
        verdict = "PROVENANCE_TAMPERED"
        label = "Provenance Tampering Detected"
        confidence = 0.94
        summary = (
            "Embedded C2PA credentials failed pixel-hash/signature verification, and fallback forensic traces "
            f"measured composite anomaly {composite_anomaly:.2f}."
        )
    elif snr < 0.42:
        verdict = "INCONCLUSIVE"
        label = "Inconclusive (Degraded SNR)"
        confidence = round(0.45 + (0.42 - snr) * 0.5, 3)
        summary = (
            f"Metadata is stripped and image fidelity is too degraded (Forensic SNR {snr:.2f} < 0.42 threshold) "
            "for reliable classification. Pramaan avoids guessing to prevent false accusations on compressed media."
        )
        caveats.insert(0, f"Low-SNR calibration guardrail engaged ({w}×{h}, {ela_signal.metrics.get('global_mean_error', 0):.1f} mean ELA).")
    elif composite_anomaly >= 0.54 or (max_tile_z >= 5.2 and ela_signal.score >= 0.55):
        verdict = "FORENSIC_ANOMALIES_DETECTED"
        label = "Forensic Anomalies Detected"
        confidence = round(float(np.clip(0.62 + (composite_anomaly - 0.45) * 0.65, 0.64, 0.93)), 3)
        summary = (
            f"C2PA provenance is absent, and multi-signal forensics flagged anomalies (ELA={ela_signal.score:.2f}, "
            f"2D FFT={fft_signal.score:.2f}). Inspect the highlighted ELA/FFT regions before trusting this asset."
        )
    elif composite_anomaly >= 0.36:
        verdict = "INCONCLUSIVE"
        label = "Inconclusive (Borderline Signals)"
        confidence = round(0.52 + abs(composite_anomaly - 0.45) * 0.4, 3)
        summary = (
            f"Signals fall inside the calibrated uncertainty band (composite anomaly {composite_anomaly:.2f}). "
            "Could reflect heavy post-processing, filters, or subtle manipulation; seek secondary corroboration."
        )
    else:
        verdict = "LIKELY_AUTHENTIC_SIGNALS"
        label = "No Strong Manipulation Signals"
        confidence = round(float(np.clip(0.68 + (0.36 - composite_anomaly) * 0.65 * snr, 0.62, 0.90)), 3)
        summary = (
            f"Cryptographic C2PA headers were stripped, but ELA residuals (score {ela_signal.score:.2f}) and "
            f"2D FFT radial decay (score {fft_signal.score:.2f}) stay consistent with natural camera capture."
        )

    return ForensicsOutcome(
        verdict=verdict,
        verdict_label=label,
        confidence=confidence,
        forensic_snr=round(snr, 3),
        summary_plain_english=summary,
        signals=signals,
        caveats=caveats,
        artifacts=ForensicArtifacts(
            original_preview_b64=original_preview_b64,
            ela_heatmap_b64=ela_heatmap_b64,
            fft_spectrum_b64=fft_spectrum_b64,
            radial_spectrum=radial_points,
            ela_hotspots=hotspots,
        ),
    )


def _decode_pcm_samples(frames: bytes, sampwidth: int, channels: int) -> np.ndarray:
    """Decode 8/16/24/32-bit PCM WAV frames into normalized mono float32 samples in [-1, 1]."""
    if sampwidth == 1:
        samples = (np.frombuffer(frames, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    elif sampwidth == 2:
        samples = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
    elif sampwidth == 3:
        raw_u8 = np.frombuffer(frames, dtype=np.uint8)
        usable = (len(raw_u8) // 3) * 3
        triplets = raw_u8[:usable].reshape(-1, 3).astype(np.int32)
        signed = triplets[:, 0] | (triplets[:, 1] << 8) | (triplets[:, 2] << 16)
        signed = np.where(signed & 0x800000, signed - 0x1000000, signed)
        samples = signed.astype(np.float32) / 8388608.0
    elif sampwidth == 4:
        samples = np.frombuffer(frames, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth * 8}-bit")

    if channels > 1:
        usable_ch = (len(samples) // channels) * channels
        samples = samples[:usable_ch].reshape(-1, channels).mean(axis=1)
    return samples


def analyze_audio_wav(raw_bytes: bytes, provenance: ProvenanceAssertion) -> tuple[ForensicsOutcome, dict[str, Any]]:
    """Phase 2 bridge: multi-cue acoustic analysis (spectral dynamics, room tone, HF cutoff) for PCM WAV."""
    with wave.open(io.BytesIO(raw_bytes), "rb") as wf:
        channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        framerate = wf.getframerate()
        nframes = wf.getnframes()
        frames = wf.readframes(nframes)

    duration_sec = round(nframes / max(framerate, 1), 3)
    samples = _decode_pcm_samples(frames, sampwidth, channels)
    if len(samples) < 128:
        raise ValueError("Audio clip contains too few samples to analyze.")

    rms = float(np.sqrt(np.mean(samples ** 2)))
    win = max(int(framerate * 0.025), 64)
    hop = max(win // 2, 32)
    flatness_vals: list[float] = []
    zcr_vals: list[float] = []
    frame_rms: list[float] = []
    spectra: list[np.ndarray] = []
    hf_ratios: list[float] = []

    for start in range(0, max(len(samples) - win, 1), hop):
        seg = samples[start : start + win]
        if len(seg) < 32:
            continue
        f_rms = float(np.sqrt(np.mean(seg ** 2)))
        frame_rms.append(f_rms)
        zcr_vals.append(float(np.mean(np.abs(np.diff(np.signbit(seg))))))
        spec = np.abs(np.fft.rfft(seg * np.hanning(len(seg)))) + 1e-9
        spectra.append(spec)
        geo_mean = float(np.exp(np.mean(np.log(spec))))
        arith_mean = float(np.mean(spec))
        flatness_vals.append(geo_mean / max(arith_mean, 1e-9))

        n_bins = len(spec)
        mid_band = float(np.mean(spec[max(1, int(n_bins * 0.08)) : max(2, int(n_bins * 0.45))]))
        hf_band = float(np.mean(spec[max(2, int(n_bins * 0.72)) :]))
        if f_rms > 0.015:
            hf_ratios.append(hf_band / max(mid_band, 1e-6))

    # Spectral flux across adjacent active frames
    flux_vals: list[float] = []
    for idx in range(1, len(spectra)):
        prev_s = spectra[idx - 1]
        cur_s = spectra[idx]
        denom = float(np.linalg.norm(prev_s) + np.linalg.norm(cur_s)) + 1e-9
        flux_vals.append(float(np.linalg.norm(cur_s - prev_s) / denom))

    avg_flatness = float(np.mean(flatness_vals)) if flatness_vals else 0.5
    zcr_std = float(np.std(zcr_vals)) if zcr_vals else 0.0
    flux_mean = float(np.mean(flux_vals)) if flux_vals else 0.0
    flux_std = float(np.std(flux_vals)) if flux_vals else 0.0
    avg_hf_ratio = float(np.mean(hf_ratios)) if hf_ratios else 0.05

    frame_rms_arr = np.array(frame_rms, dtype=np.float32) if frame_rms else np.array([0.0])
    silence_ratio = float(np.mean(frame_rms_arr < 0.006))

    # Room-tone silence floor variance (quietest 20% frames)
    q_count = max(1, int(len(frame_rms_arr) * 0.2))
    quiet_frames = np.sort(frame_rms_arr)[:q_count]
    quiet_floor_rms = float(np.mean(quiet_frames))
    quiet_floor_std = float(np.std(quiet_frames))

    # Downsampled waveform & spectrum bins for clean UI visualization
    waveform_bins = 72
    chunk = max(len(samples) // waveform_bins, 1)
    waveform = [
        round(float(np.max(np.abs(samples[i * chunk : (i + 1) * chunk]))), 3)
        for i in range(min(waveform_bins, max(len(samples) // chunk, 1)))
    ]

    full_spec = np.log1p(np.abs(np.fft.rfft(samples[: min(len(samples), framerate * 4)])))
    spec_chunk = max(len(full_spec) // 36, 1)
    spec_bins = [
        round(float(np.mean(full_spec[i * spec_chunk : (i + 1) * spec_chunk])), 3)
        for i in range(min(36, max(len(full_spec) // spec_chunk, 1)))
    ]

    # Calibrated Voice Scores
    # 1) Spectral & pitch/flux cadence anomaly
    zcr_anom = max(0.0, (0.032 - zcr_std) / 0.032)
    flux_anom = max(0.0, (0.14 - flux_std) / 0.14)
    hf_cutoff_anom = max(0.0, (0.008 - avg_hf_ratio) / 0.008)
    spectral_score = float(np.clip(0.42 * zcr_anom + 0.36 * flux_anom + 0.22 * hf_cutoff_anom, 0.0, 1.0))

    # 2) Dead-digital silence / missing microphone room-tone anomaly
    dead_floor = max(0.0, (0.0008 - quiet_floor_rms) / 0.0008)
    flat_floor = max(0.0, (0.00035 - quiet_floor_std) / 0.00035)
    # Trigger strong room-tone suspicion when pauses exist (or low floor) AND they are digitally flat/zero
    room_tone_score = float(np.clip(0.55 * dead_floor + 0.45 * flat_floor, 0.0, 1.0))

    composite_voice_score = float(np.clip(0.60 * spectral_score + 0.40 * room_tone_score, 0.0, 1.0))
    snr = float(np.clip(0.42 + (rms * 2.8) - max(0.0, silence_ratio - 0.45) * 0.35, 0.18, 0.94))

    if duration_sec < 0.45 or rms < 0.006 or snr < 0.42:
        verdict: VerdictType = "INCONCLUSIVE"
        label = "Inconclusive (Short/Quiet Audio)"
        conf = 0.54
        summary = (
            f"Audio length ({duration_sec}s) or loudness (RMS {rms:.3f}) is too limited for a reliable voice check."
        )
        spec_status = "degraded"
        room_status = "degraded"
    elif composite_voice_score >= 0.52:
        verdict = "FORENSIC_ANOMALIES_DETECTED"
        label = "Acoustic Spectral Anomalies"
        conf = round(float(np.clip(0.65 + (composite_voice_score - 0.45) * 0.55, 0.66, 0.92)), 3)
        summary = (
            f"Voice scan flagged synthetic indicators (spectral regularity={spectral_score:.2f}, "
            f"room-tone flatness={room_tone_score:.2f}), consistent with AI voice synthesis or digital splicing."
        )
        spec_status = "anomalous" if spectral_score >= 0.48 else "elevated"
        room_status = "anomalous" if room_tone_score >= 0.52 else "clean"
    else:
        verdict = "LIKELY_AUTHENTIC_SIGNALS"
        label = "Natural Acoustic Variance"
        conf = round(float(np.clip(0.70 + (1.0 - composite_voice_score) * 0.18, 0.68, 0.90)), 3)
        summary = (
            f"Speech transitions (flux σ={flux_std:.3f}), zero-crossing variance (σ={zcr_std:.3f}), and "
            f"microphone room-tone floor look consistent with natural recorded speech across {duration_sec}s."
        )
        spec_status = "clean" if spectral_score < 0.38 else "elevated"
        room_status = "clean" if room_tone_score < 0.45 else "elevated"

    audio_signal = ForensicSignal(
        id="audio_spectral",
        name="Voice Pattern & Spectral Dynamics",
        score=round(spectral_score, 3),
        weight=0.60,
        status=spec_status,
        plain_english=summary,
        metrics={
            "sample_rate_hz": framerate,
            "channels": channels,
            "bit_depth": sampwidth * 8,
            "duration_sec": duration_sec,
            "zcr_std": round(zcr_std, 4),
            "spectral_flux_mean": round(flux_mean, 4),
            "spectral_flux_std": round(flux_std, 4),
            "spectral_flatness": round(avg_flatness, 4),
            "hf_to_mid_ratio": round(avg_hf_ratio, 4),
        },
    )
    room_signal = ForensicSignal(
        id="audio_room_tone",
        name="Microphone Room-Tone & Pause Check",
        score=round(room_tone_score, 3),
        weight=0.40,
        status=room_status,
        plain_english=(
            "Pauses show unnaturally flat digital silence with almost no ambient mic floor."
            if room_tone_score >= 0.52
            else "Quiet segments preserve natural ambient room-tone variation."
        ),
        metrics={
            "quiet_floor_rms": round(quiet_floor_rms, 5),
            "quiet_floor_std": round(quiet_floor_std, 5),
            "silence_ratio": round(silence_ratio, 3),
            "overall_rms": round(rms, 4),
        },
    )
    snr_signal = ForensicSignal(
        id="snr_calibration",
        name="Audio Clarity & Duration Guardrail",
        score=round(snr, 3),
        weight=0.0,
        status="clean" if snr >= 0.42 else "degraded",
        plain_english=f"Audio clarity score {snr:.2f} over {duration_sec}s ({framerate} Hz).",
        metrics={"snr": round(snr, 3), "duration_sec": duration_sec, "guardrail_triggered": snr < 0.42},
    )

    audio_preview_b64: str | None = None
    if len(raw_bytes) <= 1_800_000:
        audio_preview_b64 = "data:audio/wav;base64," + base64.b64encode(raw_bytes).decode("ascii")

    outcome = ForensicsOutcome(
        verdict=verdict,
        verdict_label=label,
        confidence=conf,
        forensic_snr=round(snr, 3),
        summary_plain_english=summary,
        signals=[audio_signal, room_signal, snr_signal],
        caveats=[
            "Voice check evaluates acoustic cadence, room tone, and frequency roll-off; background music or heavy phone compression can reduce certainty.",
        ],
        artifacts=ForensicArtifacts(
            audio_waveform=waveform,
            audio_spectrum_bins=spec_bins,
            audio_preview_b64=audio_preview_b64,
        ),
    )
    return outcome, {"duration_sec": duration_sec, "sample_rate": framerate}
