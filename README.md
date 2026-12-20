# Pramaan (`प्रमाण`) — Photo & Voice Authenticity Verification

Pramaan ("Proof") verifies whether digital photos and voice recordings are **original, edited, or AI-generated** by combining a **Provenance-First Fast Path** (C2PA / JUMBF / XMP / EXIF inspection) with **Explainable Multi-Signal Forensics** (`ELA`, `2D FFT`, calibrated `INCONCLUSIVE` SNR guardrails, and PCM voice cadence/room-tone analysis) — issuing portable **Ed25519 + EdDSA JWT Authenticity Receipts**.

## Highlights

- **Check Media Studio (`frontend/`)**: Plain-English verification studio with drag-and-drop image & audio upload (MP3/M4A/OGG/WebM auto-decoded to 16 kHz WAV in-browser), live microphone recording with volume meter + boosted playback, interactive **Compare (0%–100%)**, **Side by Side**, **Full Image** lightbox, 2D FFT texture plates, and 6 one-click calibration examples.
- **Saved Receipts & Tamper Verifier**: Privacy-safe history (raw uploaded media is auto-deleted after analysis; only SHA-256 barcodes and signed receipts are stored), lookup by Receipt ID or SHA-256, `.pramaan.json` certificate import/export, and an interactive tamper-detection demo.
- **Developer API & Signed Webhooks (`backend/`)**: Versioned `/api/v1` FastAPI service with SHA-256 deduplication cache, SSRF-guarded URL ingestion, sliding-window rate limiting, RFC 8037 Ed25519 JWKS public key discovery, and HMAC-SHA256 webhook dispatch/verification.

## Repository Structure

```text
pramaan/
├── backend/                # FastAPI, Ed25519/JWT authority, C2PA + NumPy/Pillow forensics, SQLite store, pytest
├── frontend/               # React 19, TypeScript, Tailwind CSS v4, Web Audio PCM capture & darkroom lightbox
├── docs/ARCHITECTURE.md    # System design, PPT gap analysis, phased roadmap, and /api/v1 contract
└── .github/workflows/ci.yml
```

## Quick Start

### 1. Backend API (`http://127.0.0.1:8000`)
```bash
cd backend
pip install -r requirements.txt
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

### 2. Frontend Studio (`http://localhost:5173`)
```bash
cd frontend
pnpm install
pnpm run dev
```

### 3. Run Tests & Build
```bash
cd backend && python -m pytest -v
cd frontend && pnpm run build
```
