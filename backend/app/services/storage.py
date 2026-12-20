"""SQLite hash-deduplicated audit ledger and webhook delivery log."""

from __future__ import annotations

import json
import sqlite3
import threading
from pathlib import Path
from typing import Optional

from app.config import settings
from app.schemas import (
    ForensicArtifacts,
    LedgerEntrySummary,
    LedgerListResponse,
    LedgerStats,
    SignedProofCard,
    WebhookDeliveryRecord,
)


class AuditStore:
    """Thread-safe SQLite store retaining only SHA-256 hashes, signed Proof Cards, and delivery telemetry."""

    def __init__(self, db_path: Path = settings.db_path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS proofs (
                    proof_id TEXT PRIMARY KEY,
                    sha256 TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    modality TEXT NOT NULL,
                    verdict TEXT NOT NULL,
                    verdict_label TEXT NOT NULL,
                    pipeline_path TEXT NOT NULL,
                    confidence REAL NOT NULL,
                    forensic_snr REAL NOT NULL,
                    issued_at TEXT NOT NULL,
                    verification_count INTEGER NOT NULL DEFAULT 1,
                    proof_card_json TEXT NOT NULL,
                    artifacts_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_proofs_sha256 ON proofs(sha256);
                CREATE INDEX IF NOT EXISTS idx_proofs_issued_at ON proofs(issued_at DESC);

                CREATE TABLE IF NOT EXISTS webhook_deliveries (
                    delivery_id TEXT PRIMARY KEY,
                    event_type TEXT NOT NULL,
                    target_url TEXT NOT NULL,
                    proof_id TEXT NOT NULL,
                    status_code INTEGER NOT NULL,
                    hmac_valid INTEGER,
                    signature_header TEXT NOT NULL,
                    latency_ms REAL NOT NULL,
                    payload_json TEXT NOT NULL,
                    response_body TEXT NOT NULL,
                    delivered_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_webhooks_delivered_at ON webhook_deliveries(delivered_at DESC);

                CREATE TABLE IF NOT EXISTS users (
                    user_id TEXT PRIMARY KEY,
                    email TEXT NOT NULL UNIQUE,
                    full_name TEXT NOT NULL,
                    role TEXT NOT NULL,
                    password_hash TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
                """
            )

    def save_proof(self, card: SignedProofCard, artifacts: ForensicArtifacts) -> None:
        c = card.claim
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO proofs (
                    proof_id, sha256, filename, modality, verdict, verdict_label,
                    pipeline_path, confidence, forensic_snr, issued_at, verification_count,
                    proof_card_json, artifacts_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                ON CONFLICT(proof_id) DO UPDATE SET
                    proof_card_json = excluded.proof_card_json,
                    artifacts_json = excluded.artifacts_json
                """,
                (
                    c.proof_id,
                    c.asset.sha256,
                    c.asset.filename,
                    c.asset.modality,
                    c.verdict,
                    c.verdict_label,
                    c.pipeline_path,
                    c.confidence,
                    c.forensic_snr,
                    c.issued_at,
                    card.model_dump_json(),
                    artifacts.model_dump_json(),
                ),
            )

    def get_by_sha256(self, sha256: str, increment_hit: bool = False) -> Optional[tuple[SignedProofCard, ForensicArtifacts]]:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT proof_id, proof_card_json, artifacts_json FROM proofs WHERE sha256 = ? ORDER BY issued_at DESC LIMIT 1",
                (sha256,),
            ).fetchone()
            if not row:
                return None
            if increment_hit:
                conn.execute(
                    "UPDATE proofs SET verification_count = verification_count + 1 WHERE proof_id = ?",
                    (row["proof_id"],),
                )
            card = SignedProofCard.model_validate_json(row["proof_card_json"])
            artifacts = ForensicArtifacts.model_validate_json(row["artifacts_json"])
            return card, artifacts

    def get_by_proof_id(self, proof_id: str) -> Optional[tuple[SignedProofCard, ForensicArtifacts]]:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT proof_card_json, artifacts_json FROM proofs WHERE proof_id = ?",
                (proof_id,),
            ).fetchone()
            if not row:
                return None
            return (
                SignedProofCard.model_validate_json(row["proof_card_json"]),
                ForensicArtifacts.model_validate_json(row["artifacts_json"]),
            )

    def list_proofs(
        self,
        verdict: Optional[str] = None,
        modality: Optional[str] = None,
        query: Optional[str] = None,
        limit: int = 25,
        offset: int = 0,
    ) -> LedgerListResponse:
        clauses: list[str] = []
        params: list[object] = []
        if verdict and verdict != "ALL":
            clauses.append("verdict = ?")
            params.append(verdict)
        if modality and modality in ("image", "audio"):
            clauses.append("modality = ?")
            params.append(modality)
        if query:
            like = f"%{query.strip()}%"
            clauses.append("(proof_id LIKE ? OR sha256 LIKE ? OR filename LIKE ?)")
            params.extend([like, like, like])

        where_sql = ("WHERE " + " AND ".join(clauses)) if clauses else ""
        with self._lock, self._connect() as conn:
            total = conn.execute(f"SELECT COUNT(*) AS cnt FROM proofs {where_sql}", params).fetchone()["cnt"]
            rows = conn.execute(
                f"""
                SELECT proof_id, sha256, filename, modality, verdict, verdict_label,
                       pipeline_path, confidence, forensic_snr, issued_at, verification_count
                FROM proofs
                {where_sql}
                ORDER BY issued_at DESC
                LIMIT ? OFFSET ?
                """,
                [*params, limit, offset],
            ).fetchall()
            stat_rows = conn.execute(
                "SELECT verdict, COUNT(*) AS cnt FROM proofs GROUP BY verdict"
            ).fetchall()

        counts = {r["verdict"]: int(r["cnt"]) for r in stat_rows}
        stats = LedgerStats(
            total=sum(counts.values()),
            authentic_or_natural=counts.get("AUTHENTIC_PROVENANCE", 0) + counts.get("LIKELY_AUTHENTIC_SIGNALS", 0),
            flagged_or_tampered=(
                counts.get("FORENSIC_ANOMALIES_DETECTED", 0)
                + counts.get("PROVENANCE_TAMPERED", 0)
                + counts.get("PROVENANCE_AI_DISCLOSED", 0)
            ),
            inconclusive=counts.get("INCONCLUSIVE", 0),
        )
        items = [LedgerEntrySummary(**dict(r)) for r in rows]
        return LedgerListResponse(total=int(total), items=items, stats=stats)

    def delete_proof(self, proof_id: str) -> bool:
        with self._lock, self._connect() as conn:
            cur = conn.execute("DELETE FROM proofs WHERE proof_id = ?", (proof_id,))
            return cur.rowcount > 0

    def save_webhook_delivery(self, record: WebhookDeliveryRecord) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO webhook_deliveries (
                    delivery_id, event_type, target_url, proof_id, status_code,
                    hmac_valid, signature_header, latency_ms, payload_json, response_body, delivered_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    record.delivery_id,
                    record.event_type,
                    record.target_url,
                    record.proof_id,
                    record.status_code,
                    1 if record.hmac_valid is True else (0 if record.hmac_valid is False else None),
                    record.signature_header,
                    record.latency_ms,
                    json.dumps(record.payload),
                    record.response_body,
                    record.delivered_at,
                ),
            )

    def list_webhook_deliveries(self, limit: int = 20) -> list[WebhookDeliveryRecord]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT delivery_id, event_type, target_url, proof_id, status_code,
                       hmac_valid, signature_header, latency_ms, payload_json, response_body, delivered_at
                FROM webhook_deliveries
                ORDER BY delivered_at DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        results: list[WebhookDeliveryRecord] = []
        for r in rows:
            hmac_val = None if r["hmac_valid"] is None else bool(r["hmac_valid"])
            results.append(
                WebhookDeliveryRecord(
                    delivery_id=r["delivery_id"],
                    event_type=r["event_type"],
                    target_url=r["target_url"],
                    proof_id=r["proof_id"],
                    status_code=r["status_code"],
                    hmac_valid=hmac_val,
                    signature_header=r["signature_header"],
                    latency_ms=r["latency_ms"],
                    payload=json.loads(r["payload_json"]),
                    response_body=r["response_body"],
                    delivered_at=r["delivered_at"],
                )
            )
        return results


    def create_user(
        self,
        user_id: str,
        email: str,
        full_name: str,
        role: str,
        password_hash: str,
        created_at: str,
    ) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO users (user_id, email, full_name, role, password_hash, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (user_id, email.lower().strip(), full_name.strip(), role.strip(), password_hash, created_at),
            )

    def get_user_by_email(self, email: str) -> Optional[dict[str, str]]:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT user_id, email, full_name, role, password_hash, created_at FROM users WHERE email = ?",
                (email.lower().strip(),),
            ).fetchone()
        return dict(row) if row else None


audit_store = AuditStore()
