"""Tests for ReportLab PDF reports and draft request letters across S1-S8."""

from __future__ import annotations

import io
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader

from app.config import settings
from app.main import app
from app.reports.fonts import FOOTER_TEXT

SCENARIO_IDS = ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8"]


def _extract_pdf_pages(pdf_bytes: bytes) -> list[str]:
    reader = PdfReader(io.BytesIO(pdf_bytes))
    return [page.extract_text() or "" for page in reader.pages]


def test_all_pdfs_s1_to_s8_generate_and_verify_rules(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """All report and letter PDFs for S1-S8 generate cleanly and pass content rules."""
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "reports_test.db"))
    client = TestClient(app)

    for sid in SCENARIO_IDS:
        case_id = client.post(f"/demo/load/{sid}").json()["id"]
        ana = client.post(f"/cases/{case_id}/analyze")
        assert ana.status_code == 200

        rep_resp = client.get(f"/cases/{case_id}/report.pdf")
        assert rep_resp.status_code == 200
        assert rep_resp.headers["content-type"] == "application/pdf"
        assert rep_resp.content.startswith(b"%PDF-")

        rep_pages = _extract_pdf_pages(rep_resp.content)
        assert len(rep_pages) >= 1
        full_rep_text = "\n".join(rep_pages)

        for page_txt in rep_pages:
            assert "SIMULATED DEMO DATA" in page_txt
            assert FOOTER_TEXT in page_txt

        for heading in (
            "1. Case Summary",
            "2. What the Notice Says",
            "3. Amount Reconciliation Table",
            "4. Evidence Ledger",
            "5. Hold Check",
            "6. Coverage Check",
            "7. Observations",
            "8. Deadline Notes",
            "9. Missing Records",
            "10. Questions for the Reviewer",
            "11. Integrity",
            "12. Limits",
        ):
            assert heading in full_rep_text

        assert "UNVERIFIED" in full_rep_text
        assert "unlawful" not in full_rep_text.lower()

        if sid == "S1":
            assert "₹1,20,000" in full_rep_text
            assert "₹450" in full_rep_text
            assert "VERIFIED" in full_rep_text
        if sid == "S3":
            assert "CONFLICTING" in full_rep_text
        if sid == "S6":
            assert "incomplete" in full_rep_text.lower()

        for kind in ("hold_details", "hold_review"):
            let_resp = client.get(f"/cases/{case_id}/letters/{kind}.pdf")
            assert let_resp.status_code == 200
            assert let_resp.headers["content-type"] == "application/pdf"
            let_pages = _extract_pdf_pages(let_resp.content)
            assert len(let_pages) >= 1
            let_text = "\n".join(let_pages)
            assert "DRAFT - review before sending" in let_text
            assert "SIMULATED DEMO DATA" in let_text
            assert FOOTER_TEXT in let_text
            assert "we request" in let_text.lower()
            assert "we demand" not in let_text.lower()
            assert "unlawful" not in let_text.lower()
            if sid == "S3" and kind == "hold_review":
                assert "CONFLICTING" in let_text

        audit_events = client.get(f"/cases/{case_id}/audit").json()
        report_events = [e for e in audit_events if e["event_type"] == "REPORT_GENERATED"]
        assert len(report_events) == 3
        assert all("report_sha256" in e["payload"] for e in report_events)

        verify_resp = client.get(f"/cases/{case_id}/audit/verify").json()
        assert verify_resp["valid"] is True
