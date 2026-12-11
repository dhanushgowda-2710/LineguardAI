"""Deterministic descriptive account observations without scoring."""

from __future__ import annotations

import datetime as dt
import statistics

from app.schemas import Observation, Statement, StatementRow, format_inr


def _parse_row_datetime(row: StatementRow) -> dt.datetime:
    if row.time:
        parsed_time = dt.time.fromisoformat(row.time)
    else:
        parsed_time = dt.time(0, 0, 0)
    return dt.datetime.combine(row.date, parsed_time)


def observations(
    statement: Statement | None,
    disputed_credit: StatementRow | None,
) -> list[Observation]:
    """Compute descriptive-only account statistics from statement rows."""
    if statement is None or not statement.rows:
        return []

    rows = statement.rows
    min_date = min(r.date for r in rows)
    max_date = max(r.date for r in rows)
    cutoff_90d = max_date - dt.timedelta(days=90)

    rows_90d = [r for r in rows if r.date >= cutoff_90d]
    credits_90d = [r for r in rows_90d if r.credit > 0]

    credits_90d_total = sum(r.credit for r in credits_90d)
    distinct_payers_90d = len(
        {r.counterparty.strip() for r in credits_90d if r.counterparty.strip()}
    )
    statement_days_covered = (max_date - min_date).days + 1

    if credits_90d:
        median_credit = int(round(statistics.median(r.credit for r in credits_90d)))
    else:
        median_credit = 0

    if disputed_credit is not None and credits_90d_total > 0:
        disputed_share_pct: float | None = round(
            (disputed_credit.credit / credits_90d_total) * 100.0, 2
        )
        share_formatted = f"{disputed_share_pct:.2f}%"
        share_meaning = (
            f"Share of the 90-day credit total represented by the disputed credit "
            f"({share_formatted})."
        )
    else:
        disputed_share_pct = None
        share_formatted = "N/A"
        share_meaning = (
            "Share of 90-day credits could not be calculated without a matched disputed credit."
        )

    if disputed_credit is not None:
        credit_dt = _parse_row_datetime(disputed_credit)
        window_end = credit_dt + dt.timedelta(hours=24)
        debits_24h = [
            r
            for r in rows
            if r.debit > 0 and credit_dt <= _parse_row_datetime(r) <= window_end
        ]
        debits_24h_total = sum(r.debit for r in debits_24h)
        debits_24h_val: int | None = debits_24h_total
        debits_24h_fmt = format_inr(debits_24h_total)
        debits_24h_meaning = (
            f"Total debits recorded within 24 hours after the disputed credit "
            f"({len(debits_24h)} debit(s) totalling {debits_24h_fmt})."
        )
    else:
        debits_24h_val = None
        debits_24h_fmt = "N/A"
        debits_24h_meaning = (
            "Debits within 24 hours could not be measured without a matched disputed credit."
        )

    return [
        Observation(
            name="credits_90d_total",
            value=credits_90d_total,
            formatted_value=format_inr(credits_90d_total),
            plain_meaning=(
                f"Total incoming credits recorded across the last 90 days of the statement "
                f"({format_inr(credits_90d_total)})."
            ),
        ),
        Observation(
            name="disputed_share_pct",
            value=disputed_share_pct,
            formatted_value=share_formatted,
            plain_meaning=share_meaning,
        ),
        Observation(
            name="distinct_payers_90d",
            value=distinct_payers_90d,
            formatted_value=str(distinct_payers_90d),
            plain_meaning=(
                f"Number of distinct payer names recorded on credits in the 90-day window "
                f"({distinct_payers_90d})."
            ),
        ),
        Observation(
            name="statement_days_covered",
            value=statement_days_covered,
            formatted_value=f"{statement_days_covered} days",
            plain_meaning=(
                f"Calendar span from the earliest to latest transaction in the statement "
                f"({statement_days_covered} days)."
            ),
        ),
        Observation(
            name="median_credit",
            value=median_credit,
            formatted_value=format_inr(median_credit),
            plain_meaning=(
                f"Middle (median) credit amount among incoming credits in the 90-day window "
                f"({format_inr(median_credit)})."
            ),
        ),
        Observation(
            name="debits_within_24h_after_credit",
            value=debits_24h_val,
            formatted_value=debits_24h_fmt,
            plain_meaning=debits_24h_meaning,
        ),
    ]
