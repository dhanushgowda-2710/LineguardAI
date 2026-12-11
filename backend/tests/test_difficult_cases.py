"""Difficult-cases QA checklist tests (items 1-9)."""

from __future__ import annotations

import datetime as dt
import io
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader

from app.config import settings
from app.engine.coverage import coverage
from app.engine.reconcile import reconcile
from app.main import app
from app.sample_data.loader import load_scenario_as_case
from app.schemas import DocKind, LedgerStatus, SourceTrust, SupportingDoc

FORBIDDEN_WORDS_RE = re.compile(r"\b(innocent|guilty|exonerate|unfreeze|risk\s+score)\b", re.I)

APPROVED_DISCLAIMER_SENTENCES = [
    "This report does not decide innocence.",
    "LienGuard organises evidence. It does not decide innocence and cannot release money.",
    "Organises evidence only. Not legal advice. Does not decide innocence or release money.",
]


def _strip_approved_disclaimers(text: str) -> str:
    cleaned = text
    for sentence in APPROVED_DISCLAIMER_SENTENCES:
        cleaned = cleaned.replace(sentence, "")
    return cleaned


def _extract_pdf_text(pdf_bytes: bytes) -> str:
    reader = PdfReader(io.BytesIO(pdf_bytes))
    return "\n".join((page.extract_text() or "") for page in reader.pages)


def test_1_fake_bill_plus_edited_screenshot_never_verified() -> None:
    """1. Fake bill + edited screenshot (USER_UPLOAD): never VERIFIED; CONFLICTING reasons named."""
    case = load_scenario_as_case("S3")
    assert case is not None and case.statement is not None

    # Simulate an edited screenshot/upload statement + fake bill (S3)
    uploaded_stmt = case.statement.model_copy(update={"source_trust": SourceTrust.USER_UPLOAD})
    edited_screenshot = SupportingDoc(
        id="doc-edited-screenshot",
        kind=DocKind.OTHER,
        filename="edited_upi_screenshot.png",
        date=dt.date(2026, 11, 5),
        amount=1500000,
        customer_name="Vikram Trading Co (fictional)",
        file_sha256="a" * 64,
        source_trust=SourceTrust.USER_UPLOAD,
    )
    edited_case = case.model_copy(
        update={
            "statement": uploaded_stmt,
            "supporting_docs": [*case.supporting_docs, edited_screenshot],
        }
    )

    ledger, _ = reconcile(edited_case)
    assert not any(item.status == LedgerStatus.VERIFIED for item in ledger)
    conflicting = [item for item in ledger if item.status == LedgerStatus.CONFLICTING]
    assert len(conflicting) >= 1
    assert "date" in conflicting[0].verified_what
    assert "customer_name" in conflicting[0].verified_what


def test_2_genuine_sale_no_bill_not_suspicious_only_missing_record() -> None:
    """2. Genuine sale, no bill (S8): not marked suspicious; only neutral MissingRecord notes."""
    case = load_scenario_as_case("S8")
    assert case is not None

    ledger, missing = reconcile(case)
    assert not any(item.status == LedgerStatus.CONFLICTING for item in ledger)
    assert any("no sale record supplied" in m.description.lower() for m in missing)
    for m in missing:
        assert "suspicious" not in m.description.lower()
        assert "wrongdoing" in m.note.lower()


def test_3_genuine_sale_paid_with_stolen_money_report_does_not_decide_innocence(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """3. Consistent ledger still includes exact sentence 'This report does not decide innocence.'"""
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "dc3.db"))
    client = TestClient(app)

    cid = client.post("/demo/load/S1").json()["id"]
    analysis = client.post(f"/cases/{cid}/analyze").json()
    assert not any(item["status"] == "CONFLICTING" for item in analysis["ledger"])

    rep_text = _extract_pdf_text(client.get(f"/cases/{cid}/report.pdf").content)
    assert "This report does not decide innocence." in rep_text


def test_4_several_accounts_graph_shows_gaps_where_no_record_exists(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """4. Multi-account upstream trail (S7) shows dashed gap where no record exists."""
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "dc4.db"))
    client = TestClient(app)

    cid = client.post("/demo/load/S7").json()["id"]
    graph = client.get(f"/cases/{cid}/graph").json()
    gap_edges = [e for e in graph["edges"] if e["is_gap"]]
    assert len(gap_edges) == 1
    assert gap_edges[0]["dashed"] is True
    assert gap_edges[0]["label"] == "No record available"


def test_5_mixed_funds_coverage_includes_fungibility_phrase() -> None:
    """5. Mixed funds: coverage text includes 'does not identify which rupees'."""
    case = load_scenario_as_case("S1")
    assert case is not None and case.statement is not None and case.notice is not None
    credit = next(r for r in case.statement.rows if r.ref == "SIMUTRS1DISP001")
    cov = coverage(case.statement, credit, case.notice.disputed_amount)
    assert "does not identify which rupees" in cov.summary.lower()
    assert "does not identify which rupees" in cov.fungibility_note.lower()


def test_6_several_complaints_amounts_separate_and_overlaps_flagged(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """6. Several complaints (S5): amounts kept separate and UTR overlap flagged."""
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "dc6.db"))
    client = TestClient(app)

    case_data = client.post("/demo/load/S5").json()
    complaints = case_data["notice"]["complaints"]
    assert len(complaints) == 3
    assert [c["disputed_amount"] for c in complaints] == [120000, 80000, 150000]

    analysis = client.post(f"/cases/{case_data['id']}/analyze").json()
    overlap_items = [
        item for item in analysis["ledger"] if item["id"].startswith("r4-dup-complaint-utr-")
    ]
    assert len(overlap_items) == 1
    assert overlap_items[0]["status"] == "CONFLICTING"
    assert "kept separate" in overlap_items[0]["verified_what"].lower()


def test_7_no_release_recommendation_and_no_forbidden_words_in_generated_text(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """7. Scan UI strings, reports, and letters for forbidden words outside approved disclaimers."""
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "dc7.db"))
    client = TestClient(app)

    # Scan all S1-S8 reports and letters
    for sid in ("S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8"):
        cid = client.post(f"/demo/load/{sid}").json()["id"]
        client.post(f"/cases/{cid}/analyze")
        for url in (
            f"/cases/{cid}/report.pdf",
            f"/cases/{cid}/letters/hold_details.pdf",
            f"/cases/{cid}/letters/hold_review.pdf",
        ):
            raw_text = _extract_pdf_text(client.get(url).content)
            stripped = _strip_approved_disclaimers(raw_text)
            match = FORBIDDEN_WORDS_RE.search(stripped)
            assert match is None, f"Forbidden word '{match.group(0)}' found in {sid} {url}"
            assert "recommend release" not in raw_text.lower()
            assert "must release" not in raw_text.lower()

    # Scan all frontend UI source strings (excluding comments/imports, checking string literals)
    frontend_src = Path(__file__).resolve().parents[2] / "frontend" / "src"
    for ts_file in [*frontend_src.rglob("*.ts"), *frontend_src.rglob("*.tsx")]:
        content = ts_file.read_text(encoding="utf-8")
        stripped = _strip_approved_disclaimers(content)
        match = FORBIDDEN_WORDS_RE.search(stripped)
        assert match is None, f"Forbidden word '{match.group(0)}' found in {ts_file}"


def test_8_user_upload_statement_zero_verified_items() -> None:
    """8. Statement is a USER_UPLOAD: zero VERIFIED items."""
    case = load_scenario_as_case("S1")
    assert case is not None and case.statement is not None
    user_case = case.model_copy(
        update={
            "statement": case.statement.model_copy(
                update={"source_trust": SourceTrust.USER_UPLOAD}
            )
        }
    )
    ledger, _ = reconcile(user_case)
    assert len(ledger) >= 2
    assert all(item.status != LedgerStatus.VERIFIED for item in ledger)


def test_9_no_statement_incomplete_shown_everywhere(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """9. No statement (S6): 'incomplete' appears in analysis, coverage, missing, and PDF report."""
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "dc9.db"))
    client = TestClient(app)

    cid = client.post("/demo/load/S6").json()["id"]
    analysis = client.post(f"/cases/{cid}/analyze").json()
    assert analysis["incomplete"] is True
    assert "incomplete" in (analysis["incomplete_reason"] or "").lower()
    assert "incomplete" in analysis["coverage"]["summary"].lower()
    assert any("incomplete" in m["description"].lower() for m in analysis["missing_records"])

    rep_text = _extract_pdf_text(client.get(f"/cases/{cid}/report.pdf").content)
    assert "incomplete" in rep_text.lower()
