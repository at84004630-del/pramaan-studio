import type {
  AuthResponse,
  BatchVerificationResponse,
  HealthResponse,
  HttpTelemetryMeta,
  LedgerListResponse,
  ProofVerifyResult,
  SignedProofCard,
  SpecimenDescriptor,
  UserProfile,
  VerificationResponse,
  WebhookDeliveryRecord,
} from "../types/pramaan";

const API_BASE = "/api/v1";
const TOKEN_STORAGE_KEY = "pramaan_session_token";

export function getStoredSessionToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredSessionToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage restrictions
  }
}

export interface ApiEnvelope<T> {
  data: T;
  telemetry: HttpTelemetryMeta;
}

async function requestWithTelemetry<T>(
  path: string,
  init: RequestInit = {}
): Promise<ApiEnvelope<T>> {
  const url = `${API_BASE}${path}`;
  const method = (init.method || "GET").toUpperCase();
  const token = getStoredSessionToken();
  const mergedHeaders = new Headers(init.headers);
  if (token && !mergedHeaders.has("Authorization")) {
    mergedHeaders.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(url, { ...init, headers: mergedHeaders });
  const requestId = res.headers.get("X-Request-ID") || "n/a";
  const responseTimeMs = res.headers.get("X-Response-Time-Ms") || "0";
  const rateLimitRemaining = res.headers.get("X-RateLimit-Remaining") || "n/a";

  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { detail: text };
  }

  if (!res.ok) {
    const detail =
      typeof parsed === "object" && parsed !== null && "detail" in parsed
        ? String((parsed as { detail: unknown }).detail)
        : `HTTP ${res.status}`;
    throw new Error(`${detail} (req: ${requestId})`);
  }

  return {
    data: parsed as T,
    telemetry: {
      method,
      url,
      status: res.status,
      requestId,
      responseTimeMs,
      rateLimitRemaining,
      timestamp: new Date().toISOString(),
    },
  };
}

export const pramaanApi = {
  getHealth: () => requestWithTelemetry<HealthResponse>("/health"),

  register: (payload: {
    email: string;
    password: string;
    full_name: string;
    role: string;
  }) =>
    requestWithTelemetry<AuthResponse>("/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    requestWithTelemetry<AuthResponse>("/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  loginDemo: () =>
    requestWithTelemetry<AuthResponse>("/auth/demo", {
      method: "POST",
    }),

  getCurrentUser: () => requestWithTelemetry<UserProfile>("/auth/me"),

  getJwks: () => requestWithTelemetry<Record<string, unknown>>("/.well-known/jwks.json"),

  getSpecimens: () => requestWithTelemetry<SpecimenDescriptor[]>("/specimens"),

  verifySpecimen: (specimenId: string, forceRecompute = false) =>
    requestWithTelemetry<VerificationResponse>(
      `/specimens/${encodeURIComponent(specimenId)}/verify?force_recompute=${forceRecompute}`,
      { method: "POST" }
    ),

  verifyFile: (file: File, forceRecompute = false, idempotencyKey?: string) => {
    const form = new FormData();
    form.append("file", file);
    form.append("force_recompute", String(forceRecompute));
    const headers: Record<string, string> = {};
    if (idempotencyKey) {
      headers["Idempotency-Key"] = idempotencyKey;
    }
    return requestWithTelemetry<VerificationResponse>("/verify", {
      method: "POST",
      body: form,
      headers,
    });
  },

  verifyUrl: (sourceUrl: string, forceRecompute = false) =>
    requestWithTelemetry<VerificationResponse>("/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source_url: sourceUrl, force_recompute: forceRecompute }),
    }),

  verifyBatch: (files: File[], forceRecompute = false) => {
    const form = new FormData();
    for (const f of files) {
      form.append("files", f);
    }
    form.append("force_recompute", String(forceRecompute));
    return requestWithTelemetry<BatchVerificationResponse>("/verify/batch", {
      method: "POST",
      body: form,
    });
  },

  listProofs: (params?: {
    verdict?: string;
    modality?: string;
    q?: string;
    limit?: number;
    offset?: number;
  }) => {
    const sp = new URLSearchParams();
    if (params?.verdict && params.verdict !== "ALL") sp.set("verdict", params.verdict);
    if (params?.modality && params.modality !== "ALL") sp.set("modality", params.modality);
    if (params?.q) sp.set("q", params.q);
    if (params?.limit) sp.set("limit", String(params.limit));
    if (params?.offset) sp.set("offset", String(params.offset));
    const qs = sp.toString();
    return requestWithTelemetry<LedgerListResponse>(`/proofs${qs ? `?${qs}` : ""}`);
  },

  deleteProof: (proofId: string) =>
    requestWithTelemetry<{ deleted: boolean; proof_id: string }>(
      `/proofs/${encodeURIComponent(proofId)}`,
      { method: "DELETE" }
    ),

  getProofById: (proofId: string) =>
    requestWithTelemetry<VerificationResponse>(`/proofs/${encodeURIComponent(proofId)}`),

  getProofByHash: (sha256: string) =>
    requestWithTelemetry<VerificationResponse>(`/proofs/by-hash/${encodeURIComponent(sha256)}`),

  verifyProofSignature: (payload: { proof_card?: SignedProofCard; jwt_token?: string }) =>
    requestWithTelemetry<ProofVerifyResult>("/proofs/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  dispatchTestWebhook: (payload: { target_url?: string; proof_id?: string; event_type?: string }) =>
    requestWithTelemetry<WebhookDeliveryRecord>("/integrations/webhooks/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  listWebhookDeliveries: (limit = 15) =>
    requestWithTelemetry<WebhookDeliveryRecord[]>(`/integrations/webhooks/deliveries?limit=${limit}`),

  rawCall: (method: string, path: string, bodyJson?: string) => {
    const cleanPath = path.startsWith("/api/v1") ? path.replace("/api/v1", "") : path;
    const init: RequestInit = { method };
    if (bodyJson && method !== "GET") {
      init.headers = { "Content-Type": "application/json" };
      init.body = bodyJson;
    }
    return requestWithTelemetry<unknown>(cleanPath, init);
  },
};
