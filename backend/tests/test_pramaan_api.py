"""Comprehensive integration & cryptographic verification tests for Pramaan Phase 1-3."""

from __future__ import annotations

import copy
import io
import json

from PIL import Image, PngImagePlugin

from app.services.crypto import crypto_authority
from app.services.provenance import PRAMAAN_C2PA_CHUNK_KEY, _compute_image_pixel_digest
from app.services.specimens import generate_specimen


def test_health_and_jwks(client):
    health = client.get("/api/v1/health")
    assert health.status_code == 200
    body = health.json()
    assert body["status"] == "ok"
    assert body["key_id"].startswith("pramaan-ed25519-")
    assert "X-Request-ID" in health.headers

    jwks = client.get("/api/v1/.well-known/jwks.json")
    assert jwks.status_code == 200
    keys = jwks.json()["keys"]
    assert len(keys) == 1
    assert keys[0]["crv"] == "Ed25519"
    assert keys[0]["kid"] == body["key_id"]


def test_specimen_fast_path_c2pa_and_tamper_detection(client):
    # 1. C2PA Signed Specimen should take Fast Path
    resp = client.post("/api/v1/specimens/c2pa-photo-authentic/verify")
    assert resp.status_code == 200
    data = resp.json()
    card = data["proof_card"]
    assert card["claim"]["pipeline_path"] == "FAST_PATH_PROVENANCE"
    assert card["claim"]["verdict"] == "AUTHENTIC_PROVENANCE"
    assert card["claim"]["provenance"]["status"] == "valid"

    # 2. Verify Proof Card signature & JWT cleanly
    ver_ok = client.post("/api/v1/proofs/verify", json={"proof_card": card})
    assert ver_ok.status_code == 200
    assert ver_ok.json()["valid"] is True

    jwt_ok = client.post("/api/v1/proofs/verify", json={"jwt_token": card["signature"]["jwt_token"]})
    assert jwt_ok.status_code == 200
    assert jwt_ok.json()["valid"] is True

    # 3. Mutate 1 character in claim -> cryptographic verification MUST fail
    tampered = copy.deepcopy(card)
    tampered["claim"]["verdict"] = "FORENSIC_ANOMALIES_DETECTED"
    ver_fail = client.post("/api/v1/proofs/verify", json={"proof_card": tampered})
    assert ver_fail.status_code == 200
    assert ver_fail.json()["valid"] is False
    assert ver_fail.json()["signature_valid"] is False


def test_proof_json_roundtrip_with_js_float_coercion(client):
    """Ensure Proof Cards remain verifiable after JS JSON.parse/JSON.stringify drops '.0' from floats."""
    resp = client.post("/api/v1/specimens/spliced-composite-tampered/verify")
    assert resp.status_code == 200
    card = resp.json()["proof_card"]

    def coerce_whole_floats(obj):
        if isinstance(obj, dict):
            return {k: coerce_whole_floats(v) for k, v in obj.items()}
        if isinstance(obj, list):
            return [coerce_whole_floats(x) for x in obj]
        if isinstance(obj, float) and obj.is_integer():
            return int(obj)
        return obj

    js_roundtripped = coerce_whole_floats(json.loads(json.dumps(card)))
    ver = client.post("/api/v1/proofs/verify", json={"proof_card": js_roundtripped})
    assert ver.status_code == 200
    assert ver.json()["valid"] is True
    assert ver.json()["signature_valid"] is True
    assert ver.json()["payload_hash_matches"] is True


def test_embedded_c2pa_pixel_tampering_flagged(client):
    spec = generate_specimen("c2pa-photo-authentic")
    img = Image.open(io.BytesIO(spec.raw_bytes)).convert("RGB")
    original_chunk = img.info.get(PRAMAAN_C2PA_CHUNK_KEY)
    assert original_chunk

    # Flip one pixel without re-signing manifest -> pixel hash mismatch
    px = img.load()
    r, g, b = px[10, 10]
    px[10, 10] = ((r + 50) % 255, g, b)
    pnginfo = PngImagePlugin.PngInfo()
    pnginfo.add_text(PRAMAAN_C2PA_CHUNK_KEY, original_chunk)
    buf = io.BytesIO()
    img.save(buf, format="PNG", pnginfo=pnginfo)

    resp = client.post(
        "/api/v1/verify",
        files={"file": ("altered_pixel.png", buf.getvalue(), "image/png")},
    )
    assert resp.status_code == 200
    claim = resp.json()["proof_card"]["claim"]
    assert claim["verdict"] == "PROVENANCE_TAMPERED"
    assert claim["provenance"]["status"] == "tampered"


def test_calibration_specimens_and_inconclusive_guardrail(client):
    # WhatsApp compressed authentic image should NOT falsely trigger anomaly alarm
    wa = client.post("/api/v1/specimens/whatsapp-recompressed-real/verify")
    assert wa.status_code == 200
    wa_claim = wa.json()["proof_card"]["claim"]
    assert wa_claim["pipeline_path"] == "FORENSIC_FALLBACK"
    assert wa_claim["verdict"] in ("LIKELY_AUTHENTIC_SIGNALS", "INCONCLUSIVE")
    assert wa.json()["artifacts"]["ela_heatmap_b64"].startswith("data:image/png;base64,")
    assert len(wa.json()["artifacts"]["radial_spectrum"]) > 10

    # Forged spliced receipt should trigger FORENSIC_ANOMALIES_DETECTED + ELA hotspots
    splice = client.post("/api/v1/specimens/spliced-composite-tampered/verify")
    assert splice.status_code == 200
    sp_data = splice.json()
    assert sp_data["proof_card"]["claim"]["verdict"] == "FORENSIC_ANOMALIES_DETECTED"
    assert len(sp_data["artifacts"]["ela_hotspots"]) >= 1

    # Low SNR tiny thumbnail must enforce INCONCLUSIVE guardrail
    low_snr = client.post("/api/v1/specimens/low-snr-screenshot/verify")
    assert low_snr.status_code == 200
    assert low_snr.json()["proof_card"]["claim"]["verdict"] == "INCONCLUSIVE"
    assert low_snr.json()["proof_card"]["claim"]["forensic_snr"] < 0.42

    # Disclosed AI Art must resolve to PROVENANCE_AI_DISCLOSED
    ai_art = client.post("/api/v1/specimens/disclosed-ai-art-eu/verify")
    assert ai_art.status_code == 200
    assert ai_art.json()["proof_card"]["claim"]["verdict"] == "PROVENANCE_AI_DISCLOSED"

    # Audio WAV Phase 2 baseline (Natural vs Cloned + playable audio preview)
    audio = client.post("/api/v1/specimens/voice-memo-sample/verify")
    assert audio.status_code == 200
    au_data = audio.json()
    assert au_data["proof_card"]["claim"]["pipeline_path"] == "AUDIO_BASELINE"
    assert au_data["proof_card"]["claim"]["verdict"] == "LIKELY_AUTHENTIC_SIGNALS"
    assert len(au_data["artifacts"]["audio_waveform"]) > 20
    assert au_data["artifacts"]["audio_preview_b64"].startswith("data:audio/wav;base64,")

    cloned_audio = client.post("/api/v1/specimens/cloned-voice-sample/verify")
    assert cloned_audio.status_code == 200
    assert cloned_audio.json()["proof_card"]["claim"]["verdict"] == "FORENSIC_ANOMALIES_DETECTED"


def test_voice_checker_24bit_and_short_clip_guardrail(client):
    import struct
    import wave

    # 1. 24-bit PCM WAV should decode cleanly
    sr = 16000
    buf24 = io.BytesIO()
    with wave.open(buf24, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(3)
        wf.setframerate(sr)
        frames = bytearray()
        for i in range(sr):  # 1 second
            val = int(1800000 * ((i % 90) / 90.0 - 0.5))
            frames.extend(struct.pack("<i", val)[:3])
        wf.writeframes(bytes(frames))

    r24 = client.post("/api/v1/verify", files={"file": ("voice_24bit.wav", buf24.getvalue(), "audio/wav")})
    assert r24.status_code == 200
    assert r24.json()["proof_card"]["claim"]["pipeline_path"] == "AUDIO_BASELINE"

    # 2. Ultra-short 0.2s quiet WAV -> INCONCLUSIVE guardrail
    buf_short = io.BytesIO()
    with wave.open(buf_short, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(b"\x00\x00" * int(sr * 0.2))

    r_short = client.post("/api/v1/verify", files={"file": ("tiny_silent.wav", buf_short.getvalue(), "audio/wav")})
    assert r_short.status_code == 200
    assert r_short.json()["proof_card"]["claim"]["verdict"] == "INCONCLUSIVE"

    # 3. Raw MP3 bytes sent directly without browser transcoding return clear audio guidance
    r_mp3 = client.post("/api/v1/verify", files={"file": ("note.mp3", b"ID3dummy", "audio/mpeg")})
    assert r_mp3.status_code == 422
    assert "PCM WAV" in r_mp3.json()["detail"]


def test_sha256_deduplication_and_ledger_lookup(client):
    first = client.post("/api/v1/specimens/whatsapp-recompressed-real/verify")
    assert first.status_code == 200
    proof_id = first.json()["proof_card"]["claim"]["proof_id"]
    sha = first.json()["proof_card"]["claim"]["asset"]["sha256"]

    # Second identical call hits SHA-256 deduplication cache
    second = client.post("/api/v1/specimens/whatsapp-recompressed-real/verify")
    assert second.status_code == 200
    assert second.json()["cache_hit"] is True
    assert second.json()["proof_card"]["claim"]["proof_id"] == proof_id

    by_hash = client.get(f"/api/v1/proofs/by-hash/{sha}")
    assert by_hash.status_code == 200
    assert by_hash.json()["proof_card"]["claim"]["proof_id"] == proof_id

    ledger = client.get("/api/v1/proofs")
    assert ledger.status_code == 200
    assert ledger.json()["total"] >= 1
    assert ledger.json()["stats"]["total"] >= 1

    # Delete endpoint removes receipt cleanly
    spec_del = client.post("/api/v1/specimens/low-snr-screenshot/verify")
    del_id = spec_del.json()["proof_card"]["claim"]["proof_id"]
    del_resp = client.delete(f"/api/v1/proofs/{del_id}")
    assert del_resp.status_code == 200
    assert del_resp.json()["deleted"] is True
    assert client.get(f"/api/v1/proofs/{del_id}").status_code == 404


def test_auth_register_login_demo_and_session_jwt(client):
    # 1. Demo login works instantaneously
    demo = client.post("/api/v1/auth/demo")
    assert demo.status_code == 200
    demo_body = demo.json()
    assert demo_body["user"]["is_demo"] is True
    assert demo_body["user"]["email"] == "demo@pramaan.app"

    me_demo = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {demo_body['access_token']}"},
    )
    assert me_demo.status_code == 200
    assert me_demo.json()["email"] == "demo@pramaan.app"

    # 2. Register new account + duplicate conflict + login
    reg = client.post(
        "/api/v1/auth/register",
        json={
            "email": "reporter@newsroom.org",
            "password": "strongpassword123",
            "full_name": "Meera Nair",
            "role": "Journalist / Fact-Checker",
        },
    )
    assert reg.status_code == 200
    assert reg.json()["user"]["full_name"] == "Meera Nair"

    dup = client.post(
        "/api/v1/auth/register",
        json={
            "email": "reporter@newsroom.org",
            "password": "strongpassword123",
            "full_name": "Meera Nair",
            "role": "Journalist / Fact-Checker",
        },
    )
    assert dup.status_code == 409

    bad_pw = client.post(
        "/api/v1/auth/login",
        json={"email": "reporter@newsroom.org", "password": "wrong"},
    )
    assert bad_pw.status_code == 401

    ok_login = client.post(
        "/api/v1/auth/login",
        json={"email": "reporter@newsroom.org", "password": "strongpassword123"},
    )
    assert ok_login.status_code == 200
    token = ok_login.json()["access_token"]

    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json()["email"] == "reporter@newsroom.org"


def test_ssrf_url_guard_and_batch_and_webhooks(client):
    # Localhost & private IP URLs must be rejected
    for bad_url in ("http://127.0.0.1:8000/secret.png", "http://localhost/img.jpg", "file:///etc/passwd"):
        r = client.post("/api/v1/verify", json={"source_url": bad_url})
        assert r.status_code == 400

    # Batch verification
    s1 = generate_specimen("whatsapp-recompressed-real")
    s2 = generate_specimen("voice-memo-sample")
    batch = client.post(
        "/api/v1/verify/batch",
        files=[
            ("files", (s1.filename, s1.raw_bytes, s1.mime_type)),
            ("files", (s2.filename, s2.raw_bytes, s2.mime_type)),
        ],
    )
    assert batch.status_code == 200
    bdata = batch.json()
    assert bdata["total"] == 2
    assert bdata["succeeded"] == 2

    # HMAC-SHA256 signed webhook test delivery against internal sink
    wh = client.post("/api/v1/integrations/webhooks/test", json={"event_type": "pramaan.proof.issued"})
    assert wh.status_code == 200
    wdata = wh.json()
    assert wdata["status_code"] == 200
    assert wdata["hmac_valid"] is True

    deliveries = client.get("/api/v1/integrations/webhooks/deliveries")
    assert deliveries.status_code == 200
    assert len(deliveries.json()) >= 1
