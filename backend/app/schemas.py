"""Shared Pydantic domain schemas for Pramaan provenance, forensics, and Proof Cards."""

from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


PipelinePath = Literal[
    "FAST_PATH_PROVENANCE",
    "FORENSIC_FALLBACK",
    "CACHE_HIT",
    "AUDIO_BASELINE",
]

VerdictType = Literal[
    "AUTHENTIC_PROVENANCE",
    "PROVENANCE_AI_DISCLOSED",
    "PROVENANCE_TAMPERED",
    "LIKELY_AUTHENTIC_SIGNALS",
    "FORENSIC_ANOMALIES_DETECTED",
    "INCONCLUSIVE",
]

MediaModality = Literal["image", "audio"]
StageStatus = Literal["completed", "bypassed", "warning", "skipped"]


class AssetMetadata(BaseModel):
    sha256: str
    filename: str
    mime_type: str
    modality: MediaModality
    byte_size: int
    width: Optional[int] = None
    height: Optional[int] = None
    duration_sec: Optional[float] = None


class PipelineStageTrace(BaseModel):
    stage: Literal["ingest", "provenance", "forensics", "proof_card"]
    label: str
    status: StageStatus
    duration_ms: float
    summary: str


class ProvenanceAssertion(BaseModel):
    standard: str
    status: Literal["valid", "disclosed_ai", "tampered", "absent", "partial"]
    signer: Optional[str] = None
    claim_generator: Optional[str] = None
    digital_source_type: Optional[str] = None
    actions: list[str] = Field(default_factory=list)
    details: dict[str, Any] = Field(default_factory=dict)


class ForensicSignal(BaseModel):
    id: Literal[
        "ela",
        "fft_spectral",
        "metadata_hygiene",
        "snr_calibration",
        "audio_spectral",
        "audio_room_tone",
    ]
    name: str
    score: float = Field(ge=0.0, le=1.0)
    weight: float = Field(ge=0.0, le=1.0)
    status: Literal["clean", "elevated", "anomalous", "degraded", "bypassed"]
    plain_english: str
    metrics: dict[str, Any] = Field(default_factory=dict)


class RadialSpectrumPoint(BaseModel):
    freq_bin: float
    observed_power: float
    expected_natural: float
    residual: float


class ElaHotspot(BaseModel):
    x_pct: float
    y_pct: float
    w_pct: float
    h_pct: float
    z_score: float
    mean_error: float


class ForensicArtifacts(BaseModel):
    original_preview_b64: Optional[str] = None
    ela_heatmap_b64: Optional[str] = None
    fft_spectrum_b64: Optional[str] = None
    radial_spectrum: list[RadialSpectrumPoint] = Field(default_factory=list)
    ela_hotspots: list[ElaHotspot] = Field(default_factory=list)
    audio_waveform: list[float] = Field(default_factory=list)
    audio_spectrum_bins: list[float] = Field(default_factory=list)
    audio_preview_b64: Optional[str] = None



class StandardsAlignment(BaseModel):
    nist_ai_100_4: str
    eu_ai_act_art_50: str
    c2pa_status: str


class PrivacyPolicyNotice(BaseModel):
    raw_media_retained: bool = False
    auto_purged: bool = True
    retention_policy: str = "Hash-only audit ledger; raw bytes purged post-analysis"


class ProofCardClaim(BaseModel):
    schema_version: str = "pramaan.proof.v1"
    proof_id: str
    issued_at: str
    issuer: str = "pramaan-trust-authority"
    asset: AssetMetadata
    pipeline_path: PipelinePath
    verdict: VerdictType
    verdict_label: str
    confidence: float = Field(ge=0.0, le=1.0)
    forensic_snr: float = Field(ge=0.0, le=1.0)
    summary_plain_english: str
    standards_alignment: StandardsAlignment
    provenance: ProvenanceAssertion
    signals: list[ForensicSignal] = Field(default_factory=list)
    caveats: list[str] = Field(default_factory=list)
    privacy: PrivacyPolicyNotice = Field(default_factory=PrivacyPolicyNotice)


class ProofCardSignature(BaseModel):
    algorithm: str = "Ed25519"
    key_id: str
    payload_sha256: str
    signature_b64url: str
    jwt_token: str


class SignedProofCard(BaseModel):
    claim: ProofCardClaim
    signature: ProofCardSignature


class TimingsBreakdown(BaseModel):
    ingest: float
    provenance: float
    forensics: float
    signing: float
    total: float


class VerificationResponse(BaseModel):
    request_id: str
    cache_hit: bool
    timings_ms: TimingsBreakdown
    stages: list[PipelineStageTrace]
    proof_card: SignedProofCard
    artifacts: ForensicArtifacts


class ProofVerifyRequest(BaseModel):
    proof_card: Optional[SignedProofCard] = None
    jwt_token: Optional[str] = None


class ProofVerifyResult(BaseModel):
    valid: bool
    signature_valid: bool
    payload_hash_matches: bool
    key_id: Optional[str] = None
    proof_id: Optional[str] = None
    asset_sha256: Optional[str] = None
    verdict: Optional[str] = None
    reason: str
    checked_at: str


class LedgerEntrySummary(BaseModel):
    proof_id: str
    sha256: str
    filename: str
    modality: MediaModality
    verdict: VerdictType
    verdict_label: str
    pipeline_path: PipelinePath
    confidence: float
    forensic_snr: float
    issued_at: str
    verification_count: int = 1


class LedgerStats(BaseModel):
    total: int = 0
    authentic_or_natural: int = 0
    flagged_or_tampered: int = 0
    inconclusive: int = 0


class LedgerListResponse(BaseModel):
    total: int
    items: list[LedgerEntrySummary]
    stats: LedgerStats = Field(default_factory=LedgerStats)


class BatchVerificationItem(BaseModel):
    filename: str
    ok: bool
    error: Optional[str] = None
    result: Optional[VerificationResponse] = None


class BatchVerificationResponse(BaseModel):
    request_id: str
    total: int
    succeeded: int
    failed: int
    items: list[BatchVerificationItem]


class SpecimenDescriptor(BaseModel):
    id: str
    title: str
    subtitle: str
    modality: MediaModality
    expected_path: str
    expected_verdict: VerdictType
    scenario_tag: str
    description: str


class WebhookTestRequest(BaseModel):
    target_url: Optional[str] = Field(
        default=None,
        description="Leave empty to dispatch to Pramaan's built-in HMAC-verified test sink.",
    )
    proof_id: Optional[str] = None
    event_type: str = "pramaan.proof.issued"


class WebhookDeliveryRecord(BaseModel):
    delivery_id: str
    event_type: str
    target_url: str
    proof_id: str
    status_code: int
    hmac_valid: Optional[bool] = None
    signature_header: str
    latency_ms: float
    payload: dict[str, Any]
    response_body: str
    delivered_at: str


class UserProfile(BaseModel):
    user_id: str
    email: str
    full_name: str
    role: str
    is_demo: bool = False
    created_at: str


class AuthRegisterRequest(BaseModel):
    email: str = Field(min_length=3, max_length=120)
    password: str = Field(min_length=6, max_length=128)
    full_name: str = Field(min_length=2, max_length=80)
    role: str = Field(default="Journalist / Fact-Checker", max_length=60)


class AuthLoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=120)
    password: str = Field(min_length=1, max_length=128)


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in_sec: int
    user: UserProfile
