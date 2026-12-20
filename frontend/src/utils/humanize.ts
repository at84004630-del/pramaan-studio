import type {
  ForensicSignal,
  MediaModality,
  PipelinePath,
  PipelineStageTrace,
  SpecimenDescriptor,
  VerdictType,
} from "../types/pramaan";

export interface FriendlySpecimenMeta {
  title: string;
  subtitle: string;
  tag: string;
}

export const FRIENDLY_SPECIMENS: Record<string, FriendlySpecimenMeta> = {
  "c2pa-photo-authentic": {
    title: "Real Camera Photo (Signed)",
    subtitle: "Original photo with an intact digital camera stamp",
    tag: "ORIGINAL",
  },
  "whatsapp-recompressed-real": {
    title: "WhatsApp-Forwarded Photo",
    subtitle: "Real photo compressed by chat (camera info stripped)",
    tag: "COMPRESSED",
  },
  "spliced-composite-tampered": {
    title: "Edited / Forged Invoice",
    subtitle: "Document with a fake payment amount pasted on",
    tag: "EDITED",
  },
  "low-snr-screenshot": {
    title: "Blurry / Tiny Screenshot",
    subtitle: "Too low quality to judge safely (honest 'Unsure')",
    tag: "TOO BLURRY",
  },
  "disclosed-ai-art-eu": {
    title: "Labeled AI Artwork",
    subtitle: "AI image carrying an official AI-created disclosure tag",
    tag: "AI LABELED",
  },
  "voice-memo-sample": {
    title: "Natural Voice Memo (WAV)",
    subtitle: "Real-style voice phrasing with natural mic room tone",
    tag: "VOICE REAL",
  },
  "cloned-voice-sample": {
    title: "Suspected AI Cloned Voice",
    subtitle: "Synthetic voice cadence with digital-zero pauses",
    tag: "VOICE CLONE",
  },
};

export function getFriendlySpecimen(spec: SpecimenDescriptor): FriendlySpecimenMeta {
  return (
    FRIENDLY_SPECIMENS[spec.id] || {
      title: spec.title,
      subtitle: spec.subtitle,
      tag: spec.scenario_tag,
    }
  );
}

export const FRIENDLY_VERDICT: Record<
  VerdictType,
  { headline: string; badge: string; guidance: string }
> = {
  AUTHENTIC_PROVENANCE: {
    headline: "Verified Real Camera Origin",
    badge: "VERIFIED ORIGINAL",
    guidance:
      "This photo carries an intact digital origin signature showing it has not been altered since it was captured.",
  },
  PROVENANCE_AI_DISCLOSED: {
    headline: "Confirmed AI-Generated Image",
    badge: "AI ORIGIN LABELED",
    guidance:
      "Embedded creator credentials state that this media was generated using AI tools.",
  },
  PROVENANCE_TAMPERED: {
    headline: "Origin Seal Broken (Edited)",
    badge: "SEAL BROKEN",
    guidance:
      "This file carried an origin signature, but pixels were modified afterward—breaking the digital seal.",
  },
  FORENSIC_ANOMALIES_DETECTED: {
    headline: "Signs of Editing Found",
    badge: "LIKELY EDITED",
    guidance:
      "No camera stamp was found, and pixel scans detected mismatched areas consistent with pasting or editing. Inspect the highlighted regions below.",
  },
  LIKELY_AUTHENTIC_SIGNALS: {
    headline: "Looks Natural (No Edits Found)",
    badge: "LOOKS NATURAL",
    guidance:
      "Camera metadata was stripped (typical after messaging apps or screenshots), and pixel/sound scans show normal natural patterns.",
  },
  INCONCLUSIVE: {
    headline: "Too Blurry or Uncertain to Decide",
    badge: "UNSURE · LOW CLARITY",
    guidance:
      "The file is too compressed, small, or borderline to reliably tell real from edited. Pramaan refuses to guess to avoid false accusations.",
  },
};

export function getFriendlyVerdict(
  verdict: VerdictType,
  modality: MediaModality = "image"
): { headline: string; badge: string; guidance: string } {
  if (modality === "audio") {
    if (verdict === "FORENSIC_ANOMALIES_DETECTED") {
      return {
        headline: "Possible AI or Altered Voice Detected",
        badge: "SYNTHETIC CUES FOUND",
        guidance:
          "Voice scans flagged artificial patterns—such as dead-silent digital pauses or overly uniform speech cadence—often seen in AI voice clones or spliced clips.",
      };
    }
    if (verdict === "LIKELY_AUTHENTIC_SIGNALS") {
      return {
        headline: "Voice Sounds Natural",
        badge: "NATURAL VOICE",
        guidance:
          "Speech rhythm, consonant transitions, and subtle background microphone tone look consistent with natural recorded human speech.",
      };
    }
    if (verdict === "INCONCLUSIVE") {
      return {
        headline: "Audio Too Short or Quiet to Decide",
        badge: "UNSURE · LOW AUDIO",
        guidance:
          "This recording is too short or too quiet for a safe voice check. Try a 2+ second clip with normal speaking volume.",
      };
    }
  }
  return FRIENDLY_VERDICT[verdict] || FRIENDLY_VERDICT.INCONCLUSIVE;
}

export function getFriendlySignalInfo(
  signal: ForensicSignal,
  modality: MediaModality = "image"
): {
  title: string;
  statusLabel: string;
  explanation: string;
} {
  const statusMap: Record<ForensicSignal["status"], string> = {
    clean: "Normal",
    elevated: "Slightly Unusual",
    anomalous: "Suspicious",
    degraded: "Low Quality",
    bypassed: "Skipped (Not Needed)",
  };

  switch (signal.id) {
    case "ela":
      return {
        title: "Edit & Paste Scan (Compression Check)",
        statusLabel: statusMap[signal.status],
        explanation:
          signal.status === "bypassed"
            ? "Skipped because a valid digital camera seal already proved the image is authentic."
            : signal.status === "anomalous"
            ? "Certain regions saved at a different quality level than the background—often happens when text, badges, or faces are pasted in."
            : signal.status === "elevated"
            ? "Moderate variation across areas of the image; could come from sharp edges or light retouching."
            : "Compression texture looks consistent across the entire photo, matching a single normal save.",
      };
    case "fft_spectral":
      return {
        title: "AI Pattern Scan (Texture Frequencies)",
        statusLabel: statusMap[signal.status],
        explanation:
          signal.status === "bypassed"
            ? "Skipped because a valid digital camera seal already proved the image is authentic."
            : signal.status === "anomalous"
            ? "Detected repeating microscopic texture spikes typical of AI image generators or heavy upscaling."
            : signal.status === "elevated"
            ? "Mild irregular texture patterns detected; may come from sharpening filters or synthetic edits."
            : "Natural detail transitions smoothly from coarse shapes to fine grain, matching normal camera optics.",
      };
    case "metadata_hygiene":
      return {
        title: "File Info & Camera Tags",
        statusLabel: statusMap[signal.status],
        explanation: signal.plain_english,
      };
    case "snr_calibration":
      return {
        title: modality === "audio" ? "Audio Clarity & Length Guardrail" : "Image Clarity Guardrail",
        statusLabel: statusMap[signal.status],
        explanation:
          signal.status === "degraded"
            ? modality === "audio"
              ? "Audio clip is too short or quiet for a reliable check, so Pramaan refuses to guess."
              : "Resolution or detail is too low for a reliable scan, so Pramaan avoids making a definitive fake/real claim."
            : modality === "audio"
            ? "Recording length and loudness are clear enough for voice pattern and room-tone checks."
            : "Image clarity is strong enough to run reliable pixel and texture checks.",
      };
    case "audio_spectral":
      return {
        title: "Voice Pattern & Pitch Dynamics",
        statusLabel: statusMap[signal.status],
        explanation:
          signal.status === "anomalous" || signal.status === "elevated"
            ? "Voice cadence and pitch transitions look unusually uniform compared to natural human speech."
            : "Speech transitions, consonant bursts, and pitch rhythm vary naturally over time.",
      };
    case "audio_room_tone":
      return {
        title: "Background Room-Tone Check",
        statusLabel: statusMap[signal.status],
        explanation:
          signal.status === "anomalous"
            ? "Pauses between words drop to flat digital zero with almost no natural microphone background noise—common in AI voice generators."
            : "Quiet pauses preserve subtle, natural microphone room-tone variation.",
      };
  }
}

export function getFriendlyStage(stage: PipelineStageTrace): {
  title: string;
  summary: string;
} {
  switch (stage.stage) {
    case "ingest":
      return {
        title: "Read & Fingerprint File",
        summary: stage.summary.includes("Matched existing")
          ? "Matched a previous check of this exact file (saved time)."
          : "Checked file type and computed a privacy-safe fingerprint.",
      };
    case "provenance":
      return {
        title: "Check Origin Stamp",
        summary: stage.summary.includes("deduplication cache")
          ? "Loaded saved origin check from previous scan."
          : stage.summary.includes("valid")
          ? "Found a valid digital camera certificate."
          : stage.summary.includes("disclosed")
          ? "Found an official AI-creator disclosure tag."
          : stage.summary.includes("tampered")
          ? "Origin certificate didn't match the image pixels."
          : "No camera certificate found (common after messaging apps).",
      };
    case "forensics":
      return {
        title: "Scan Pixels / Audio",
        summary: stage.summary.includes("deduplication cache")
          ? "Loaded saved pixel/audio scan results from previous check."
          : stage.status === "bypassed"
          ? "Skipped because origin stamp already confirmed authenticity."
          : "Scanned compression levels, texture patterns, and clarity.",
      };
    case "proof_card":
      return {
        title: "Lock Shareable Receipt",
        summary: "Created a tamper-proof Proof Card you can verify anytime.",
      };
  }
}

export function getFriendlyPathLabel(path: PipelinePath, cacheHit?: boolean): string {
  if (cacheHit || path === "CACHE_HIT") return "Instant Repeat Check";
  if (path === "FAST_PATH_PROVENANCE") return "Verified via Camera Stamp";
  if (path === "AUDIO_BASELINE") return "Audio Voice Check";
  return "Deep Pixel Scan";
}

export function getClarityLabel(snr: number): string {
  if (snr >= 0.72) return `High (${Math.round(snr * 100)}%)`;
  if (snr >= 0.42) return `Fair (${Math.round(snr * 100)}%)`;
  return `Too Blurry (${Math.round(snr * 100)}%)`;
}
