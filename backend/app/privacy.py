"""Privacy helpers to ensure only last 4 digits of account numbers are stored or returned."""

from __future__ import annotations

import re

_LABELED_ACCOUNT_RE = re.compile(
    r"(?i)(\b(?:a/c|acct|account)\s*(?:no\.?|number|#)?\s*[:\-]?\s*)([0-9][0-9\s\-]{4,})([0-9]{4}\b)"
)


def extract_last4(account_number: str | None) -> str | None:
    """Return only the last 4 digits of a supplied account number."""
    if not account_number:
        return None
    digits = re.sub(r"\D", "", account_number)
    if not digits:
        return None
    return digits[-4:]


def mask_account_number(account_number: str | None) -> str | None:
    """Format an account number as XXXX1234 using only its last 4 digits."""
    last4 = extract_last4(account_number)
    if last4 is None:
        return None
    return f"XXXX{last4}"


def mask_account_numbers_in_text(text: str) -> str:
    """Mask any explicit account numbers embedded in text while preserving UTRs and dates."""
    if not text:
        return text
    return _LABELED_ACCOUNT_RE.sub(lambda m: f"{m.group(1)}XXXX{m.group(3)}", text)
