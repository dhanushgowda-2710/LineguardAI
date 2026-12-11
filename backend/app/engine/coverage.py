"""Deterministic post-credit minimum balance coverage checks."""

from __future__ import annotations

from app.schemas import CoverageResult, Statement, StatementRow, format_inr

FUNGIBILITY_NOTE = "This does not identify which rupees were involved."


def _locate_credit_index(rows: list[StatementRow], target: StatementRow) -> int | None:
    for idx, row in enumerate(rows):
        if row == target:
            return idx
    for idx, row in enumerate(rows):
        if row.ref == target.ref and row.date == target.date and row.credit == target.credit:
            return idx
    return None


def coverage(
    statement: Statement | None,
    disputed_credit: StatementRow | None,
    disputed_total: int,
) -> CoverageResult:
    """Measure lowest and current balances from the disputed credit onward."""
    if statement is None or not statement.rows:
        return CoverageResult(
            disputed_total=disputed_total,
            lowest_balance=None,
            current_balance=None,
            covers_disputed=None,
            summary=(
                "Analysis incomplete: no statement rows were supplied to check balance coverage. "
                f"{FUNGIBILITY_NOTE}"
            ),
            fungibility_note=FUNGIBILITY_NOTE,
        )

    current_balance = statement.rows[-1].balance

    if disputed_credit is None:
        return CoverageResult(
            disputed_total=disputed_total,
            lowest_balance=None,
            current_balance=current_balance,
            covers_disputed=None,
            summary=(
                "No matching disputed credit row was found in the statement, so post-credit "
                f"coverage could not be measured (current balance {format_inr(current_balance)}). "
                f"{FUNGIBILITY_NOTE}"
            ),
            fungibility_note=FUNGIBILITY_NOTE,
        )

    idx = _locate_credit_index(statement.rows, disputed_credit)
    if idx is not None:
        since_credit = statement.rows[idx:]
    else:
        since_credit = [
            r
            for r in statement.rows
            if (r.date, r.time or "") >= (disputed_credit.date, disputed_credit.time or "")
        ]

    if not since_credit:
        since_credit = [disputed_credit]

    lowest_balance = min(r.balance for r in since_credit)
    covers_disputed = lowest_balance >= disputed_total
    relation = "at least" if covers_disputed else "below"

    return CoverageResult(
        disputed_total=disputed_total,
        lowest_balance=lowest_balance,
        current_balance=current_balance,
        covers_disputed=covers_disputed,
        summary=(
            f"Since the {format_inr(disputed_credit.credit)} credit on "
            f"{disputed_credit.date.isoformat()}, the lowest balance was "
            f"{format_inr(lowest_balance)}, which is {relation} the disputed total of "
            f"{format_inr(disputed_total)} (current balance {format_inr(current_balance)}). "
            f"{FUNGIBILITY_NOTE}"
        ),
        fungibility_note=FUNGIBILITY_NOTE,
    )
