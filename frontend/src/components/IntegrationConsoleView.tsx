import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BellRing,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Play,
  RefreshCw,
  Send,
} from "lucide-react";
import { pramaanApi } from "../api/client";
import type {
  HttpTelemetryMeta,
  VerificationResponse,
  WebhookDeliveryRecord,
} from "../types/pramaan";

interface IntegrationConsoleViewProps {
  activeResult: VerificationResponse | null;
  onTelemetry: (meta: HttpTelemetryMeta) => void;
}

interface ActionPreset {
  id: string;
  label: string;
  summary: string;
  method: "GET" | "POST";
  path: string;
  body?: string;
}

const ALERT_EVENT_LABELS: Record<string, string> = {
  "pramaan.proof.issued": "When a file check finishes",
  "pramaan.anomaly.flagged": "When editing or AI is found",
  "pramaan.c2pa.tampered": "When a camera seal is broken",
};

export function IntegrationConsoleView({
  activeResult,
  onTelemetry,
}: IntegrationConsoleViewProps) {
  const activeProofId = activeResult?.proof_card.claim.proof_id || "";
  const activeSha = activeResult?.proof_card.claim.asset.sha256 || "";

  const presets: ActionPreset[] = useMemo(
    () => [
      {
        id: "health",
        label: "Check Server Status",
        summary: "Confirms the Pramaan verification engine is online and ready.",
        method: "GET",
        path: "/api/v1/health",
      },
      {
        id: "specimen",
        label: "Scan a Sample Photo",
        summary: "Runs a full photo edit scan and returns a signed Proof Card.",
        method: "POST",
        path: "/api/v1/specimens/spliced-composite-tampered/verify",
      },
      {
        id: "hash",
        label: "Look Up a Receipt",
        summary: "Finds an existing result by its file ID without uploading again.",
        method: "GET",
        path: activeSha
          ? `/api/v1/proofs/by-hash/${activeSha}`
          : "/api/v1/proofs?limit=5",
      },
      {
        id: "jwks",
        label: "Get Public Key",
        summary: "Downloads Pramaan's public key so your app can verify receipts offline.",
        method: "GET",
        path: "/api/v1/.well-known/jwks.json",
      },
    ],
    [activeSha]
  );

  const [selectedPresetId, setSelectedPresetId] = useState("health");
  const [method, setMethod] = useState<"GET" | "POST">("GET");
  const [path, setPath] = useState("/api/v1/health");
  const [bodyJson, setBodyJson] = useState("");
  const [showCustomUrl, setShowCustomUrl] = useState(false);

  const [runningReq, setRunningReq] = useState(false);
  const [responseMeta, setResponseMeta] = useState<HttpTelemetryMeta | null>(null);
  const [responseJson, setResponseJson] = useState<string>("");
  const [requestErr, setRequestErr] = useState<string | null>(null);

  const [sdkLang, setSdkLang] = useState<"curl" | "python" | "javascript">("curl");
  const [copiedSdk, setCopiedSdk] = useState(false);

  const [webhookTargetUrl, setWebhookTargetUrl] = useState("");
  const [webhookEventType, setWebhookEventType] = useState("pramaan.proof.issued");
  const [deliveries, setDeliveries] = useState<WebhookDeliveryRecord[]>([]);
  const [dispatchingWh, setDispatchingWh] = useState(false);
  const [whErr, setWhErr] = useState<string | null>(null);

  const onTelemetryRef = useRef(onTelemetry);
  onTelemetryRef.current = onTelemetry;

  const loadDeliveries = useCallback(async () => {
    try {
      const { data } = await pramaanApi.listWebhookDeliveries(10);
      setDeliveries(data);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadDeliveries();
  }, [loadDeliveries]);

  const activePreset =
    presets.find((p) => p.id === selectedPresetId) || presets[0];

  const applyPreset = (p: ActionPreset) => {
    setSelectedPresetId(p.id);
    setMethod(p.method);
    setPath(p.path);
    setBodyJson(p.body || "");
    setRequestErr(null);
  };

  const executeRequest = async () => {
    setRunningReq(true);
    setRequestErr(null);
    try {
      const { data, telemetry } = await pramaanApi.rawCall(
        method,
        path,
        method === "POST" && bodyJson ? bodyJson : undefined
      );
      setResponseMeta(telemetry);
      setResponseJson(JSON.stringify(data, null, 2));
      onTelemetryRef.current(telemetry);
    } catch (err) {
      setRequestErr(err instanceof Error ? err.message : "Could not reach endpoint.");
    } finally {
      setRunningReq(false);
    }
  };

  const handleDispatchWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setDispatchingWh(true);
    setWhErr(null);
    try {
      const { telemetry } = await pramaanApi.dispatchTestWebhook({
        target_url: webhookTargetUrl.trim() || undefined,
        proof_id: activeProofId || undefined,
        event_type: webhookEventType,
      });
      onTelemetryRef.current(telemetry);
      await loadDeliveries();
    } catch (err) {
      setWhErr(err instanceof Error ? err.message : "Could not send test alert.");
    } finally {
      setDispatchingWh(false);
    }
  };

  const sdkSnippet = useMemo(() => {
    const fullUrl = `http://127.0.0.1:8000${path}`;
    if (sdkLang === "curl") {
      if (method === "GET") {
        return `curl "${fullUrl}"`;
      }
      return `curl -X POST "${fullUrl}"${
        bodyJson
          ? ` \\\n  -H "Content-Type: application/json" \\\n  -d '${bodyJson.replace(/\n/g, " ")}'`
          : ""
      }`;
    }
    if (sdkLang === "python") {
      if (method === "GET") {
        return `import httpx\n\nres = httpx.get("${fullUrl}")\nprint(res.json())`;
      }
      return `import httpx\n\nres = httpx.post("${fullUrl}"${
        bodyJson ? `, json=${bodyJson}` : ""
      })\nprint(res.json())`;
    }
    if (method === "GET") {
      return `const res = await fetch("${path}");\nconst data = await res.json();`;
    }
    return `const res = await fetch("${path}", {\n  method: "POST",\n  headers: { "Content-Type": "application/json" },\n});\nconst data = await res.json();`;
  }, [sdkLang, method, path, bodyJson]);

  const copySnippet = async () => {
    await navigator.clipboard.writeText(sdkSnippet);
    setCopiedSdk(true);
    setTimeout(() => setCopiedSdk(false), 1500);
  };

  return (
    <div className="space-y-5">
      {/* Clean Header */}
      <div className="rounded-xl border border-[#E2DFD6] bg-white px-5 py-4 shadow-[0_1px_2px_rgba(20,22,25,0.03)]">
        <h1 className="text-sm font-semibold text-[#141619]">
          Connect Pramaan to Your App (For Developers)
        </h1>
        <p className="mt-0.5 text-xs text-[#525866]">
          Automatically check photos and voice clips from your own website, app, or chat bot—or
          receive automatic alerts when suspicious media is detected.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)]">
        {/* LEFT: 1. TEST AN ACTION & COPY CODE */}
        <section className="rounded-xl border border-[#E2DFD6] bg-white p-5 shadow-[0_1px_2px_rgba(20,22,25,0.04)]">
          <div className="border-b border-[#ECEAE2] pb-3.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[#0F766E]">
              Step 1 · Try It &amp; Copy Code
            </span>
            <h2 className="font-serif text-2xl text-[#141619]">
              Test an API Action
            </h2>
          </div>

          {/* Friendly Action Buttons */}
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {presets.map((p) => {
              const active = selectedPresetId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold transition ${
                    active
                      ? "border-[#141619] bg-[#141619] text-white"
                      : "border-[#E2DFD6] bg-[#FAF9F6] text-[#374151] hover:border-[#BDB8AA] hover:bg-white"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <p className="mt-3 text-xs text-[#525866]">{activePreset.summary}</p>

          {/* Single Clean Run Row */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E7E4DC] bg-[#FAF9F6] px-3.5 py-2.5">
            <div className="min-w-0 flex-1 font-mono text-xs text-[#334155]">
              <span className="mr-2 rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#141619] ring-1 ring-[#E2DFD6]">
                {method}
              </span>
              <span className="truncate">{path}</span>
            </div>
            <button
              type="button"
              disabled={runningReq}
              onClick={executeRequest}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0D625B] disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {runningReq ? "Running…" : "Run Test"}
            </button>
          </div>

          {/* Optional Custom Request Drawer */}
          <div className="mt-2.5">
            <button
              type="button"
              onClick={() => setShowCustomUrl((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6B7280] hover:text-[#141619]"
            >
              {showCustomUrl ? "Hide" : "Customize"} endpoint path or JSON body
              {showCustomUrl ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>

            {showCustomUrl && (
              <div className="mt-2.5 space-y-2 rounded-lg border border-[#ECEAE2] bg-[#FAF9F6] p-3">
                <div className="flex gap-2">
                  <select
                    value={method}
                    onChange={(e) => setMethod(e.target.value as "GET" | "POST")}
                    className="rounded-md border border-[#D4D0C5] bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-[#141619]"
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                  </select>
                  <input
                    type="text"
                    value={path}
                    onChange={(e) => setPath(e.target.value)}
                    className="flex-1 rounded-md border border-[#D4D0C5] bg-white px-2.5 py-1.5 font-mono text-xs text-[#141619]"
                  />
                </div>
                {method === "POST" && (
                  <textarea
                    value={bodyJson}
                    onChange={(e) => setBodyJson(e.target.value)}
                    rows={3}
                    placeholder="{}"
                    spellCheck={false}
                    className="w-full rounded-md border border-[#272B34] bg-[#111317] p-2.5 font-mono text-[11px] text-zinc-200"
                  />
                )}
              </div>
            )}
          </div>

          {/* Live Response Preview */}
          {responseMeta && (
            <div className="mt-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 font-medium text-[#065F46]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#059669]" />
                  Success (HTTP {responseMeta.status})
                </span>
                <span className="font-mono text-[11px] text-[#6B7280]">
                  {responseMeta.responseTimeMs} ms
                </span>
              </div>
              <pre className="max-h-60 overflow-auto rounded-xl border border-[#272B34] bg-[#111317] p-3.5 font-mono text-[11px] leading-relaxed text-zinc-200">
                {responseJson}
              </pre>
            </div>
          )}

          {requestErr && (
            <div className="mt-3 rounded-lg border border-[#FECDD3] bg-[#FFF1F2] p-3 text-xs text-[#9F1239]">
              {requestErr}
            </div>
          )}

          {/* Clean Copyable Code Snippet */}
          <div className="mt-5 border-t border-[#ECEAE2] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Code2 className="h-4 w-4 text-[#525866]" />
                <h3 className="text-xs font-semibold text-[#141619]">
                  Paste This Into Your App
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg border border-[#E2DFD6] bg-[#FAF9F6] p-0.5 text-[11px]">
                  {(
                    [
                      { id: "curl", label: "cURL" },
                      { id: "python", label: "Python" },
                      { id: "javascript", label: "JavaScript" },
                    ] as const
                  ).map((lang) => (
                    <button
                      key={lang.id}
                      type="button"
                      onClick={() => setSdkLang(lang.id)}
                      className={`rounded-md px-2.5 py-1 font-medium ${
                        sdkLang === lang.id
                          ? "bg-[#141619] text-white"
                          : "text-[#525866]"
                      }`}
                    >
                      {lang.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={copySnippet}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#D4D0C5] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#141619]"
                >
                  {copiedSdk ? (
                    <Check className="h-3 w-3 text-[#059669]" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {copiedSdk ? "Copied" : "Copy"}
                </button>
              </div>
            </div>

            <pre className="mt-2.5 overflow-x-auto rounded-xl border border-[#272B34] bg-[#111317] p-3.5 font-mono text-[11px] leading-relaxed text-zinc-200">
              {sdkSnippet}
            </pre>
          </div>
        </section>

        {/* RIGHT: 2. AUTOMATIC ALERTS (WEBHOOKS) */}
        <section className="rounded-xl border border-[#E2DFD6] bg-white p-5 shadow-[0_1px_2px_rgba(20,22,25,0.04)]">
          <div className="flex items-center justify-between border-b border-[#ECEAE2] pb-3.5">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[#B45309]">
                Step 2 · Automatic Notifications
              </span>
              <h2 className="font-serif text-2xl text-[#141619]">
                Automatic Alerts (Webhooks)
              </h2>
            </div>
            <BellRing className="h-5 w-5 text-[#525866]" />
          </div>

          <p className="mt-3 text-xs leading-relaxed text-[#525866]">
            Want Pramaan to notify your app automatically whenever a file is checked? Send a
            sample alert below to preview what your server receives.
          </p>

          <form onSubmit={handleDispatchWebhook} className="mt-4 space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#374151]">
                When should Pramaan send an alert?
              </label>
              <select
                value={webhookEventType}
                onChange={(e) => setWebhookEventType(e.target.value)}
                className="w-full rounded-lg border border-[#D4D0C5] bg-[#FAF9F6] px-3 py-2 text-xs font-medium text-[#141619]"
              >
                <option value="pramaan.proof.issued">
                  When a file check finishes
                </option>
                <option value="pramaan.anomaly.flagged">
                  When editing or AI is found
                </option>
                <option value="pramaan.c2pa.tampered">
                  When a camera seal is broken
                </option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#374151]">
                Your App&apos;s Receiver URL (Optional)
              </label>
              <input
                type="url"
                value={webhookTargetUrl}
                onChange={(e) => setWebhookTargetUrl(e.target.value)}
                placeholder="Leave blank to test with Pramaan's built-in receiver"
                className="w-full rounded-lg border border-[#D4D0C5] bg-[#FAF9F6] px-3 py-2 text-xs text-[#141619] placeholder:text-[#9CA3AF]"
              />
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-[#6B7280]">
                {activeProofId ? `Using receipt ${activeProofId}` : "Uses latest check"}
              </span>
              <button
                type="submit"
                disabled={dispatchingWh}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#141619] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#2A2E35] disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                {dispatchingWh ? "Sending…" : "Send Test Alert"}
              </button>
            </div>
          </form>

          {whErr && (
            <div className="mt-3 rounded-lg border border-[#FECDD3] bg-[#FFF1F2] p-3 text-xs text-[#9F1239]">
              {whErr}
            </div>
          )}

          <div className="mt-5 flex items-center justify-between border-t border-[#ECEAE2] pt-4">
            <span className="text-xs font-semibold text-[#374151]">
              Sent Test Alerts ({deliveries.length})
            </span>
            <button
              type="button"
              onClick={loadDeliveries}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#525866] hover:text-[#141619]"
            >
              <RefreshCw className="h-3 w-3" />
              Refresh
            </button>
          </div>

          <div className="mt-3 max-h-[380px] space-y-2.5 overflow-y-auto pr-1">
            {deliveries.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#D5D1C7] bg-[#FAF9F6] p-6 text-center text-xs text-[#6B7280]">
                No alerts sent yet. Click <strong>Send Test Alert</strong> above to see one.
              </div>
            ) : (
              deliveries.map((d) => (
                <div
                  key={d.delivery_id}
                  className="rounded-lg border border-[#E7E4DC] bg-[#FCFBF9] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          d.status_code >= 200 && d.status_code < 300
                            ? "bg-[#ECFDF5] text-[#065F46]"
                            : "bg-[#FFF1F2] text-[#9F1239]"
                        }`}
                      >
                        {d.status_code >= 200 && d.status_code < 300
                          ? "Delivered"
                          : `Error ${d.status_code}`}
                      </span>
                      <span className="font-semibold text-[#141619]">
                        {ALERT_EVENT_LABELS[d.event_type] || d.event_type}
                      </span>
                      {d.hmac_valid && (
                        <span className="rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-semibold text-[#065F46]">
                          Signature Verified
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[10px] text-[#7A808E] tabular-nums">
                      {d.latency_ms} ms
                    </span>
                  </div>

                  <details className="mt-2">
                    <summary className="cursor-pointer text-[11px] font-semibold text-[#0F766E]">
                      View Alert Data
                    </summary>
                    <pre className="mt-2 overflow-x-auto rounded-lg bg-[#111317] p-2.5 font-mono text-[10px] text-zinc-200">
                      {JSON.stringify(d.payload, null, 2)}
                    </pre>
                  </details>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
