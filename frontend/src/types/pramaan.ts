export type PipelinePath =
  | "FAST_PATH_PROVENANCE"
  | "FORENSIC_FALLBACK"
  | "CACHE_HIT"
  | "AUDIO_BASELINE";

export type VerdictType =
  | "AUTHENTIC_PROVENANCE"
  | "PROVENANCE_AI_DISCLOSED"
  | "PROVENANCE_TAMPERED"
  | "LIKELY_AUTHENTIC_SIGNALS"
  | "FORENSIC_ANOMALIES_DETECTED"
  | "INCONCLUSIVE";

export type MediaModality = "image" | "audio";
export type StageStatus = "completed" | "bypassed" | "warning" | "skipped";

export interface AssetMetadata {
  sha256: string;
  filename: string;
  mime_type: string;
  modality: MediaModality;
  byte_size: number;
  width?: number | null;
  height?: number | null;
  duration_sec?: number | null;
}

export interface PipelineStageTrace {
  stage: "ingest" | "provenance" | "forensics" | "proof_card";
  label: string;
  status: StageStatus;
  duration_ms: number;
  summary: string;
}

export interface ProvenanceAssertion {
  standard: string;
  status: "valid" | "disclosed_ai" | "tampered" | "absent" | "partial";
  signer?: string | null;
  claim_generator?: string | null;
  digital_source_type?: string | null;
  actions: string[];
  details: Record<string, unknown>;
}

export interface ForensicSignal {
  id:
    | "ela"
    | "fft_spectral"
    | "metadata_hygiene"
    | "snr_calibration"
    | "audio_spectral"
    | "audio_room_tone";
  name: string;
  score: number;
  weight: number;
  status: "clean" | "elevated" | "anomalous" | "degraded" | "bypassed";
  plain_english: string;
  metrics: Record<string, unknown>;
}

export interface RadialSpectrumPoint {
  freq_bin: number;
  observed_power: number;
  expected_natural: number;
  residual: number;
}

export interface ElaHotspot {
  x_pct: number;
  y_pct: number;
  w_pct: number;
  h_pct: number;
  z_score: number;
  mean_error: number;
}

export interface ForensicArtifacts {
  original_preview_b64?: string | null;
  ela_heatmap_b64?: string | null;
  fft_spectrum_b64?: string | null;
  radial_spectrum: RadialSpectrumPoint[];
  ela_hotspots: ElaHotspot[];
  audio_waveform: number[];
  audio_spectrum_bins: number[];
  audio_preview_b64?: string | null;
}

export interface StandardsAlignment {
  nist_ai_100_4: string;
  eu_ai_act_art_50: string;
  c2pa_status: string;
}

export interface PrivacyPolicyNotice {
  raw_media_retained: boolean;
  auto_purged: boolean;
  retention_policy: string;
}

export interface ProofCardClaim {
  schema_version: string;
  proof_id: string;
  issued_at: string;
  issuer: string;
  asset: AssetMetadata;
  pipeline_path: PipelinePath;
  verdict: VerdictType;
  verdict_label: string;
  confidence: number;
  forensic_snr: number;
  summary_plain_english: string;
  standards_alignment: StandardsAlignment;
  provenance: ProvenanceAssertion;
  signals: ForensicSignal[];
  caveats: string[];
  privacy: PrivacyPolicyNotice;
}

export interface ProofCardSignature {
  algorithm: string;
  key_id: string;
  payload_sha256: string;
  signature_b64url: string;
  jwt_token: string;
}

export interface SignedProofCard {
  claim: ProofCardClaim;
  signature: ProofCardSignature;
}

export interface TimingsBreakdown {
  ingest: number;
  provenance: number;
  forensics: number;
  signing: number;
  total: number;
}

export interface VerificationResponse {
  request_id: string;
  cache_hit: boolean;
  timings_ms: TimingsBreakdown;
  stages: PipelineStageTrace[];
  proof_card: SignedProofCard;
  artifacts: ForensicArtifacts;
}

export interface ProofVerifyResult {
  valid: boolean;
  signature_valid: boolean;
  payload_hash_matches: boolean;
  key_id?: string | null;
  proof_id?: string | null;
  asset_sha256?: string | null;
  verdict?: string | null;
  reason: string;
  checked_at: string;
}

export interface LedgerEntrySummary {
  proof_id: string;
  sha256: string;
  filename: string;
  modality: MediaModality;
  verdict: VerdictType;
  verdict_label: string;
  pipeline_path: PipelinePath;
  confidence: number;
  forensic_snr: number;
  issued_at: string;
  verification_count: number;
}

export interface LedgerStats {
  total: number;
  authentic_or_natural: number;
  flagged_or_tampered: number;
  inconclusive: number;
}

export interface LedgerListResponse {
  total: number;
  items: LedgerEntrySummary[];
  stats?: LedgerStats;
}

export interface BatchVerificationItem {
  filename: string;
  ok: boolean;
  error?: string | null;
  result?: VerificationResponse | null;
}

export interface BatchVerificationResponse {
  request_id: string;
  total: number;
  succeeded: number;
  failed: number;
  items: BatchVerificationItem[];
}

export interface SpecimenDescriptor {
  id: string;
  title: string;
  subtitle: string;
  modality: MediaModality;
  expected_path: string;
  expected_verdict: VerdictType;
  scenario_tag: string;
  description: string;
}

export interface WebhookDeliveryRecord {
  delivery_id: string;
  event_type: string;
  target_url: string;
  proof_id: string;
  status_code: number;
  hmac_valid?: boolean | null;
  signature_header: string;
  latency_ms: number;
  payload: Record<string, unknown>;
  response_body: string;
  delivered_at: string;
}

export interface HealthResponse {
  status: string;
  service: string;
  version: string;
  key_id: string;
  algorithms: string[];
  modalities: string[];
  stored_proofs: number;
  request_id?: string;
  timestamp: string;
}

export interface HttpTelemetryMeta {
  method: string;
  url: string;
  status: number;
  requestId: string;
  responseTimeMs: string;
  rateLimitRemaining: string;
  timestamp: string;
}

export interface UserProfile {
  user_id: string;
  email: string;
  full_name: string;
  role: string;
  is_demo: boolean;
  created_at: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  expires_in_sec: number;
  user: UserProfile;
}
