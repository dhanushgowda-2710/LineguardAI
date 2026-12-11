"""Tests for SQLAlchemy persistence, Case/Analysis/Graph/Audit API, uploads, privacy, and tampering."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.db import get_analysis, get_case, get_stored_proposals
from app.main import ENGINE_VERSION, app


def _setup_temp_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    db_file = tmp_path / "data" / "test_lienguard.db"
    monkeypatch.setattr(settings, "database_path", str(db_file))
    return db_file


def test_load_s1_analyze_audit_verify_and_tamper_detection(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Create/load S1 -> analyze -> audit verify true -> tamper DB row -> verify false naming broken event."""
    db_file = _setup_temp_db(tmp_path, monkeypatch)
    client = TestClient(app)

    # Create a manual case too, then load S1
    created = client.post("/cases", json={"title": "Empty Case"})
    assert created.status_code == 201

    s1_resp = client.post("/demo/load/S1")
    assert s1_resp.status_code == 200
    case_id = s1_resp.json()["id"]

    analyze_resp = client.post(f"/cases/{case_id}/analyze")
    assert analyze_resp.status_code == 200
    analysis = analyze_resp.json()
    assert analysis["engine_version"] == ENGINE_VERSION
    assert analysis["hold_check"]["flag"] == "HOLD_EXCEEDS_DISPUTED"
    assert analysis["hold_check"]["difference"] == 11955000

    get_analysis_resp = client.get(f"/cases/{case_id}/analysis")
    assert get_analysis_resp.status_code == 200
    assert get_analysis_resp.json()["analysis_sha256"] == analysis["analysis_sha256"]

    audit_resp = client.get(f"/cases/{case_id}/audit")
    assert audit_resp.status_code == 200
    events = audit_resp.json()
    event_types = [e["event_type"] for e in events]
    assert "CASE_CREATED" in event_types
    assert "FILE_ADDED" in event_types
    assert "CHECKS_RUN" in event_types

    verify_ok = client.get(f"/cases/{case_id}/audit/verify")
    assert verify_ok.status_code == 200
    assert verify_ok.json()["valid"] is True
    assert verify_ok.json()["first_broken_seq"] is None

    # Tamper directly with audit row seq=1 in SQLite
    with sqlite3.connect(db_file) as conn:
        conn.execute(
            "UPDATE audit_events SET payload_json = ? WHERE case_id = ? AND seq = 1",
            ('{"tampered": true}', case_id),
        )
        conn.commit()

    verify_bad = client.get(f"/cases/{case_id}/audit/verify")
    assert verify_bad.status_code == 200
    bad_body = verify_bad.json()
    assert bad_body["valid"] is False
    assert bad_body["first_broken_seq"] == 1
    assert bad_body["first_broken_event_type"] == events[1]["event_type"]


def test_full_manual_case_uploads_proposals_privacy_and_delete(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Test manual case creation, privacy masking, notice/doc proposals, file naming, and DELETE cleanup."""
    db_file = _setup_temp_db(tmp_path, monkeypatch)
    client = TestClient(app)

    # 1. Create case with full account number -> only last 4 digits stored & masked everywhere
    raw_acct = "987654321098"
    create_resp = client.post(
        "/cases",
        json={
            "title": "Merchant A/c 987654321098 Review",
            "disputed_utr": "SIMUTRM1",
            "account_number": raw_acct,
        },
    )
    assert create_resp.status_code == 201
    case_data = create_resp.json()
    case_id = case_data["id"]
    assert case_data["account_last4"] == "1098"
    assert raw_acct not in json.dumps(case_data)

    # 2. Confirm notice while keeping raw extraction proposal
    notice_payload = {
        "notice": {
            "type": "DEBIT_FREEZE",
            "authority": "Cyber Cell A/c 987654321098",
            "reference_no": "REF-1",
            "disputed_amount": 45000,
            "held_amount": 500000,
            "placed_on": "2026-11-20",
            "bank": "Demo Bank",
            "complaints": [
                {"complaint_ref": "COMP-1", "disputed_amount": 45000, "utr": "SIMUTRM1"}
            ],
        },
        "proposed_notice": {"disputed_amount_paise": {"value": 45000, "confidence": 0.9}},
        "extraction_mode": "mock",
        "extraction_model": "mock-fixture",
    }
    put_notice = client.put(f"/cases/{case_id}/notice", json=notice_payload)
    assert put_notice.status_code == 200
    assert raw_acct not in json.dumps(put_notice.json())

    # 3. Upload CSV statement (USER_UPLOAD, sha256 filename under data/<case_id>/)
    csv_bytes = (
        b"date,time,description,ref,debit,credit,balance,counterparty\n"
        b"2026-11-10,10:00:00,UPI/CR/A/c 987654321098,SIMUTRM1,0,45000,500000,Ananya (fictional)\n"
    )
    csv_sha = hashlib.sha256(csv_bytes).hexdigest()
    stmt_resp = client.post(
        f"/cases/{case_id}/statement",
        files={"file": ("my_stmt.csv", csv_bytes, "text/csv")},
        data={"account_label": "Merchant A/c 987654321098"},
    )
    assert stmt_resp.status_code == 200
    assert stmt_resp.json()["statement"]["source_trust"] == "USER_UPLOAD"
    assert raw_acct not in json.dumps(stmt_resp.json())
    assert (db_file.parent / case_id / f"{csv_sha}.csv").exists()

    # 4. Upload supporting doc PDF + proposal
    pdf_bytes = b"%PDF-1.4 fake simulated invoice content"
    pdf_sha = hashlib.sha256(pdf_bytes).hexdigest()
    doc_resp = client.post(
        f"/cases/{case_id}/docs",
        files={"file": ("bill.pdf", pdf_bytes, "application/pdf")},
        data={
            "kind": "INVOICE",
            "invoice_no": "INV-1",
            "date": "2026-11-10",
            "amount_paise": "45000",
            "customer_name": "Ananya (fictional)",
            "utr": "SIMUTRM1",
            "proposed_json": json.dumps({"amount_paise": {"value": 45000, "confidence": 0.95}}),
            "extraction_mode": "mock",
        },
    )
    assert doc_resp.status_code == 200
    assert (db_file.parent / case_id / f"{pdf_sha}.pdf").exists()

    # Verify both proposed and confirmed values are stored in SQLite
    proposals = get_stored_proposals(case_id, db_path=db_file)
    assert proposals["notice_proposed"]["disputed_amount_paise"]["value"] == 45000
    assert len(proposals["docs_proposed"]) == 1

    # Verify raw account number does not exist anywhere in SQLite
    assert raw_acct not in db_file.read_bytes().decode("latin-1", errors="ignore")

    # 5. Analyze + Graph + Audit Verify
    analyze = client.post(f"/cases/{case_id}/analyze")
    assert analyze.status_code == 200
    assert analyze.json()["ledger"][0]["status"] == "CLAIMED"  # USER_UPLOAD never VERIFIED

    graph = client.get(f"/cases/{case_id}/graph")
    assert graph.status_code == 200
    assert len(graph.json()["edges"]) == 1

    assert client.get(f"/cases/{case_id}/audit/verify").json()["valid"] is True

    # 6. DELETE wipes DB rows and files
    del_resp = client.delete(f"/cases/{case_id}")
    assert del_resp.status_code == 200
    assert del_resp.json()["deleted"] is True
    assert get_case(case_id, db_path=db_file) is None
    assert get_analysis(case_id, db_path=db_file) is None
    assert not (db_file.parent / case_id).exists()


def test_upload_validation_rejects_bad_extensions_and_oversize(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Uploads reject files > 5 MB (413) and disallowed extensions (400)."""
    _setup_temp_db(tmp_path, monkeypatch)
    client = TestClient(app)

    case_id = client.post("/cases", json={"title": "Upload Checks"}).json()["id"]

    bad_ext = client.post(
        f"/cases/{case_id}/docs",
        files={"file": ("script.exe", b"MZ...", "application/octet-stream")},
    )
    assert bad_ext.status_code == 400

    too_big = b"0" * (5 * 1024 * 1024 + 1)
    oversize = client.post(
        f"/cases/{case_id}/docs",
        files={"file": ("huge.pdf", too_big, "application/pdf")},
    )
    assert oversize.status_code == 413


def test_s3_and_s7_graph_and_analysis(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """S3 analysis flags conflicting bill and S7 graph includes dashed gap edge."""
    _setup_temp_db(tmp_path, monkeypatch)
    client = TestClient(app)

    s3_id = client.post("/demo/load/S3").json()["id"]
    s3_analysis = client.post(f"/cases/{s3_id}/analyze").json()
    bill_item = next(i for i in s3_analysis["ledger"] if i["id"].startswith("r3-bill-"))
    assert bill_item["status"] == "CONFLICTING"

    s7_id = client.post("/demo/load/S7").json()["id"]
    s7_graph = client.get(f"/cases/{s7_id}/graph").json()
    gap_edges = [e for e in s7_graph["edges"] if e["is_gap"]]
    assert len(gap_edges) == 1
    assert gap_edges[0]["dashed"] is True
    assert gap_edges[0]["label"] == "No record available"


def test_loading_same_scenario_twice_preserves_supporting_docs(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Loading S1 or S3 twice in the same SQLite DB keeps supporting_docs on both cases."""
    _setup_temp_db(tmp_path, monkeypatch)
    client = TestClient(app)

    s1_a = client.post("/demo/load/S1").json()["id"]
    s1_b = client.post("/demo/load/S1").json()["id"]
    assert len(client.get(f"/cases/{s1_a}").json()["supporting_docs"]) == 1
    assert len(client.get(f"/cases/{s1_b}").json()["supporting_docs"]) == 1

    s3_a = client.post("/demo/load/S3").json()["id"]
    s3_b = client.post("/demo/load/S3").json()["id"]
    assert len(client.get(f"/cases/{s3_a}").json()["supporting_docs"]) == 1
    assert len(client.get(f"/cases/{s3_b}").json()["supporting_docs"]) == 1


def test_startup_seeds_demo_cases_and_works_offline_in_mock_mode(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Backend startup seeds demo-s1..demo-s8 and mock mode works with outbound network disabled."""
    import socket

    _setup_temp_db(tmp_path, monkeypatch)
    monkeypatch.setattr(settings, "lienguard_ai_mode", "mock")

    def _block_outbound(address, *args, **kwargs):
        host = address[0] if isinstance(address, tuple) else str(address)
        if host not in ("127.0.0.1", "localhost", "::1"):
            raise OSError(f"Network disabled in offline test (attempted {host})")
        raise OSError("Unexpected socket connection during TestClient")

    monkeypatch.setattr(socket, "create_connection", _block_outbound)

    with TestClient(app) as client:
        for sid in ("S1", "S3", "S4"):
            case_id = f"demo-{sid.lower()}"
            c_resp = client.get(f"/cases/{case_id}")
            assert c_resp.status_code == 200
            assert c_resp.json()["has_analysis"] is True
            a_resp = client.get(f"/cases/{case_id}/analysis")
            assert a_resp.status_code == 200
            g_resp = client.get(f"/cases/{case_id}/graph")
            assert g_resp.status_code == 200
            r_resp = client.get(f"/cases/{case_id}/report.pdf")
            assert r_resp.status_code == 200
            v_resp = client.get(f"/cases/{case_id}/audit/verify")
            assert v_resp.json()["valid"] is True

        ext_resp = client.post("/extract/notice", json={"text": "Debit freeze ₹450"})
        assert ext_resp.status_code == 200
        assert ext_resp.json()["ai_mode"] == "mock"
