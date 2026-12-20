import React, { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileAudio,
  FileImage,
  FileKey2,
  Globe,
  Layers,
  Loader2,
  Mic,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Upload,
} from "lucide-react";
import { pramaanApi } from "../api/client";
import type {
  BatchVerificationItem,
  ForensicSignal,
  HttpTelemetryMeta,
  SpecimenDescriptor,
  VerificationResponse,
} from "../types/pramaan";
import {
  isAudioFile,
  normalizeAudioFileToWav,
  startLiveMicCapture,
  type LiveMicSession,
} from "../utils/audioTranscode";
import {
  FRIENDLY_VERDICT,
  getClarityLabel,
  getFriendlySignalInfo,
  getFriendlySpecimen,
  getFriendlyStage,
  getFriendlyVerdict,
} from "../utils/humanize";
import { ForensicLightbox } from "./ForensicLightbox";
import { PipelinePathPill, VERDICT_STYLES, VerdictBadge } from "./VerdictBadge";

interface VerifyStudioProps {
  specimens: SpecimenDescriptor[];
  activeResult: VerificationResponse | null;
  onResultChange: (res: VerificationResponse, meta: HttpTelemetryMeta) => void;
  onOpenTamperLab: (res: VerificationResponse) => void;
  onOpenApiConsoleWithResult: (res: VerificationResponse) => void;
}

const SIGNAL_STATUS_CLASS: Record<ForensicSignal["status"], string> = {
  clean: "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]",
  elevated: "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]",
  anomalous: "border-[#FECDD3] bg-[#FFF1F2] text-[#9F1239]",
  degraded: "border-[#FED7AA] bg-[#FFF7ED] text-[#9A3412]",
  bypassed: "border-[#E2DFD6] bg-[#F6F5F1] text-[#6B7280]",
};

export function VerifyStudio({
  specimens,
  activeResult,
  onResultChange,
  onOpenTamperLab,
  onOpenApiConsoleWithResult,
}: VerifyStudioProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [urlInput, setUrlInput] = useState("");
  const [forceRecompute, setForceRecompute] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [batchItems, setBatchItems] = useState<BatchVerificationItem[]>([]);
  const [expandedSignal, setExpandedSignal] = useState<string | null>(null);
  const [showTechnicalReceipt, setShowTechnicalReceipt] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [inlineVerifyState, setInlineVerifyState] = useState<string | null>(null);
  const [webhookStatus, setWebhookStatus] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [recSeconds, setRecSeconds] = useState(0);
  const micSessionRef = useRef<LiveMicSession | null>(null);
  const recTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (recTimerRef.current) window.clearInterval(recTimerRef.current);
      micSessionRef.current?.cancel();
    };
  }, []);

  useEffect(() => {
    setInlineVerifyState(null);
    setWebhookStatus(null);
    setExpandedSignal(null);
  }, [activeResult?.proof_card.claim.proof_id]);

  const handleCopy = async (key: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const runSpecimen = async (spec: SpecimenDescriptor) => {
    const friendly = getFriendlySpecimen(spec);
    setErrorMsg(null);
    setBatchItems([]);
    setLoadingLabel(`Checking "${friendly.title}"…`);
    try {
      const { data, telemetry } = await pramaanApi.verifySpecimen(spec.id, forceRecompute);
      onResultChange(data, telemetry);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not check this example.");
    } finally {
      setLoadingLabel(null);
    }
  };

  const prepareUploadFile = async (f: File): Promise<File> => {
    if (isAudioFile(f)) {
      return normalizeAudioFileToWav(f);
    }
    return f;
  };

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const rawFiles = Array.from(fileList);
    setErrorMsg(null);
    if (rawFiles.length === 1) {
      setBatchItems([]);
      setLoadingLabel(`Checking ${rawFiles[0].name}…`);
      try {
        const prepared = await prepareUploadFile(rawFiles[0]);
        const { data, telemetry } = await pramaanApi.verifyFile(prepared, forceRecompute);
        onResultChange(data, telemetry);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "File check failed.");
      } finally {
        setLoadingLabel(null);
      }
      return;
    }

    setLoadingLabel(`Checking ${Math.min(rawFiles.length, 8)} files…`);
    try {
      const preparedFiles = await Promise.all(
        rawFiles.slice(0, 8).map((f) => prepareUploadFile(f))
      );
      const { data, telemetry } = await pramaanApi.verifyBatch(preparedFiles, forceRecompute);
      setBatchItems(data.items);
      const firstValid = data.items.find((i) => i.ok && i.result)?.result;
      if (firstValid) {
        onResultChange(firstValid, telemetry);
      } else {
        setErrorMsg("Could not read any of the uploaded files.");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Batch check failed.");
    } finally {
      setLoadingLabel(null);
    }
  };

  const handleToggleRecording = async () => {
    if (isRecording && micSessionRef.current) {
      if (recTimerRef.current) {
        window.clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      setIsRecording(false);
      setMicLevel(0);
      setLoadingLabel("Analyzing voice recording…");
      try {
        const wavFile = await micSessionRef.current.stop();
        micSessionRef.current = null;
        const { data, telemetry } = await pramaanApi.verifyFile(wavFile, true);
        onResultChange(data, telemetry);
      } catch (err) {
        micSessionRef.current = null;
        setErrorMsg(
          err instanceof Error ? err.message : "Could not analyze voice recording."
        );
      } finally {
        setLoadingLabel(null);
      }
      return;
    }

    setErrorMsg(null);
    try {
      const session = await startLiveMicCapture((lvl) => setMicLevel(lvl));
      micSessionRef.current = session;
      setRecSeconds(0);
      setIsRecording(true);
      recTimerRef.current = window.setInterval(() => {
        setRecSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Microphone access was denied or unavailable. You can still upload a WAV/MP3/M4A audio file."
      );
    }
  };

  const handleUrlVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    setErrorMsg(null);
    setBatchItems([]);
    setLoadingLabel("Downloading and checking link…");
    try {
      const { data, telemetry } = await pramaanApi.verifyUrl(urlInput.trim(), forceRecompute);
      onResultChange(data, telemetry);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not check this link.");
    } finally {
      setLoadingLabel(null);
    }
  };

  const handleDownloadProof = () => {
    if (!activeResult) return;
    const blob = new Blob([JSON.stringify(activeResult.proof_card, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeResult.proof_card.claim.proof_id}.pramaan.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleInlineSignatureCheck = async () => {
    if (!activeResult) return;
    setInlineVerifyState("Checking receipt seal…");
    try {
      const { data } = await pramaanApi.verifyProofSignature({
        proof_card: activeResult.proof_card,
      });
      setInlineVerifyState(
        data.valid
          ? "Authentic — This receipt has not been altered."
          : `Warning: ${data.reason}`
      );
    } catch (err) {
      setInlineVerifyState(err instanceof Error ? err.message : "Check failed");
    }
  };

  const handleQuickWebhook = async () => {
    if (!activeResult) return;
    setWebhookStatus("Sending test alert…");
    try {
      const { data } = await pramaanApi.dispatchTestWebhook({
        proof_id: activeResult.proof_card.claim.proof_id,
      });
      setWebhookStatus(
        `Sent to test sink (HTTP ${data.status_code} · Verified in ${data.latency_ms} ms)`
      );
    } catch (err) {
      setWebhookStatus(err instanceof Error ? err.message : "Send failed");
    }
  };

  const claim = activeResult?.proof_card.claim;
  const sig = activeResult?.proof_card.signature;
  const verdictVisual = claim ? VERDICT_STYLES[claim.verdict] : null;
  const friendlyVerdict = claim
    ? getFriendlyVerdict(claim.verdict, claim.asset.modality)
    : null;

  return (
    <div className="space-y-5">
      {/* Compact Plain-English Orientation Banner */}
      <div className="rounded-xl border border-[#E2DFD6] bg-white px-5 py-3.5 shadow-[0_1px_2px_rgba(20,22,25,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-2xl">
            <h1 className="text-sm font-semibold text-[#141619]">
              Check whether a photo or voice clip is real, edited, or AI-generated
            </h1>
            <p className="mt-0.5 text-xs text-[#525866]">
              Upload a file on the left, paste an image link, or click a sample below to see how
              Pramaan inspects origin stamps, highlights edits, and creates a shareable proof receipt.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-[#334155]">
            <span className="rounded-full border border-[#E2DFD6] bg-[#FAF9F6] px-2.5 py-1">
              1. Add photo or audio
            </span>
            <span className="text-[#9CA3AF]">→</span>
            <span className="rounded-full border border-[#E2DFD6] bg-[#FAF9F6] px-2.5 py-1">
              2. Origin &amp; pixel scan
            </span>
            <span className="text-[#9CA3AF]">→</span>
            <span className="rounded-full border border-[#E2DFD6] bg-[#FAF9F6] px-2.5 py-1">
              3. Shareable Proof Card
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[372px_minmax(0,1fr)]">
        {/* LEFT RAIL: UPLOAD + SAMPLE EXAMPLES + CHECK STEPS */}
        <aside className="space-y-5">
          {/* Step 1: Upload */}
          <section className="rounded-xl border border-[#E2DFD6] bg-white p-4 shadow-[0_1px_2px_rgba(20,22,25,0.04)]">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[#0F766E]">
                  Step 1
                </span>
                <h2 className="text-sm font-semibold text-[#141619]">
                  Upload a File or Paste Link
                </h2>
              </div>
              <label
                className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-[#525866]"
                title="Re-run the full scan even if this exact file was checked before"
              >
                <input
                  type="checkbox"
                  checked={forceRecompute}
                  onChange={(e) => setForceRecompute(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-[#D4D0C5] accent-[#141619]"
                />
                Fresh scan
              </label>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,audio/*,.wav,.mp3,.m4a,.ogg,.webm,.aac,.flac"
              onChange={(e) => handleFiles(e.target.files)}
              className="hidden"
            />

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleFiles(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click();
              }}
              className={`group flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-4 py-6 text-center transition ${
                isDragging
                  ? "border-[#0F766E] bg-[#F0FDF9]"
                  : "border-[#D5D1C7] bg-[#FAF9F6] hover:border-[#141619] hover:bg-[#F5F3EE]"
              }`}
            >
              <div className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-full border border-[#E2DFD6] bg-white text-[#141619] shadow-xs transition group-hover:scale-105">
                {loadingLabel ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#0F766E]" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
              </div>
              <p className="text-xs font-semibold text-[#141619]">
                {loadingLabel || "Drop a photo or voice recording here"}
              </p>
              <p className="mt-1 text-[11px] text-[#6B7280]">
                PNG, JPG, WebP, or Audio (WAV/MP3/M4A/OGG) · Auto-deleted after scan
              </p>
            </div>

            <div className="mt-2.5 space-y-2">
              <button
                type="button"
                disabled={Boolean(loadingLabel)}
                onClick={handleToggleRecording}
                className={`inline-flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                  isRecording
                    ? "border-[#E11D48] bg-[#FFF1F2] text-[#9F1239]"
                    : "border-[#D4D0C5] bg-[#FAF9F6] text-[#141619] hover:border-[#141619] hover:bg-white"
                }`}
              >
                {isRecording ? (
                  <>
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span>
                      Stop &amp; Check ({Math.floor(recSeconds / 60)}:
                      {String(recSeconds % 60).padStart(2, "0")})
                    </span>
                  </>
                ) : (
                  <>
                    <Mic className="h-3.5 w-3.5 text-[#0F766E]" />
                    <span>Record Voice Clip (Mic)</span>
                  </>
                )}
              </button>

              {isRecording && (
                <div className="rounded-lg border border-[#FECDD3] bg-[#FFF8F8] px-3 py-2">
                  <div className="flex items-center justify-between text-[11px] font-medium text-[#9F1239]">
                    <span>Listening to microphone… speak clearly</span>
                    <span>{micLevel > 0.08 ? "Voice detected" : "Too quiet / silent"}</span>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[#FFE4E6]">
                    <div
                      className={`h-full rounded-full transition-all duration-75 ${
                        micLevel > 0.08 ? "bg-[#059669]" : "bg-[#E11D48]"
                      }`}
                      style={{ width: `${Math.max(4, Math.round(micLevel * 100))}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            <form onSubmit={handleUrlVerify} className="mt-3 flex gap-1.5">
              <div className="relative flex-1">
                <Globe className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#7A808E]" />
                <input
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="Or paste an image link (https://...)"
                  className="w-full rounded-lg border border-[#E2DFD6] bg-[#FAF9F6] py-1.5 pr-2.5 pl-8 text-xs text-[#141619] placeholder:text-[#9CA3AF] focus:border-[#141619] focus:bg-white focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={!urlInput.trim() || Boolean(loadingLabel)}
                className="rounded-lg bg-[#141619] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#2A2E35] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Check
              </button>
            </form>

            {errorMsg && (
              <div className="mt-3 rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-xs text-[#9F1239]">
                {errorMsg}
              </div>
            )}

            {batchItems.length > 0 && (
              <div className="mt-3 space-y-1 border-t border-[#ECE9E0] pt-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#525866]">
                  <Layers className="h-3.5 w-3.5" />
                  Uploaded Batch ({batchItems.length} files — click one to view)
                </div>
                <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                  {batchItems.map((item, idx) => {
                    const isCurrent =
                      item.result &&
                      activeResult &&
                      item.result.proof_card.claim.proof_id ===
                        activeResult.proof_card.claim.proof_id;
                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={!item.ok || !item.result}
                        onClick={() => {
                          if (item.result) {
                            onResultChange(item.result, {
                              method: "POST",
                              url: "/api/v1/verify/batch",
                              status: 200,
                              requestId: item.result.request_id,
                              responseTimeMs: String(item.result.timings_ms.total),
                              rateLimitRemaining: "active",
                              timestamp: new Date().toISOString(),
                            });
                          }
                        }}
                        className={`flex w-full items-center justify-between rounded-md border px-2.5 py-1.5 text-left text-[11px] transition ${
                          isCurrent
                            ? "border-[#141619] bg-[#F6F5F1] font-semibold"
                            : "border-[#E8E5DC] bg-white hover:bg-[#FAF9F6]"
                        }`}
                      >
                        <span className="truncate pr-2">{item.filename}</span>
                        <span className="text-[10px] font-semibold text-[#525866]">
                          {item.ok && item.result
                            ? FRIENDLY_VERDICT[item.result.proof_card.claim.verdict].badge
                            : "Error"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Step 2: Ready-Made Test Samples */}
          <section className="rounded-xl border border-[#E2DFD6] bg-white p-4 shadow-[0_1px_2px_rgba(20,22,25,0.04)]">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[#B45309]">
                  No file handy?
                </span>
                <h2 className="text-sm font-semibold text-[#141619]">
                  Try a Ready-Made Example
                </h2>
              </div>
              <Sparkles className="h-4 w-4 text-[#B45309]" />
            </div>

            <div className="space-y-2">
              {specimens.map((spec) => {
                const friendly = getFriendlySpecimen(spec);
                const isSelected =
                  activeResult?.proof_card.claim.asset.filename.includes(
                    spec.id.split("-")[0]
                  ) && !loadingLabel;
                return (
                  <button
                    key={spec.id}
                    type="button"
                    disabled={Boolean(loadingLabel)}
                    onClick={() => runSpecimen(spec)}
                    className={`group flex w-full items-start gap-2.5 rounded-lg border p-2.5 text-left transition ${
                      isSelected
                        ? "border-[#141619] bg-[#F7F6F2]"
                        : "border-[#EAE7DF] bg-[#FCFBF9] hover:border-[#BDB8AA] hover:bg-white"
                    }`}
                  >
                    <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#E2DFD6] bg-white text-[#374151]">
                      {spec.modality === "audio" ? (
                        <FileAudio className="h-3.5 w-3.5" />
                      ) : (
                        <FileImage className="h-3.5 w-3.5" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-xs font-semibold text-[#141619]">
                          {friendly.title}
                        </span>
                        <span className="shrink-0 rounded border border-[#E2DFD6] bg-white px-1.5 py-0.5 text-[9px] font-semibold text-[#525866]">
                          {friendly.tag}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-[#6B7280]">
                        {friendly.subtitle}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* How This File Was Checked */}
          {activeResult && (
            <section className="rounded-xl border border-[#E2DFD6] bg-white p-4 shadow-[0_1px_2px_rgba(20,22,25,0.04)]">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-[#525866]">
                  How This File Was Checked
                </h2>
                <span className="font-mono text-[11px] font-semibold text-[#141619] tabular-nums">
                  {(activeResult.timings_ms.total / 1000).toFixed(2)}s
                </span>
              </div>

              <div className="space-y-2.5">
                {activeResult.stages.map((st, idx) => {
                  const friendly = getFriendlyStage(st);
                  return (
                    <div
                      key={st.stage}
                      className="flex items-start gap-2.5 rounded-lg border border-[#ECEAE2] bg-[#FAF9F6] px-3 py-2"
                    >
                      <span
                        className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                          st.status === "completed"
                            ? "bg-[#059669]"
                            : st.status === "bypassed"
                            ? "bg-[#9CA3AF]"
                            : "bg-[#D97706]"
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between text-xs font-semibold text-[#141619]">
                          <span>
                            {idx + 1}. {friendly.title}
                          </span>
                          <span className="font-mono text-[10px] text-[#6B7280] tabular-nums">
                            {st.duration_ms.toFixed(0)} ms
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] leading-snug text-[#6B7280]">
                          {friendly.summary}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </aside>

        {/* RIGHT STAGE: PLAIN-ENGLISH VERDICT + VISUAL INSPECTOR + SHAREABLE RECEIPT */}
        <div className="min-w-0 space-y-5">
          {loadingLabel && (
            <div className="flex items-center gap-3 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-xs font-semibold text-[#065F46] shadow-xs">
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              <span>{loadingLabel} Updating report automatically…</span>
            </div>
          )}
          {!activeResult || !claim || !sig || !verdictVisual || !friendlyVerdict ? (
            <div className="rounded-xl border border-[#E2DFD6] bg-white p-8 shadow-[0_1px_2px_rgba(20,22,25,0.04)]">
              <div className="max-w-2xl">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-1 text-[11px] font-semibold text-[#065F46]">
                  READY TO CHECK MEDIA
                </span>
                <h2 className="mt-4 font-serif text-4xl leading-tight tracking-tight text-[#141619] sm:text-5xl">
                  Know if a photo or voice clip is authentic before you trust or share it.
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-[#525866]">
                  When someone forwards an image or invoice over WhatsApp or social media, hidden
                  camera tags get stripped away. Pramaan checks for an original camera seal first,
                  scans pixels for editing or AI artifacts if tags are missing, and tells you clearly
                  when an image is too blurry to call.
                </p>

                <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {[
                    {
                      n: "Step 1",
                      t: "Camera Seal Check",
                      d: "Looks for tamper-proof C2PA camera or AI creator tags.",
                    },
                    {
                      n: "Step 2",
                      t: "Edit & AI Pattern Scan",
                      d: "Highlights pasted patches and AI grid patterns when tags were stripped.",
                    },
                    {
                      n: "Step 3",
                      t: "Shareable Proof Receipt",
                      d: "Gives you a signed Proof Card anyone can verify without seeing your file.",
                    },
                  ].map((box) => (
                    <div
                      key={box.n}
                      className="rounded-lg border border-[#E7E4DC] bg-[#FAF9F6] p-3.5"
                    >
                      <div className="text-[11px] font-semibold text-[#0F766E]">{box.n}</div>
                      <div className="mt-1 text-xs font-semibold text-[#141619]">{box.t}</div>
                      <div className="mt-1 text-[11px] leading-relaxed text-[#6B7280]">
                        {box.d}
                      </div>
                    </div>
                  ))}
                </div>

                {specimens.length > 0 && (
                  <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-[#ECE9E0] pt-5">
                    <span className="mr-1 text-xs font-medium text-[#525866]">
                      Click a sample to see it in action:
                    </span>
                    {specimens.slice(0, 3).map((spec) => {
                      const friendly = getFriendlySpecimen(spec);
                      return (
                        <button
                          key={spec.id}
                          type="button"
                          onClick={() => runSpecimen(spec)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D0C5] bg-white px-3 py-1.5 text-xs font-semibold text-[#141619] transition hover:border-[#141619] hover:bg-[#FAF9F6]"
                        >
                          <span>{friendly.title}</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Plain-English Verdict Summary Card */}
              <section className="rounded-xl border border-[#E2DFD6] bg-white p-5 shadow-[0_1px_2px_rgba(20,22,25,0.04)] sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <VerdictBadge verdict={claim.verdict} label={friendlyVerdict.badge} />
                      <PipelinePathPill
                        path={claim.pipeline_path}
                        cacheHit={activeResult.cache_hit}
                      />
                      <span className="text-xs text-[#6B7280]">
                        {claim.asset.filename} · {(claim.asset.byte_size / 1024).toFixed(1)} KB
                      </span>
                    </div>
                    <h2 className="font-serif text-3xl leading-tight tracking-tight text-[#141619] sm:text-4xl">
                      {friendlyVerdict.headline}
                    </h2>
                    <p className="max-w-3xl text-sm leading-relaxed text-[#4B5563]">
                      {friendlyVerdict.guidance}
                    </p>
                  </div>

                  {/* Two Simple Gauges */}
                  <div className="grid min-w-[240px] grid-cols-2 gap-3 rounded-lg border border-[#E8E5DC] bg-[#FAF9F6] p-3">
                    <div>
                      <div className="text-[11px] font-medium text-[#6B7280]">Certainty</div>
                      <div className="mt-0.5 font-mono text-xl font-semibold text-[#141619] tabular-nums">
                        {(claim.confidence * 100).toFixed(0)}%
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E2DFD6]">
                        <div
                          className={`h-full rounded-full ${verdictVisual.bar}`}
                          style={{ width: `${Math.round(claim.confidence * 100)}%` }}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] font-medium text-[#6B7280]">File Clarity</div>
                      <div className="mt-0.5 text-sm font-semibold text-[#141619] tabular-nums">
                        {getClarityLabel(claim.forensic_snr)}
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E2DFD6]">
                        <div
                          className={`h-full rounded-full ${
                            claim.forensic_snr < 0.42 ? "bg-[#D97706]" : "bg-[#0F766E]"
                          }`}
                          style={{ width: `${Math.round(claim.forensic_snr * 100)}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Quick Summary Strip */}
                <div className="mt-4 grid grid-cols-1 gap-2.5 border-t border-[#ECEAE2] pt-4 text-xs sm:grid-cols-3">
                  <div className="rounded-lg border border-[#ECEAE2] bg-[#FAF9F6] px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-[#7A808E]">
                      Camera Origin Seal
                    </div>
                    <div className="mt-0.5 font-medium text-[#141619]">
                      {claim.provenance.status === "valid"
                        ? `Verified (${claim.provenance.signer || "Official Camera"})`
                        : claim.provenance.status === "disclosed_ai"
                        ? `AI Tool Disclosed (${claim.provenance.claim_generator || "AI"})`
                        : claim.provenance.status === "tampered"
                        ? "Broken / Modified After Signing"
                        : "Missing (Stripped or Never Added)"}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#ECEAE2] bg-[#FAF9F6] px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-[#7A808E]">
                      Safety Check
                    </div>
                    <div className="mt-0.5 font-medium text-[#141619]">
                      {claim.verdict === "INCONCLUSIVE"
                        ? "Guess withheld — quality too low"
                        : "Multi-layer verification complete"}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#ECEAE2] bg-[#FAF9F6] px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-[#7A808E]">
                      Privacy Protection
                    </div>
                    <div className="mt-0.5 font-medium text-[#065F46]">
                      Original file deleted · Only receipt saved
                    </div>
                  </div>
                </div>
              </section>

              {/* Visual Inspector */}
              <ForensicLightbox
                key={claim.proof_id}
                asset={claim.asset}
                artifacts={activeResult.artifacts}
              />

              {/* Why We Reached This Verdict + Shareable Proof Receipt */}
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
                {/* Signals Breakdown */}
                <section className="rounded-xl border border-[#E2DFD6] bg-white p-5 shadow-[0_1px_2px_rgba(20,22,25,0.04)]">
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-[#7A808E]">
                        What We Checked
                      </span>
                      <h3 className="text-base font-semibold text-[#141619]">
                        Why We Reached This Result
                      </h3>
                    </div>
                    <span className="text-xs text-[#6B7280]">
                      {claim.signals.length} checks run
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {claim.signals.map((sigItem) => {
                      const isOpen = expandedSignal === sigItem.id;
                      const info = getFriendlySignalInfo(sigItem, claim.asset.modality);
                      return (
                        <div
                          key={sigItem.id}
                          className="rounded-lg border border-[#E7E4DC] bg-[#FCFBF9]"
                        >
                          <button
                            type="button"
                            onClick={() => setExpandedSignal(isOpen ? null : sigItem.id)}
                            className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-semibold text-[#141619]">
                                  {info.title}
                                </span>
                                <span
                                  className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
                                    SIGNAL_STATUS_CLASS[sigItem.status]
                                  }`}
                                >
                                  {info.statusLabel}
                                </span>
                              </div>
                              <p className="mt-1 text-xs leading-relaxed text-[#525866]">
                                {info.explanation}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-[#6B7280]">
                              <span className="hidden sm:inline">
                                {isOpen ? "Hide numbers" : "Details"}
                              </span>
                              {isOpen ? (
                                <ChevronUp className="h-4 w-4 text-[#7A808E]" />
                              ) : (
                                <ChevronDown className="h-4 w-4 text-[#7A808E]" />
                              )}
                            </div>
                          </button>

                          {isOpen && (
                            <div className="grid grid-cols-2 gap-2 border-t border-[#ECEAE2] bg-white px-3.5 py-2.5 font-mono text-[11px] sm:grid-cols-3">
                              <div className="rounded bg-[#F6F5F1] px-2 py-1">
                                <div className="text-[9px] uppercase text-[#7A808E]">
                                  Signal Score
                                </div>
                                <div className="font-medium text-[#141619]">
                                  {sigItem.score.toFixed(2)} (w={sigItem.weight.toFixed(2)})
                                </div>
                              </div>
                              {Object.entries(sigItem.metrics).map(([k, v]) => (
                                <div key={k} className="rounded bg-[#F6F5F1] px-2 py-1">
                                  <div className="truncate text-[9px] uppercase text-[#7A808E]">
                                    {k.replace(/_/g, " ")}
                                  </div>
                                  <div className="truncate font-medium text-[#141619]">
                                    {String(v)}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-4 rounded-lg border border-[#ECEAE2] bg-[#FAF9F6] px-3.5 py-2.5">
                    <div className="text-[11px] font-semibold text-[#525866]">
                      Important Limitations to Keep in Mind
                    </div>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-[#525866]">
                      <li>
                        Heavily compressed photos, screenshots, or filters can hide subtle clues.
                      </li>
                      <li>
                        No automated scan without an original camera seal is 100% infallible—use
                        highlighted areas as visual evidence alongside context.
                      </li>
                    </ul>
                  </div>
                </section>

                {/* Shareable Proof Receipt Card */}
                <section className="flex flex-col justify-between rounded-xl border border-[#141619] bg-[#FFFFFF] p-5 shadow-[0_2px_8px_rgba(20,22,25,0.06)]">
                  <div>
                    <div className="flex items-start justify-between gap-2 border-b border-[#ECEAE2] pb-3">
                      <div>
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F766E]">
                          <FileKey2 className="h-3.5 w-3.5" />
                          Shareable Proof Receipt
                        </span>
                        <h3 className="mt-0.5 font-mono text-sm font-semibold text-[#141619]">
                          {claim.proof_id}
                        </h3>
                        <p className="mt-1 text-xs text-[#6B7280]">
                          Share this signed receipt so anyone can verify the result without needing
                          your original file.
                        </p>
                      </div>
                      <span className="shrink-0 rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-semibold text-[#065F46]">
                        Tamper-Proof
                      </span>
                    </div>

                    <dl className="mt-3 space-y-2.5 text-xs">
                      <div className="rounded-lg border border-[#E7E4DC] bg-[#FAF9F6] px-3 py-2">
                        <dt className="text-[10px] font-semibold uppercase tracking-wide text-[#7A808E]">
                          File Digital Barcode (Privacy-Safe)
                        </dt>
                        <dd className="mt-1 flex items-center justify-between gap-2 font-mono text-[11px] text-[#141619]">
                          <span title={claim.asset.sha256}>
                            {claim.asset.sha256.slice(0, 10)} •••• {claim.asset.sha256.slice(-8)}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy("sha", claim.asset.sha256)}
                            className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold text-[#0F766E] hover:bg-[#ECFDF5]"
                            title="Copy full SHA-256 barcode"
                          >
                            {copiedKey === "sha" ? (
                              <>
                                <Check className="h-3 w-3 text-[#059669]" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                Copy full ID
                              </>
                            )}
                          </button>
                        </dd>
                      </div>

                      <button
                        type="button"
                        onClick={() => setShowTechnicalReceipt((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#525866] hover:text-[#141619]"
                      >
                        {showTechnicalReceipt ? "Hide" : "Show"} cryptographic signature details
                        {showTechnicalReceipt ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {showTechnicalReceipt && (
                        <div className="space-y-2 rounded-lg border border-[#ECEAE2] bg-[#FAF9F6] p-2.5 font-mono text-[10px]">
                          <div>
                            <span className="text-[#7A808E]">Algorithm: </span>
                            <span className="text-[#141619]">{sig.algorithm}</span>
                          </div>
                          <div>
                            <span className="text-[#7A808E]">Authority Key ID: </span>
                            <span className="text-[#141619]">{sig.key_id}</span>
                          </div>
                          <div className="truncate">
                            <span className="text-[#7A808E]">Signature: </span>
                            <span className="text-[#525866]">{sig.signature_b64url}</span>
                          </div>
                        </div>
                      )}
                    </dl>
                  </div>

                  <div className="mt-4 space-y-2 border-t border-[#ECEAE2] pt-4">
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={handleInlineSignatureCheck}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#141619] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#2A2E35]"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Verify Receipt Seal
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadProof}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#D4D0C5] bg-white px-3 py-2 text-xs font-semibold text-[#141619] transition hover:border-[#141619]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Save Receipt
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          handleCopy(
                            "proof",
                            JSON.stringify(activeResult.proof_card, null, 2)
                          )
                        }
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E2DFD6] bg-[#FAF9F6] px-2.5 py-1.5 text-[11px] font-medium text-[#374151] transition hover:bg-white"
                      >
                        {copiedKey === "proof" ? (
                          <Check className="h-3 w-3 text-[#059669]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        {copiedKey === "proof" ? "Copied Receipt" : "Copy Receipt Text"}
                      </button>
                      <button
                        type="button"
                        onClick={handleQuickWebhook}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E2DFD6] bg-[#FAF9F6] px-2.5 py-1.5 text-[11px] font-medium text-[#374151] transition hover:bg-white"
                      >
                        <Send className="h-3 w-3" />
                        Send Test Alert
                      </button>
                    </div>

                    {(inlineVerifyState || webhookStatus) && (
                      <div className="rounded-md border border-[#E2DFD6] bg-[#FAF9F6] px-2.5 py-1.5 text-xs text-[#374151]">
                        {inlineVerifyState && <div>• {inlineVerifyState}</div>}
                        {webhookStatus && <div>• {webhookStatus}</div>}
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-1 text-[11px]">
                      <button
                        type="button"
                        onClick={() => onOpenTamperLab(activeResult)}
                        className="inline-flex items-center gap-1 font-semibold text-[#0F766E] hover:underline"
                      >
                        Test Receipt Tampering
                        <ArrowRight className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenApiConsoleWithResult(activeResult)}
                        className="inline-flex items-center gap-1 font-medium text-[#525866] hover:text-[#141619]"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Developer API
                      </button>
                    </div>
                  </div>
                </section>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
