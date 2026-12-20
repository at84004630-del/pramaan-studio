import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertOctagon,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  FileImage,
  FileUp,
  Mic,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { pramaanApi } from "../api/client";
import type {
  HttpTelemetryMeta,
  LedgerEntrySummary,
  LedgerStats,
  ProofVerifyResult,
  SignedProofCard,
  VerificationResponse,
} from "../types/pramaan";
import { getFriendlyVerdict } from "../utils/humanize";
import { PramaanLogoMark } from "./PramaanLogo";
import { PipelinePathPill, VERDICT_STYLES, VerdictBadge } from "./VerdictBadge";

interface ProofLedgerViewProps {
  initialProofCard?: SignedProofCard | null;
  onInspectInStudio: (res: VerificationResponse, meta: HttpTelemetryMeta) => void;
  onDeletedProof?: (proofId: string) => void;
  onTelemetry: (meta: HttpTelemetryMeta) => void;
}

const VERDICT_FILTERS = [
  { id: "ALL", label: "All Results" },
  { id: "AUTHENTIC_PROVENANCE", label: "Verified Original" },
  { id: "LIKELY_AUTHENTIC_SIGNALS", label: "Natural" },
  { id: "FORENSIC_ANOMALIES_DETECTED", label: "Edited / AI Cues" },
  { id: "INCONCLUSIVE", label: "Unsure" },
  { id: "PROVENANCE_AI_DISCLOSED", label: "AI Labeled" },
];

function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function ProofLedgerView({
  initialProofCard,
  onInspectInStudio,
  onDeletedProof,
  onTelemetry,
}: ProofLedgerViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [entries, setEntries] = useState<LedgerEntrySummary[]>([]);
  const [stats, setStats] = useState<LedgerStats>({
    total: 0,
    authentic_or_natural: 0,
    flagged_or_tampered: 0,
    inconclusive: 0,
  });
  const [verdictFilter, setVerdictFilter] = useState("ALL");
  const [modalityFilter, setModalityFilter] = useState<"ALL" | "image" | "audio">("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [loadingList, setLoadingList] = useState(false);

  const [lookupInput, setLookupInput] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [labMode, setLabMode] = useState<"json" | "jwt">("json");
  const [originalCard, setOriginalCard] = useState<SignedProofCard | null>(
    initialProofCard || null
  );
  const [activeCard, setActiveCard] = useState<SignedProofCard | null>(
    initialProofCard || null
  );
  const [jsonDraft, setJsonDraft] = useState<string>(
    initialProofCard ? JSON.stringify(initialProofCard, null, 2) : ""
  );
  const [jwtDraft, setJwtDraft] = useState<string>(
    initialProofCard?.signature.jwt_token || ""
  );
  const [verifyResult, setVerifyResult] = useState<ProofVerifyResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [jwks, setJwks] = useState<Record<string, unknown> | null>(null);
  const [isTamperedSim, setIsTamperedSim] = useState(false);
  const [showDeveloperCode, setShowDeveloperCode] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [copiedFingerprint, setCopiedFingerprint] = useState(false);
  const [isDraggingReceipt, setIsDraggingReceipt] = useState(false);

  const onTelemetryRef = useRef(onTelemetry);
  onTelemetryRef.current = onTelemetry;

  const loadLedger = useCallback(async () => {
    setLoadingList(true);
    try {
      const { data, telemetry } = await pramaanApi.listProofs({
        verdict: verdictFilter,
        modality: modalityFilter,
        q: searchQuery || undefined,
        limit: 40,
      });
      setEntries(data.items);
      if (data.stats) setStats(data.stats);
      onTelemetryRef.current(telemetry);
    } catch {
      // Keep current list on transient error
    } finally {
      setLoadingList(false);
    }
  }, [verdictFilter, modalityFilter, searchQuery]);

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  useEffect(() => {
    pramaanApi.getJwks().then(({ data }) => setJwks(data)).catch(() => {});
  }, []);

  useEffect(() => {
    if (initialProofCard) {
      setOriginalCard(initialProofCard);
      setActiveCard(initialProofCard);
      setJsonDraft(JSON.stringify(initialProofCard, null, 2));
      setJwtDraft(initialProofCard.signature.jwt_token);
      setIsTamperedSim(false);
      setVerifyError(null);
      pramaanApi
        .verifyProofSignature({ proof_card: initialProofCard })
        .then(({ data }) => setVerifyResult(data))
        .catch(() => {});
    }
  }, [initialProofCard]);

  useEffect(() => {
    if (!activeCard && entries.length > 0) {
      selectEntry(entries[0].proof_id, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries.length]);

  const applySelectedCard = async (card: SignedProofCard) => {
    setOriginalCard(card);
    setActiveCard(card);
    setJsonDraft(JSON.stringify(card, null, 2));
    setJwtDraft(card.signature?.jwt_token || "");
    setIsTamperedSim(false);
    setVerifyError(null);
    const ver = await pramaanApi.verifyProofSignature({ proof_card: card });
    setVerifyResult(ver.data);
    onTelemetryRef.current(ver.telemetry);
  };

  const selectEntry = async (proofId: string, openInStudio = false) => {
    try {
      const { data, telemetry } = await pramaanApi.getProofById(proofId);
      onTelemetryRef.current(telemetry);
      if (openInStudio) {
        onInspectInStudio(data, telemetry);
        return;
      }
      await applySelectedCard(data.proof_card);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : "Could not load this receipt.");
    }
  };

  const handleDownloadCard = async (proofId: string) => {
    try {
      const card =
        activeCard?.claim.proof_id === proofId
          ? activeCard
          : (await pramaanApi.getProofById(proofId)).data.proof_card;
      const blob = new Blob([JSON.stringify(card, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${card.claim.proof_id}.pramaan.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  };

  const handleDeleteEntry = async (proofId: string) => {
    try {
      const { telemetry } = await pramaanApi.deleteProof(proofId);
      onTelemetryRef.current(telemetry);
      if (activeCard?.claim.proof_id === proofId) {
        setActiveCard(null);
        setOriginalCard(null);
        setJsonDraft("");
        setJwtDraft("");
        setVerifyResult(null);
      }
      onDeletedProof?.(proofId);
      await loadLedger();
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : "Could not delete receipt.");
    }
  };

  const handleReceiptFile = async (file: File | undefined) => {
    if (!file) return;
    setVerifyError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as SignedProofCard;
      setLabMode("json");
      await applySelectedCard(parsed);
    } catch {
      setVerifyResult(null);
      setVerifyError("That file is not a valid Pramaan receipt (.pramaan.json).");
    }
  };

  const handleLookupByCodeOrHash = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = lookupInput.trim();
    if (!val) return;
    setLookupLoading(true);
    setVerifyError(null);
    try {
      const res = val.startsWith("prm_")
        ? await pramaanApi.getProofById(val)
        : await pramaanApi.getProofByHash(val);
      onTelemetryRef.current(res.telemetry);
      await applySelectedCard(res.data.proof_card);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : "No receipt found for that ID or fingerprint.");
    } finally {
      setLookupLoading(false);
    }
  };

  const runVerification = async (overrideJson?: string, overrideJwt?: string) => {
    setVerifyError(null);
    try {
      if (labMode === "json") {
        const parsed = JSON.parse(overrideJson ?? jsonDraft) as SignedProofCard;
        setActiveCard(parsed);
        const { data, telemetry } = await pramaanApi.verifyProofSignature({
          proof_card: parsed,
        });
        setVerifyResult(data);
        onTelemetryRef.current(telemetry);
      } else {
        const token = (overrideJwt ?? jwtDraft).trim();
        const { data, telemetry } = await pramaanApi.verifyProofSignature({
          jwt_token: token,
        });
        setVerifyResult(data);
        onTelemetryRef.current(telemetry);
      }
    } catch (err) {
      setVerifyResult(null);
      setVerifyError(
        err instanceof Error ? err.message : "This receipt text is malformed or unreadable."
      );
    }
  };

  const handleSimulateTamper = async () => {
    if (!jsonDraft && !jwtDraft) return;
    setIsTamperedSim(true);
    if (labMode === "json") {
      try {
        const obj = JSON.parse(jsonDraft) as SignedProofCard;
        obj.claim.verdict =
          obj.claim.verdict === "AUTHENTIC_PROVENANCE"
            ? "FORENSIC_ANOMALIES_DETECTED"
            : "AUTHENTIC_PROVENANCE";
        obj.claim.confidence = obj.claim.confidence > 0.9 ? 0.42 : 0.99;
        const mutated = JSON.stringify(obj, null, 2);
        setJsonDraft(mutated);
        setActiveCard(obj);
        await runVerification(mutated);
      } catch {
        setVerifyError("Cannot demo edit on invalid receipt JSON.");
      }
    } else {
      const parts = jwtDraft.split(".");
      if (parts.length === 3) {
        const payload = parts[1];
        const flippedChar = payload[2] === "A" ? "B" : "A";
        const mutatedJwt = `${parts[0]}.${payload.slice(0, 2)}${flippedChar}${payload.slice(3)}.${parts[2]}`;
        setJwtDraft(mutatedJwt);
        await runVerification(undefined, mutatedJwt);
      }
    }
  };

  const handleRestoreAuthentic = async () => {
    if (!originalCard) return;
    setIsTamperedSim(false);
    const restoredJson = JSON.stringify(originalCard, null, 2);
    setJsonDraft(restoredJson);
    setJwtDraft(originalCard.signature.jwt_token);
    setActiveCard(originalCard);
    await runVerification(restoredJson, originalCard.signature.jwt_token);
  };

  const handleCopyShareSummary = async () => {
    if (!activeCard) return;
    const friendly = getFriendlyVerdict(
      activeCard.claim.verdict,
      activeCard.claim.asset.modality
    );
    const text = [
      `Pramaan Authenticity Receipt (${activeCard.claim.proof_id})`,
      `File: ${activeCard.claim.asset.filename}`,
      `Result: ${friendly.headline} (${Math.round(activeCard.claim.confidence * 100)}% certainty)`,
      `SHA-256: ${activeCard.claim.asset.sha256}`,
      `Checked: ${formatShortTime(activeCard.claim.issued_at)}`,
      `Seal Status: ${verifyResult?.valid ? "Verified Intact" : "Unverified / Altered"}`,
    ].join("\n");
    await navigator.clipboard.writeText(text);
    setCopiedSummary(true);
    setTimeout(() => setCopiedSummary(false), 1800);
  };

  const activeFriendly = activeCard
    ? getFriendlyVerdict(activeCard.claim.verdict, activeCard.claim.asset.modality)
    : null;
  const activeVerdictVisual = activeCard ? VERDICT_STYLES[activeCard.claim.verdict] : null;

  return (
    <div className="space-y-5">
      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Saved Receipts", val: stats.total, tone: "text-[#141619]" },
          {
            label: "Verified / Natural",
            val: stats.authentic_or_natural,
            tone: "text-[#065F46]",
          },
          {
            label: "Edited / AI Flagged",
            val: stats.flagged_or_tampered,
            tone: "text-[#9F1239]",
          },
          {
            label: "Unsure (Low Clarity)",
            val: stats.inconclusive,
            tone: "text-[#92400E]",
          },
        ].map((stat) => (
          <div
            key={stat.label}
            className="rounded-xl border border-[#E2DFD6] bg-white px-4 py-3 shadow-[0_1px_2px_rgba(20,22,25,0.03)]"
          >
            <div className="text-[11px] font-medium text-[#6B7280]">{stat.label}</div>
            <div className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${stat.tone}`}>
              {stat.val}
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.02fr)_minmax(0,0.98fr)]">
        {/* LEFT: SAVED RECEIPTS LIST */}
        <section className="rounded-xl border border-[#E2DFD6] bg-white p-5 shadow-[0_1px_2px_rgba(20,22,25,0.04)]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#ECEAE2] pb-4">
            <div>
              <h2 className="font-serif text-2xl text-[#141619]">Saved Receipts</h2>
              <p className="mt-0.5 text-xs text-[#6B7280]">
                Your past checks (original photos &amp; voice files were auto-deleted for privacy).
              </p>
            </div>
            <button
              type="button"
              onClick={loadLedger}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D0C5] bg-[#FAF9F6] px-3 py-1.5 text-xs font-semibold text-[#141619] hover:bg-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>

          <div className="mt-4 space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#7A808E]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by file name or receipt ID…"
                  className="w-full rounded-lg border border-[#E2DFD6] bg-[#FAF9F6] py-2 pr-3 pl-9 text-xs text-[#141619] placeholder:text-[#9CA3AF] focus:border-[#141619] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="inline-flex rounded-lg border border-[#E2DFD6] bg-[#FAF9F6] p-0.5 text-xs">
                {[
                  { id: "ALL" as const, label: "All" },
                  { id: "image" as const, label: "Photos" },
                  { id: "audio" as const, label: "Voice" },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setModalityFilter(m.id)}
                    className={`rounded-md px-2.5 py-1 font-semibold transition ${
                      modalityFilter === m.id
                        ? "bg-white text-[#141619] shadow-2xs"
                        : "text-[#525866] hover:text-[#141619]"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {VERDICT_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setVerdictFilter(f.id)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                    verdictFilter === f.id
                      ? "border-[#141619] bg-[#141619] text-white"
                      : "border-[#E2DFD6] bg-[#FAF9F6] text-[#525866] hover:border-[#BDB8AA]"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 max-h-[560px] space-y-2.5 overflow-y-auto pr-1">
            {entries.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#D5D1C7] bg-[#FAF9F6] p-8 text-center text-xs text-[#6B7280]">
                No saved receipts match this filter. Check a photo or voice clip on{" "}
                <strong>Check Media</strong> first.
              </div>
            ) : (
              entries.map((entry) => {
                const isSelected = activeCard?.claim.proof_id === entry.proof_id;
                return (
                  <div
                    key={entry.proof_id}
                    className={`group rounded-xl border p-3.5 transition ${
                      isSelected
                        ? "border-[#141619] bg-[#F6F5F1] shadow-2xs"
                        : "border-[#E7E4DC] bg-[#FCFBF9] hover:border-[#BDB8AA] hover:bg-white"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E2DFD6] bg-white text-[#374151]">
                        {entry.modality === "audio" ? (
                          <Mic className="h-4 w-4 text-[#4F46E5]" />
                        ) : (
                          <FileImage className="h-4 w-4 text-[#0F766E]" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold text-[#141619]">
                            {entry.filename}
                          </span>
                          <span className="text-[11px] text-[#6B7280]">
                            {formatShortTime(entry.issued_at)}
                          </span>
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <VerdictBadge verdict={entry.verdict} modality={entry.modality} />
                          <PipelinePathPill path={entry.pipeline_path} />
                          <span className="font-mono text-[10px] font-semibold text-[#525866]">
                            {Math.round(entry.confidence * 100)}% certainty
                          </span>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#ECEAE2] pt-2.5">
                          <span className="font-mono text-[10px] text-[#7A808E]">
                            {entry.proof_id}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => selectEntry(entry.proof_id, false)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#D4D0C5] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#141619] hover:border-[#141619]"
                            >
                              <ShieldCheck className="h-3 w-3 text-[#0F766E]" />
                              Certificate
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadCard(entry.proof_id)}
                              title="Download Receipt (.pramaan.json)"
                              className="inline-flex items-center gap-1 rounded-md border border-[#D4D0C5] bg-white px-2 py-1 text-[11px] font-medium text-[#374151] hover:border-[#141619]"
                            >
                              <Download className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => selectEntry(entry.proof_id, true)}
                              className="inline-flex items-center gap-1 rounded-md bg-[#141619] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#2A2E35]"
                            >
                              <Eye className="h-3 w-3" />
                              Open Report
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteEntry(entry.proof_id)}
                              title="Remove saved receipt"
                              aria-label={`Delete receipt ${entry.proof_id}`}
                              className="inline-flex items-center rounded-md border border-transparent p-1 text-[#7A808E] hover:border-[#FECDD3] hover:bg-[#FFF1F2] hover:text-[#9F1239]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* RIGHT: OFFICIAL CERTIFICATE + EXTERNAL RECEIPT LOOKUP & DROPZONE */}
        <section className="space-y-4">
          {/* Quick Lookup or Upload Receipt from Someone Else */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingReceipt(true);
            }}
            onDragLeave={() => setIsDraggingReceipt(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingReceipt(false);
              handleReceiptFile(e.dataTransfer.files?.[0]);
            }}
            className={`rounded-xl border bg-white p-4 shadow-[0_1px_2px_rgba(20,22,25,0.04)] transition ${
              isDraggingReceipt ? "border-[#0F766E] bg-[#F0FDF9]" : "border-[#E2DFD6]"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[#525866]">
                  Check a Receipt Someone Sent You
                </h3>
                <p className="mt-0.5 text-xs text-[#6B7280]">
                  Paste a Receipt ID (<code>prm_…</code>), file fingerprint, or upload/drop a{" "}
                  <code>.pramaan.json</code> file.
                </p>
              </div>
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.pramaan.json,application/json"
                  onChange={(e) => {
                    handleReceiptFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4D0C5] bg-[#FAF9F6] px-3 py-1.5 text-xs font-semibold text-[#141619] hover:border-[#141619] hover:bg-white"
                >
                  <FileUp className="h-3.5 w-3.5 text-[#0F766E]" />
                  Upload Receipt File
                </button>
              </div>
            </div>

            <form onSubmit={handleLookupByCodeOrHash} className="mt-3 flex gap-2">
              <input
                type="text"
                value={lookupInput}
                onChange={(e) => setLookupInput(e.target.value)}
                placeholder="Enter Receipt ID (e.g. prm_20261220_...) or SHA-256 fingerprint"
                className="flex-1 rounded-lg border border-[#E2DFD6] bg-[#FAF9F6] px-3 py-1.5 font-mono text-xs text-[#141619] placeholder:text-[#9CA3AF] focus:border-[#141619] focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={!lookupInput.trim() || lookupLoading}
                className="rounded-lg bg-[#141619] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#2A2E35] disabled:opacity-45"
              >
                {lookupLoading ? "Finding…" : "Look Up"}
              </button>
            </form>
          </div>

          {/* Official Pramaan Certificate Card */}
          <div className="rounded-2xl border border-[#DDD9CE] bg-white p-4 shadow-[0_4px_16px_rgba(20,22,25,0.05)] sm:p-5">
            {activeCard && activeFriendly && activeVerdictVisual ? (
              <div className="overflow-hidden rounded-xl border border-[#E5E2D9] bg-[#FCFBF8]">
                {/* Top Status Accent Strip */}
                <div
                  className={`h-1.5 w-full ${
                    verifyResult
                      ? verifyResult.valid
                        ? "bg-[#0D7A5F]"
                        : "bg-[#C81E3A]"
                      : activeVerdictVisual.bar
                  }`}
                />

                <div className="p-5">
                  {/* Certificate Top Seal */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAE7DE] pb-4">
                    <div className="flex items-center gap-3">
                      <PramaanLogoMark className="h-10 w-10 shrink-0" />
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-widest text-[#0F766E]">
                          Pramaan Authenticity Certificate
                        </div>
                        <div className="mt-0.5 text-xs font-medium text-[#525866]">
                          Receipt{" "}
                          <span className="font-mono text-[#141619]">
                            {activeCard.claim.proof_id}
                          </span>
                        </div>
                      </div>
                    </div>

                    {verifyResult && (
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold ${
                          verifyResult.valid
                            ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                            : "border-[#FECDD3] bg-[#FFF1F2] text-[#9F1239]"
                        }`}
                      >
                        {verifyResult.valid ? (
                          <>
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Verified Genuine
                          </>
                        ) : (
                          <>
                            <ShieldAlert className="h-3.5 w-3.5" />
                            Altered / Fake Seal
                          </>
                        )}
                      </span>
                    )}
                  </div>

                  {/* Main Verdict Highlight */}
                  <div className="mt-4">
                    <h3 className="font-serif text-[28px] leading-tight text-[#141619]">
                      {activeFriendly.headline}
                    </h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#525866]">
                      {activeFriendly.guidance}
                    </p>
                  </div>

                  {/* Clean Visual Summary Cards (No Hex Wall) */}
                  <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <div className="rounded-xl border border-[#E7E4DC] bg-white p-3">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-[#7A808E]">
                        File Checked
                      </div>
                      <div
                        className="mt-1 truncate text-xs font-semibold text-[#141619]"
                        title={activeCard.claim.asset.filename}
                      >
                        {activeCard.claim.asset.filename}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#6B7280]">
                        {activeCard.claim.asset.modality === "audio" ? "Voice Clip" : "Photo"}
                      </div>
                    </div>

                    <div className="rounded-xl border border-[#E7E4DC] bg-white p-3">
                      <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-[#7A808E]">
                        <span>Confidence</span>
                        <span className="font-mono text-xs text-[#141619]">
                          {Math.round(activeCard.claim.confidence * 100)}%
                        </span>
                      </div>
                      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#ECE9E0]">
                        <div
                          className={`h-full rounded-full ${activeVerdictVisual.bar}`}
                          style={{
                            width: `${Math.round(activeCard.claim.confidence * 100)}%`,
                          }}
                        />
                      </div>
                      <div className="mt-1.5 text-[10px] text-[#6B7280]">
                        {formatShortTime(activeCard.claim.issued_at)}
                      </div>
                    </div>

                    <div className="rounded-xl border border-[#E7E4DC] bg-white p-3">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-[#7A808E]">
                        File ID &amp; Privacy
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-1">
                        <span
                          className="font-mono text-[11px] font-medium text-[#141619]"
                          title={activeCard.claim.asset.sha256}
                        >
                          {activeCard.claim.asset.sha256.slice(0, 8)}••
                          {activeCard.claim.asset.sha256.slice(-6)}
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(
                              activeCard.claim.asset.sha256
                            );
                            setCopiedFingerprint(true);
                            setTimeout(() => setCopiedFingerprint(false), 1600);
                          }}
                          className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-[#0F766E] hover:bg-[#ECFDF5]"
                        >
                          {copiedFingerprint ? "Copied" : "Copy"}
                        </button>
                      </div>
                      <div className="mt-0.5 text-[11px] font-medium text-[#065F46]">
                        Original file deleted
                      </div>
                    </div>
                  </div>

                  {/* Primary Action Row */}
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => runVerification()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#141619] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#2A2E35]"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Verify Seal
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyShareSummary}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#D4D0C5] bg-white px-3.5 py-2 text-xs font-semibold text-[#141619] hover:border-[#141619]"
                    >
                      {copiedSummary ? (
                        <Check className="h-3.5 w-3.5 text-[#059669]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedSummary ? "Copied Summary" : "Share Summary"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadCard(activeCard.claim.proof_id)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#D4D0C5] bg-white px-3.5 py-2 text-xs font-semibold text-[#141619] hover:border-[#141619]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Save File
                    </button>
                  </div>

                  {verifyResult && (
                    <div
                      className={`mt-3.5 rounded-xl border px-3.5 py-2.5 text-xs ${
                        verifyResult.valid
                          ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                          : "border-[#FECDD3] bg-[#FFF1F2] text-[#9F1239]"
                      }`}
                    >
                      <strong>
                        {verifyResult.valid
                          ? "Genuine Certificate:"
                          : "Tampering Detected:"}
                      </strong>{" "}
                      {verifyResult.valid
                        ? "This receipt has not been altered since Pramaan issued it."
                        : "Someone changed the result inside this receipt, so its seal broke."}
                    </div>
                  )}

                  {verifyError && (
                    <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-3 text-xs text-[#9F1239]">
                      <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{verifyError}</span>
                    </div>
                  )}

                  {/* Subtle Tamper Demo Bar */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#EAE7DE] pt-3 text-[11px]">
                    <span className="text-[#6B7280]">
                      Test tamper protection:
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleSimulateTamper}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E2DFD6] bg-white px-2.5 py-1 font-semibold text-[#9F1239] hover:border-[#FECDD3] hover:bg-[#FFF1F2]"
                      >
                        <Sparkles className="h-3 w-3" />
                        Try Faking Result
                      </button>
                      {isTamperedSim && originalCard && (
                        <button
                          type="button"
                          onClick={handleRestoreAuthentic}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#D4D0C5] bg-white px-2.5 py-1 font-semibold text-[#141619]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Restore
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[#D5D1C7] bg-[#FAF9F6] p-10 text-center text-xs text-[#6B7280]">
                Select any saved check on the left—or upload/look up a receipt above—to view and
                verify its Pramaan Certificate.
              </div>
            )}

            {/* Collapsible Developer Code Section */}
            <div className="mt-4 border-t border-[#ECEAE2] pt-3.5">
              <button
                type="button"
                onClick={() => setShowDeveloperCode((v) => !v)}
                className="flex w-full items-center justify-between text-xs font-semibold text-[#525866] hover:text-[#141619]"
              >
                <span>For Developers: Raw Receipt Code (JSON / JWT) &amp; Public Key</span>
                {showDeveloperCode ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>

              {showDeveloperCode && (
                <div className="mt-3 space-y-3">
                  <div className="inline-flex rounded-lg border border-[#E2DFD6] bg-[#FAF9F6] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setLabMode("json")}
                      className={`rounded-md px-2.5 py-1 font-medium transition ${
                        labMode === "json" ? "bg-[#141619] text-white" : "text-[#525866]"
                      }`}
                    >
                      Receipt JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => setLabMode("jwt")}
                      className={`rounded-md px-2.5 py-1 font-medium transition ${
                        labMode === "jwt" ? "bg-[#141619] text-white" : "text-[#525866]"
                      }`}
                    >
                      Compact JWT
                    </button>
                  </div>

                  <textarea
                    value={labMode === "json" ? jsonDraft : jwtDraft}
                    onChange={(e) => {
                      setIsTamperedSim(false);
                      if (labMode === "json") setJsonDraft(e.target.value);
                      else setJwtDraft(e.target.value);
                    }}
                    spellCheck={false}
                    placeholder="Paste a signed Proof Card JSON or JWT here…"
                    className="h-52 w-full rounded-lg border border-[#272B34] bg-[#111317] p-3 font-mono text-[11px] leading-relaxed text-zinc-200 focus:border-[#0F766E] focus:outline-none"
                  />

                  <details className="rounded-lg border border-[#ECEAE2] bg-[#FAF9F6] p-3">
                    <summary className="cursor-pointer text-xs font-semibold text-[#334155]">
                      Public Verification Key (RFC 8037 JWKS)
                    </summary>
                    <pre className="mt-2 overflow-x-auto font-mono text-[10px] text-[#334155]">
                      {jwks ? JSON.stringify(jwks, null, 2) : "Loading…"}
                    </pre>
                  </details>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
