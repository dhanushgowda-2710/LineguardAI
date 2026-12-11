"""Tests for AI notice and invoice extraction (mock mode, fallback, and live test)."""

from __future__ import annotations

import os
import sqlite3
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.ai import extract
from app.config import settings
from app.main import app


def _assert_field_shape(field_dict: dict) -> None:
    assert set(field_dict.keys()) == {"value", "confidence", "evidence_text"}
    assert 0.0 <= field_dict["confidence"] <= 1.0


def test_mock_extract_notice_s1_and_s3() -> None:
    """Mock mode returns schema-valid S1 and S3 notice fixtures."""
    s1 = extract.extract_notice("Debit freeze notice for Ravi's Chai Corner SIMUTRS1DISP001")
    assert s1.ai_mode == "mock"
    assert s1.status_flag is None
    assert s1.requires_human_confirmation is True
    assert s1.disputed_amount_paise.value == 45000
    assert s1.held_amount_paise.value == 12000000
    assert s1.disputed_utr.value == "SIMUTRS1DISP001"
    assert s1.disputed_amount_paise.evidence_text

    s3 = extract.extract_notice("Lien advice Kiran Electronics SIM-NCCRP-2026-3003")
    assert s3.disputed_amount_paise.value == 1500000
    assert s3.held_amount_paise.value == 1500000
    assert s3.disputed_utr.value == "SIMUTRS3DISP001"


def test_mock_extract_invoice_s1_and_s3() -> None:
    """Mock mode returns schema-valid S1 and S3 invoice fixtures."""
    s1 = extract.extract_invoice("Ravi's Chai Corner bill SIM-RCC-104")
    assert s1.invoice_no.value == "SIM-RCC-104"
    assert s1.amount_paise.value == 45000
    assert s1.customer_name.value == "Ananya Sharma (fictional)"

    s3 = extract.extract_invoice("Kiran Electronics invoice SIM-KE-301 Vikram Trading Co")
    assert s3.invoice_no.value == "SIM-KE-301"
    assert s3.amount_paise.value == 1500000
    assert s3.utr.value is None
    assert s3.utr.confidence == 0.0


def test_extract_endpoints_accept_text_and_file_without_db_writes(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """POST /extract/notice and /extract/invoice return proposals only and write nothing to DB."""
    db_file = tmp_path / "no_writes.db"
    monkeypatch.setattr(settings, "database_path", str(db_file))
    monkeypatch.setattr(settings, "lienguard_ai_mode", "mock")

    client = TestClient(app)

    resp_json = client.post(
        "/extract/notice",
        json={"text": "Debit freeze SIM-NCCRP-2026-1001 ₹450 frozen ₹1,20,000"},
    )
    assert resp_json.status_code == 200
    body = resp_json.json()
    assert body["ai_mode"] == "mock"
    assert body["requires_human_confirmation"] is True
    for field_name in (
        "notice_type",
        "authority",
        "reference_no",
        "bank",
        "placed_on",
        "disputed_utr",
        "disputed_amount_printed",
        "disputed_amount_paise",
        "held_amount_printed",
        "held_amount_paise",
    ):
        _assert_field_shape(body[field_name])

    resp_file = client.post(
        "/extract/invoice",
        files={"file": ("bill.txt", b"Bill SIM-RCC-104 for Rs 450", "text/plain")},
    )
    assert resp_file.status_code == 200
    inv_body = resp_file.json()
    assert inv_body["amount_paise"]["value"] == 45000

    # Verify nothing was written to SQLite
    if db_file.exists():
        with sqlite3.connect(db_file) as conn:
            count = conn.execute("SELECT COUNT(*) FROM cases").fetchone()[0]
        assert count == 0


def test_live_malformed_model_output_handled_gracefully(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Malformed Gemini output returns empty fields with AI unavailable flag and never crashes."""
    monkeypatch.setattr(settings, "lienguard_ai_mode", "live")
    monkeypatch.setattr(settings, "gemini_api_key", "fake-key")
    monkeypatch.setattr(settings, "gemini_model", "fake-model")

    class FakeModels:
        def generate_content(self, **kwargs):
            return SimpleNamespace(text="{not valid json at all")

    class FakeClient:
        def __init__(self, **kwargs):
            self.models = FakeModels()

    monkeypatch.setattr(extract.genai, "Client", FakeClient)

    result = extract.extract_notice("Some notice text")
    assert result.ai_mode == "live"
    assert result.status_flag == extract.AI_UNAVAILABLE_FLAG
    assert result.disputed_amount_paise.value is None
    assert result.disputed_amount_paise.confidence == 0.0


def test_live_timeout_or_missing_config_returns_unavailable_flag(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Missing key/model or timeout > 10s returns empty fields with AI unavailable flag."""
    monkeypatch.setattr(settings, "lienguard_ai_mode", "live")
    monkeypatch.setattr(settings, "gemini_api_key", "")
    monkeypatch.setattr(settings, "gemini_model", "")

    res = extract.extract_invoice("Some bill")
    assert res.status_flag == extract.AI_UNAVAILABLE_FLAG
    assert res.amount_paise.value is None


def test_instruction_contains_required_rules() -> None:
    """Prompt constants and docs/ai_prompts.md contain all required rules."""
    for required in (
        "extract only what is printed",
        "return null if absent",
        "do not infer or guess amounts",
        "copy the evidence text",
        "dates in iso format",
        "amounts as printed plus a parsed integer in paise",
    ):
        assert required in extract.NOTICE_EXTRACTION_INSTRUCTION.lower()
        assert required in extract.INVOICE_EXTRACTION_INSTRUCTION.lower()

    doc_path = Path(__file__).resolve().parents[2] / "docs" / "ai_prompts.md"
    doc_text = doc_path.read_text(encoding="utf-8").lower()
    assert "extract only what is printed" in doc_text
    assert "amounts as printed plus a parsed integer in paise" in doc_text


@pytest.mark.skipif(
    not os.getenv("GEMINI_API_KEY") or not os.getenv("GEMINI_MODEL"),
    reason="GEMINI_API_KEY and GEMINI_MODEL must be set to run live Gemini test",
)
def test_live_gemini_extraction(monkeypatch: pytest.MonkeyPatch) -> None:
    """Live integration test against Gemini structured output (skipped without env vars)."""
    monkeypatch.setattr(settings, "lienguard_ai_mode", "live")
    monkeypatch.setattr(settings, "gemini_api_key", os.environ["GEMINI_API_KEY"])
    monkeypatch.setattr(settings, "gemini_model", os.environ["GEMINI_MODEL"])

    res = extract.extract_notice(
        "Bank: Demo National Bank (Simulated). Reference No: SIM-TEST-1. "
        "Notice Date: 2026-11-20. Disputed UTR: SIMUTR999. Disputed Amount: ₹450."
    )
    assert res.ai_mode == "live"
    assert res.status_flag is None
    assert res.disputed_amount_paise.value == 45000


def test_custom_text_extraction_populates_notice_and_invoice_fields() -> None:
    """Free-text bank notices and receipts auto-extract real fields cleanly in mock mode."""
    notice_res = extract.extract_notice(
        "Debit Freeze Notice\nBank: HDFC Bank\n"
        "Issuing Authority: South Cyber Crime Police Station\n"
        "Acknowledgement No: NCCRP-2026-77441\n"
        "Date: 15/03/2026\nUTR: 604512349876\n"
        "Disputed Amount: Rs. 2,500\nFreeze Amount: ₹50,000"
    )
    assert notice_res.notice_type.value == "DEBIT_FREEZE"
    assert notice_res.bank.value == "HDFC Bank"
    assert notice_res.reference_no.value == "NCCRP-2026-77441"
    assert notice_res.placed_on.value == "2026-03-15"
    assert notice_res.disputed_utr.value == "604512349876"
    assert notice_res.disputed_amount_paise.value == 250000
    assert notice_res.held_amount_paise.value == 5000000

    inv_res = extract.extract_invoice(
        "Tax Invoice\nInvoice No: INV-HDFC-99\nDate: 2026-03-12\n"
        "Customer Name: Meera Traders\nUTR: 604512349876\nGrand Total: ₹2,500"
    )
    assert inv_res.doc_kind.value == "INVOICE"
    assert inv_res.invoice_no.value == "INV-HDFC-99"
    assert inv_res.date.value == "2026-03-12"
    assert inv_res.customer_name.value == "Meera Traders"
    assert inv_res.amount_paise.value == 250000
