"""Deterministic ledger reconciliation checks (R1-R5).

Pure functions only: no I/O, no database calls, no LLM calls.
"""

from __future__ import annotations

from collections import defaultdict
from rapidfuzz import fuzz

from app.schemas import (
    Case,
    ComplaintRef,
    DocKind,
    LedgerItem,
    LedgerStatus,
    MissingRecord,
    SourceTrust,
    Statement,
    StatementRow,
    SupportingDoc,
    format_inr,
)

NAME_MATCH_THRESHOLD = 80
USER_UPLOAD_VERIFIED_WHAT = (
    "Statement supplied by the account holder; not independently confirmed"
)
BILL_CONSISTENT_VERIFIED_WHAT = (
    "consistent with the bank record; authenticity and delivery not verified"
)


def _statement_source_label(statement: Statement) -> str:
    return statement.filename or f"statement ({statement.source_trust.value})"


def _status_from_statement_trust(
    statement: Statement,
    verified_message: str,
) -> tuple[LedgerStatus, str]:
    """Return VERIFIED only for bank-trusted sources; USER_UPLOAD stays CLAIMED."""
    if statement.source_trust in (
        SourceTrust.BANK_FEED_SIMULATED,
        SourceTrust.BANK_SIGNED_PDF_VALID,
    ):
        return LedgerStatus.VERIFIED, verified_message
    return LedgerStatus.CLAIMED, USER_UPLOAD_VERIFIED_WHAT


def _collect_disputed_groups(case: Case) -> list[tuple[str, list[ComplaintRef]]]:
    """Group notice complaints by UTR while preserving first-seen order."""
    grouped: dict[str, list[ComplaintRef]] = {}
    if case.notice and case.notice.complaints:
        for comp in case.notice.complaints:
            grouped.setdefault(comp.utr, []).append(comp)
        return list(grouped.items())
    if case.disputed_utr:
        return [(case.disputed_utr, [])]
    return []


def _check_r1_credit_exists(
    statement: Statement,
    disputed_utrs: list[str],
) -> tuple[list[LedgerItem], dict[str, StatementRow]]:
    """R1: verify disputed UTR appears exactly once as credit > 0."""
    items: list[LedgerItem] = []
    matched_credits: dict[str, StatementRow] = {}
    src_label = _statement_source_label(statement)
    sim_tag = (
        " (SIMULATED bank feed)"
        if statement.source_trust == SourceTrust.BANK_FEED_SIMULATED
        else ""
    )

    for utr in disputed_utrs:
        credit_rows = [r for r in statement.rows if r.ref == utr and r.credit > 0]
        if len(credit_rows) == 1:
            row = credit_rows[0]
            matched_credits[utr] = row
            status, verified_what = _status_from_statement_trust(
                statement,
                (
                    f"Credit of {format_inr(row.credit)} on {row.date.isoformat()} "
                    f"for UTR {utr} exists once in statement{sim_tag}."
                ),
            )
        elif len(credit_rows) == 0:
            status = LedgerStatus.CONFLICTING
            verified_what = (
                f"Disputed UTR {utr} was not found as a credit (> 0) in the supplied statement."
            )
        else:
            status = LedgerStatus.CONFLICTING
            verified_what = (
                f"Disputed UTR {utr} appears {len(credit_rows)} times as a credit in the "
                "statement; expected exactly once."
            )

        items.append(
            LedgerItem(
                id=f"r1-credit-{utr}",
                subject=f"Disputed credit {utr} in statement",
                status=status,
                verified_what=verified_what,
                basis="statement.rows[].ref, statement.rows[].credit > 0, statement.source_trust",
                sources=[src_label],
            )
        )

    return items, matched_credits


def _check_r2_notice_vs_statement(
    case: Case,
    statement: Statement,
    disputed_groups: list[tuple[str, list[ComplaintRef]]],
    matched_credits: dict[str, StatementRow],
) -> list[LedgerItem]:
    """R2: compare notice disputed amount (or sum of complaints sharing a UTR) with credit."""
    if case.notice is None:
        return []

    items: list[LedgerItem] = []
    src_label = _statement_source_label(statement)
    sim_tag = (
        " (SIMULATED bank feed)"
        if statement.source_trust == SourceTrust.BANK_FEED_SIMULATED
        else ""
    )

    for utr, complaints in disputed_groups:
        expected_amount = (
            sum(c.disputed_amount for c in complaints)
            if complaints
            else case.notice.disputed_amount
        )
        credit_row = matched_credits.get(utr)
        if credit_row is None:
            items.append(
                LedgerItem(
                    id=f"r2-notice-vs-stmt-{utr}",
                    subject=f"Notice amount vs statement credit ({utr})",
                    status=LedgerStatus.CONFLICTING,
                    verified_what=(
                        f"Notice specifies {format_inr(expected_amount)} for UTR {utr}, "
                        "but no single matching credit row exists in the statement."
                    ),
                    basis="notice.complaints[].disputed_amount vs statement.rows[].credit",
                    sources=["notice", src_label],
                )
            )
            continue

        if expected_amount == credit_row.credit:
            status, verified_what = _status_from_statement_trust(
                statement,
                (
                    f"Notice disputed amount ({format_inr(expected_amount)}) matches "
                    f"statement credit ({format_inr(credit_row.credit)}) for UTR {utr}{sim_tag}."
                ),
            )
        else:
            status = LedgerStatus.CONFLICTING
            verified_what = (
                f"Notice disputed amount ({format_inr(expected_amount)}) differs from "
                f"statement credit ({format_inr(credit_row.credit)}) for UTR {utr}."
            )

        items.append(
            LedgerItem(
                id=f"r2-notice-vs-stmt-{utr}",
                subject=f"Notice amount vs statement credit ({utr})",
                status=status,
                verified_what=verified_what,
                basis="notice.disputed_amount / complaints[] vs statement.rows[].credit",
                sources=["notice", src_label],
            )
        )

    return items


def _evaluate_bill_against_credit(
    doc: SupportingDoc,
    credit_row: StatementRow,
    src_label: str,
) -> LedgerItem:
    """R3: compare one supporting bill/POS doc against a matched statement credit row."""
    doc_label = doc.filename or doc.invoice_no or doc.id
    failing_fields: list[str] = []
    reasons: list[str] = []

    if doc.amount is None:
        failing_fields.append("amount")
        reasons.append("document amount missing")
    elif doc.amount != credit_row.credit:
        failing_fields.append("amount")
        reasons.append(
            f"document amount {format_inr(doc.amount)} != credit {format_inr(credit_row.credit)}"
        )

    if doc.date is None:
        failing_fields.append("date")
        reasons.append("document date missing")
    elif doc.date > credit_row.date:
        failing_fields.append("date")
        reasons.append(
            f"document date {doc.date.isoformat()} is after credit date {credit_row.date.isoformat()}"
        )

    utr_matches = doc.utr is not None and doc.utr == credit_row.ref
    if doc.customer_name and credit_row.counterparty:
        similarity = fuzz.token_set_ratio(
            doc.customer_name.strip().lower(),
            credit_row.counterparty.strip().lower(),
        )
    else:
        similarity = 0.0

    if not (similarity >= NAME_MATCH_THRESHOLD or utr_matches):
        failing_fields.append("customer_name")
        if doc.customer_name:
            reasons.append(
                f"customer name '{doc.customer_name}' vs payer '{credit_row.counterparty}' "
                f"(similarity {similarity:.0f} < {NAME_MATCH_THRESHOLD})"
            )
        else:
            reasons.append("customer name missing and document UTR did not match credit UTR")
        if doc.utr is not None and doc.utr != credit_row.ref:
            failing_fields.append("utr")
            reasons.append(f"document UTR {doc.utr} != credit UTR {credit_row.ref}")

    if failing_fields:
        return LedgerItem(
            id=f"r3-bill-{doc.id}",
            subject=f"Supporting bill {doc_label} vs credit {credit_row.ref}",
            status=LedgerStatus.CONFLICTING,
            verified_what=(
                f"Mismatch on {', '.join(failing_fields)}: {'; '.join(reasons)}."
            ),
            basis="doc.amount, doc.date, doc.customer_name (rapidfuzz token_set_ratio >= 80), doc.utr",
            sources=[doc_label, src_label],
        )

    return LedgerItem(
        id=f"r3-bill-{doc.id}",
        subject=f"Supporting bill {doc_label} vs credit {credit_row.ref}",
        status=LedgerStatus.CLAIMED,
        verified_what=BILL_CONSISTENT_VERIFIED_WHAT,
        basis="doc.amount, doc.date <= credit.date, payer similarity >= 80 or doc.utr == credit.ref",
        sources=[doc_label, src_label],
    )


def _check_r3_bills_vs_payments(
    case: Case,
    statement: Statement,
    disputed_utrs: list[str],
    matched_credits: dict[str, StatementRow],
) -> list[LedgerItem]:
    """R3: evaluate INVOICE and POS supporting documents against statement credits."""
    bill_docs = [d for d in case.supporting_docs if d.kind in (DocKind.INVOICE, DocKind.POS)]
    if not bill_docs:
        return []

    src_label = _statement_source_label(statement)
    primary_credit = next(
        (matched_credits[u] for u in disputed_utrs if u in matched_credits),
        None,
    )

    items: list[LedgerItem] = []
    for doc in bill_docs:
        target_credit = matched_credits.get(doc.utr) if doc.utr else None
        if target_credit is None:
            target_credit = primary_credit

        if target_credit is None:
            doc_label = doc.filename or doc.invoice_no or doc.id
            items.append(
                LedgerItem(
                    id=f"r3-bill-{doc.id}",
                    subject=f"Supporting bill {doc_label} vs statement credit",
                    status=LedgerStatus.CONFLICTING,
                    verified_what=(
                        f"No matching statement credit found to compare supporting bill {doc_label}."
                    ),
                    basis="doc.utr vs statement.rows[].ref",
                    sources=[doc_label, src_label],
                )
            )
            continue

        items.append(_evaluate_bill_against_credit(doc, target_credit, src_label))

    return items


def _check_r4_duplicates(case: Case) -> list[LedgerItem]:
    """R4: detect duplicate UTRs, invoice numbers, file hashes, and overlapping complaint UTRs."""
    items: list[LedgerItem] = []

    if case.statement is not None:
        src_label = _statement_source_label(case.statement)
        utr_counts: dict[str, int] = defaultdict(int)
        for row in case.statement.rows:
            if row.ref:
                utr_counts[row.ref] += 1
        for utr, count in utr_counts.items():
            if count > 1:
                items.append(
                    LedgerItem(
                        id=f"r4-dup-stmt-utr-{utr}",
                        subject=f"Duplicate UTR {utr} in statement",
                        status=LedgerStatus.CONFLICTING,
                        verified_what=(
                            f"UTR {utr} appears {count} times in the statement."
                        ),
                        basis="statement.rows[].ref uniqueness",
                        sources=[src_label],
                    )
                )

    invoice_docs: dict[str, list[SupportingDoc]] = defaultdict(list)
    hash_sources: dict[str, list[str]] = defaultdict(list)

    if case.statement is not None and case.statement.file_sha256:
        hash_sources[case.statement.file_sha256].append(_statement_source_label(case.statement))

    for doc in case.supporting_docs:
        doc_label = doc.filename or doc.id
        if doc.invoice_no:
            invoice_docs[doc.invoice_no].append(doc)
        if doc.file_sha256:
            hash_sources[doc.file_sha256].append(doc_label)

    for inv_no, docs in invoice_docs.items():
        if len(docs) > 1:
            items.append(
                LedgerItem(
                    id=f"r4-dup-invoice-{inv_no}",
                    subject=f"Duplicate invoice number {inv_no}",
                    status=LedgerStatus.CONFLICTING,
                    verified_what=(
                        f"Invoice number {inv_no} appears on {len(docs)} supporting documents."
                    ),
                    basis="supporting_docs[].invoice_no uniqueness",
                    sources=[d.filename or d.id for d in docs],
                )
            )

    for file_hash, sources in hash_sources.items():
        if len(sources) > 1:
            items.append(
                LedgerItem(
                    id=f"r4-dup-hash-{file_hash[:12]}",
                    subject="Duplicate file SHA-256 hash",
                    status=LedgerStatus.CONFLICTING,
                    verified_what=(
                        f"Identical file hash {file_hash[:12]}... appears across {len(sources)} files."
                    ),
                    basis="file_sha256 uniqueness",
                    sources=sources,
                )
            )

    if case.notice and case.notice.complaints:
        complaints_by_utr: dict[str, list[ComplaintRef]] = defaultdict(list)
        for comp in case.notice.complaints:
            complaints_by_utr[comp.utr].append(comp)
        for utr, comps in complaints_by_utr.items():
            if len(comps) > 1:
                refs = ", ".join(c.complaint_ref for c in comps)
                total = sum(c.disputed_amount for c in comps)
                items.append(
                    LedgerItem(
                        id=f"r4-dup-complaint-utr-{utr}",
                        subject=f"Overlapping UTR {utr} across {len(comps)} complaints",
                        status=LedgerStatus.CONFLICTING,
                        verified_what=(
                            f"UTR {utr} is cited by {len(comps)} separate complaints ({refs}) "
                            f"totalling {format_inr(total)}; complaint amounts are kept separate "
                            "and flagged for human review."
                        ),
                        basis="notice.complaints[].utr overlap check",
                        sources=["notice"],
                    )
                )

    return items


def _check_r5_missing_records(case: Case) -> list[MissingRecord]:
    """R5: informational list of absent records and upstream gaps (never implies suspicion)."""
    missing: list[MissingRecord] = []

    if case.statement is None:
        missing.append(
            MissingRecord(
                id="missing-statement",
                record_type="statement",
                description="No bank statement supplied; credit and balance checks are incomplete.",
            )
        )

    has_bill = any(d.kind in (DocKind.INVOICE, DocKind.POS) for d in case.supporting_docs)
    if not has_bill:
        missing.append(
            MissingRecord(
                id="missing-bill",
                record_type="supporting_doc",
                description="No sale record supplied (no invoice or POS bill uploaded).",
            )
        )

    has_delivery = any(d.kind == DocKind.DELIVERY for d in case.supporting_docs)
    if not has_delivery:
        missing.append(
            MissingRecord(
                id="missing-delivery",
                record_type="delivery_proof",
                description="No delivery proof supplied.",
            )
        )

    for edge in case.upstream_records:
        if edge.is_gap:
            missing.append(
                MissingRecord(
                    id=f"missing-upstream-{edge.id}",
                    record_type="upstream_gap",
                    description=(
                        f"Gap in simulated upstream chain between {edge.from_account} and "
                        f"{edge.to_account}: {edge.note or 'no record available'}."
                    ),
                )
            )

    return missing


def reconcile(case: Case) -> tuple[list[LedgerItem], list[MissingRecord]]:
    """Run deterministic reconciliation rules R1-R5 on a Case."""
    ledger: list[LedgerItem] = []

    if case.statement is not None:
        disputed_groups = _collect_disputed_groups(case)
        disputed_utrs = [utr for utr, _ in disputed_groups]

        r1_items, matched_credits = _check_r1_credit_exists(case.statement, disputed_utrs)
        r2_items = _check_r2_notice_vs_statement(
            case, case.statement, disputed_groups, matched_credits
        )
        r3_items = _check_r3_bills_vs_payments(
            case, case.statement, disputed_utrs, matched_credits
        )
        ledger.extend(r1_items)
        ledger.extend(r2_items)
        ledger.extend(r3_items)

    ledger.extend(_check_r4_duplicates(case))
    missing = _check_r5_missing_records(case)
    return ledger, missing
