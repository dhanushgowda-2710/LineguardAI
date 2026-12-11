"""Tests for deterministic reconciliation rules R1-R5."""

from __future__ import annotations

from app.engine.reconcile import (
    BILL_CONSISTENT_VERIFIED_WHAT,
    USER_UPLOAD_VERIFIED_WHAT,
    reconcile,
)
from app.sample_data.loader import load_scenario_as_case
from app.schemas import DocKind, LedgerStatus, SourceTrust, SupportingDoc


def test_s1_r1_verified_and_r3_claimed_consistent() -> None:
    """S1 produces VERIFIED R1/R2 from simulated bank feed and CLAIMED consistent R3."""
    case = load_scenario_as_case("S1")
    assert case is not None

    ledger, missing = reconcile(case)
    by_id = {item.id: item for item in ledger}

    r1 = by_id["r1-credit-SIMUTRS1DISP001"]
    assert r1.status == LedgerStatus.VERIFIED
    assert "SIMULATED" in r1.verified_what

    r2 = by_id["r2-notice-vs-stmt-SIMUTRS1DISP001"]
    assert r2.status == LedgerStatus.VERIFIED

    r3 = by_id["r3-bill-doc-s1-inv-1"]
    assert r3.status == LedgerStatus.CLAIMED
    assert r3.verified_what == BILL_CONSISTENT_VERIFIED_WHAT
    assert not any(item.status == LedgerStatus.CONFLICTING for item in ledger)
    assert any(m.record_type == "delivery_proof" for m in missing)


def test_s3_r3_conflicting_names_failing_fields() -> None:
    """S3 flags the bill as CONFLICTING and names date and customer_name."""
    case = load_scenario_as_case("S3")
    assert case is not None

    ledger, _ = reconcile(case)
    by_id = {item.id: item for item in ledger}

    r3 = by_id["r3-bill-doc-s3-inv-1"]
    assert r3.status == LedgerStatus.CONFLICTING
    assert "date" in r3.verified_what
    assert "customer_name" in r3.verified_what


def test_s5_duplicate_overlapping_utr_flagged() -> None:
    """S5 flags the overlapping UTR across complaints while comparing the sum cleanly."""
    case = load_scenario_as_case("S5")
    assert case is not None

    ledger, _ = reconcile(case)
    dup_items = [item for item in ledger if item.id.startswith("r4-dup-complaint-utr-")]
    assert len(dup_items) == 1
    assert dup_items[0].status == LedgerStatus.CONFLICTING
    assert "SIMUTRS5DISP001" in dup_items[0].verified_what
    assert "2 separate complaints" in dup_items[0].verified_what

    r2_primary = next(i for i in ledger if i.id == "r2-notice-vs-stmt-SIMUTRS5DISP001")
    assert r2_primary.status == LedgerStatus.VERIFIED


def test_s6_no_statement_nothing_verified_and_missing_listed() -> None:
    """S6 produces zero VERIFIED items and lists the missing statement."""
    case = load_scenario_as_case("S6")
    assert case is not None

    ledger, missing = reconcile(case)
    assert not any(item.status == LedgerStatus.VERIFIED for item in ledger)
    assert any(m.record_type == "statement" for m in missing)


def test_s8_genuine_sale_no_bill_only_missing_no_conflicting() -> None:
    """S8 reports missing sale record neutrally with zero CONFLICTING ledger items."""
    case = load_scenario_as_case("S8")
    assert case is not None

    ledger, missing = reconcile(case)
    assert not any(item.status == LedgerStatus.CONFLICTING for item in ledger)
    assert any("no sale record supplied" in m.description.lower() for m in missing)


def test_user_upload_statement_never_yields_verified() -> None:
    """A USER_UPLOAD statement must stay CLAIMED and never yield VERIFIED."""
    case = load_scenario_as_case("S1")
    assert case is not None and case.statement is not None

    uploaded_statement = case.statement.model_copy(
        update={"source_trust": SourceTrust.USER_UPLOAD}
    )
    user_case = case.model_copy(update={"statement": uploaded_statement})

    ledger, _ = reconcile(user_case)
    assert not any(item.status == LedgerStatus.VERIFIED for item in ledger)

    r1 = next(i for i in ledger if i.id == "r1-credit-SIMUTRS1DISP001")
    assert r1.status == LedgerStatus.CLAIMED
    assert r1.verified_what == USER_UPLOAD_VERIFIED_WHAT


def test_r4_detects_duplicate_statement_utr_invoice_and_hash() -> None:
    """R4 flags duplicate UTRs in statement, duplicate invoice_no, and duplicate file_sha256."""
    case = load_scenario_as_case("S1")
    assert case is not None and case.statement is not None

    dup_row = case.statement.rows[-1].model_copy(update={"ref": "SIMUTRS1DISP001", "credit": 1000})
    stmt_with_dup = case.statement.model_copy(update={"rows": [*case.statement.rows, dup_row]})

    extra_doc = SupportingDoc(
        id="doc-dup",
        kind=DocKind.INVOICE,
        filename="duplicate_copy.pdf",
        invoice_no=case.supporting_docs[0].invoice_no,
        date=case.supporting_docs[0].date,
        amount=case.supporting_docs[0].amount,
        customer_name=case.supporting_docs[0].customer_name,
        utr=case.supporting_docs[0].utr,
        file_sha256=case.supporting_docs[0].file_sha256,
    )
    dup_case = case.model_copy(
        update={
            "statement": stmt_with_dup,
            "supporting_docs": [*case.supporting_docs, extra_doc],
        }
    )

    ledger, _ = reconcile(dup_case)
    ids = {item.id for item in ledger if item.status == LedgerStatus.CONFLICTING}
    assert "r4-dup-stmt-utr-SIMUTRS1DISP001" in ids
    assert "r4-dup-invoice-SIM-RCC-104" in ids
    assert any(i.startswith("r4-dup-hash-") for i in ids)
