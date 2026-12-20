# Pramaan — System Analysis, Architecture & Phased Implementation Blueprint

> **Product:** Pramaan ("Proof") — AI Content, Deepfake & Digital Media Provenance Verification
> **Standards Alignment:** C2PA Content Credentials (v2.x), NIST AI 100-4 (Layered Synthetic Content Defense), EU AI Act Article 50 (Transparency & Disclosed Synthetic Media)

---

## 1. Deep Product & PPT Gap Analysis

### 1.1 Core Problem Addressed
1. **Fragile Metadata Chain:** Chat apps (WhatsApp, Telegram), social feeds, and screenshots strip EXIF and C2PA manifests via re-encoding.
2. **Opaque Black-Box Detectors:** Binary "AI vs. Real" percentages lack explainability and misclassify heavily compressed real photographs.
3. **Lack of Portable Trust Receipts:** Existing verification tools rarely emit a cryptographically signed, hash-bound audit artifact that can be shared and re-verified without re-uploading sensitive media.

### 1.2 Architectural Solution: Dual-Layer Pipeline + Portable Proof Card
Pramaan operates a deterministic **4-stage pipeline**:
1. **Ingest (`ingest_ms`)**: Stream-reads media (multipart upload or SSRF-guarded URL), validates magic bytes & size limits, computes `SHA-256`, checks the hash-deduplication ledger, and stages bytes purely in ephemeral memory (auto-purged immediately post-analysis by default).
2. **Provenance (`provenance_ms`) — Fast Path**: Inspects embedded JUMBF/C2PA boxes, JPEG `APP11`, PNG `caBX`/`tEXt`/`iTXt`, XMP `dcterms:provenance`, `iptcExt:DigitalSourceType` (`trainedAlgorithmicMedia`), and AI generator software signatures. Valid non-AI origin provenance short-circuits heavy forensic inference (`pipeline_path = "FAST_PATH_PROVENANCE"`). Disclosed AI credentials resolve immediately to `PROVENANCE_AI_DISCLOSED` per EU AI Act Art. 50. Broken manifest hashes flag `PROVENANCE_TAMPERED`.
3. **Forensics (`forensics_ms`) — Fallback Path**: When metadata is absent or stripped (`pipeline_path = "FORENSIC_FALLBACK"`), executes deterministic multi-signal forensics:
   - **Error Level Analysis (ELA):** JPEG Q=90 re-encoding diff, macroblock variance & spatial hotspot spike ratio (`ela_heatmap_b64`).
   - **2D FFT Spectral Analysis:** Hann-windowed 2D FFT log-magnitude spectrum (`fft_spectrum_b64`), azimuthal radial `1/f^α` slope deviation, and periodic peak prominence.
   - **Metadata & Structural Hygiene:** EXIF camera chain completeness, quantization signature, screenshot aspect/entropy heuristics, and **Forensic SNR (0.0–1.0)**.
   - **Audio Baseline (Phase 2 Bridge):** PCM WAV frame spectral flatness, zero-crossing variance, and noise-floor consistency.
   - **Calibrated Guardrail:** When `snr < 0.38` or signals conflict cleanly within uncertainty margins, Pramaan explicitly emits `INCONCLUSIVE` rather than a false positive.
4. **Signed Proof Card (`signing_ms`)**: Serializes canonical payload JSON, signs with **Ed25519**, emits a compact **EdDSA JWT**, and returns an audit-ready Proof Card verifiable offline via `GET /api/v1/.well-known/jwks.json` or `POST /api/v1/proofs/verify`.

---

## 2. Cohesive Phased Execution Plan

Every phase is structured so downstream layers bind directly to upstream contracts:

| Phase | Scope | Contract / Output |
| :--- | :--- | :--- |
| **Phase 1** | Product Analysis, Monorepo Scaffold & Domain Contracts | `docs/ARCHITECTURE.md`, shared schema contracts, FastAPI + React/Vite project skeletons |
| **Phase 2** | Provenance Parser, Multi-Signal Forensics & Ed25519 Signer | `provenance.py`, `forensics.py`, `crypto.py`, `specimens.py`, `storage.py` |
| **Phase 3** | Dedicated Request Pipeline, Integrations, Rate Limiting & Webhooks | Versioned `/api/v1/*` routes, SSRF URL fetch, batch triage, JWKS, HMAC webhooks, `pytest` suite |
| **Phase 4** | Lovable/Figma Editorial Frontend & Interactive Forensic Lightbox | *Swiss Forensic Atelier* theme, Verify Studio, 4-stage pipeline tracer, Split-Curtain ELA/FFT Lightbox |
| **Phase 5** | Proof Ledger, Tamper Lab & Integration Console | Ledger search, live Ed25519 tamper simulator, real HTTP Request/SDK Console, webhook delivery inspector |
| **Phase 6** | End-to-End Verification & Quality Gate | `pytest` pass, TypeScript/Vite build pass, live server + browser E2E validation |

---

## 3. REST API & Integration Contract (`/api/v1`)

| Method & Path | Purpose | Key Headers / Params |
| :--- | :--- | :--- |
| `GET /api/v1/health` | Runtime health, Ed25519 key ID (`kid`), engine capabilities | `X-Request-ID` |
| `GET /api/v1/.well-known/jwks.json` | Ed25519 public key in RFC 8037 JWK format for offline verification | — |
| `POST /api/v1/verify` | Verify uploaded file (`multipart/form-data`) or `source_url` | `Idempotency-Key`, `force_recompute`, `retention_mode` |
| `POST /api/v1/verify/batch` | Concurrent verification of up to 8 files per request | `X-Request-ID` |
| `GET /api/v1/specimens` | List built-in calibration test corpus (C2PA, WhatsApp JPEG, Splice, Low-SNR, Synthetic, WAV) | — |
| `POST /api/v1/specimens/{id}/verify` | Generate & run real pipeline verification on a specimen | `force_recompute` |
| `GET /api/v1/proofs` | Paginated audit ledger with verdict/search filters | `verdict`, `q`, `limit`, `offset` |
| `GET /api/v1/proofs/{proof_id}` | Fetch portable Proof Card by Proof ID | — |
| `GET /api/v1/proofs/by-hash/{sha256}` | Instant zero-reupload hash lookup | — |
| `POST /api/v1/proofs/verify` | Independent cryptographic Ed25519 signature + hash integrity check | Accepts `{ proof_card }` or `{ token }` |
| `POST /api/v1/integrations/webhooks/test` | Register/dispatch HMAC-SHA256 signed webhook event to target or internal test sink | `X-Pramaan-Signature` |
| `GET /api/v1/integrations/webhooks/deliveries` | Inspect recent webhook delivery payloads, HMAC headers & response status | — |
