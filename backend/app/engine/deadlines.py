"""Deterministic deadline notes sourced from rules_config.json."""

from __future__ import annotations

import datetime as dt
import json
from pathlib import Path
from typing import Any

from app.schemas import DeadlineNote, format_inr

RULES_CONFIG_PATH = Path(__file__).resolve().with_name("rules_config.json")


def load_rules(config_path: Path | None = None) -> list[dict[str, Any]]:
    """Load rule entries from rules_config.json."""
    path = config_path or RULES_CONFIG_PATH
    return json.loads(path.read_text(encoding="utf-8"))


def _find_rule(
    rules: list[dict[str, Any]],
    rule_id: str,
    param_key: str,
) -> tuple[dict[str, Any] | None, int | None]:
    for rule in rules:
        if rule.get("id") == rule_id and param_key in (rule.get("parameters") or {}):
            return rule, int(rule["parameters"][param_key])
    for rule in rules:
        if param_key in (rule.get("parameters") or {}):
            return rule, int(rule["parameters"][param_key])
    return None, None


def _tag_unverified(text: str, verified: bool) -> str:
    return text if verified else f"[UNVERIFIED] {text}"


def deadlines(
    placed_on: dt.date | None,
    disputed_total: int,
    rules: list[dict[str, Any]] | None = None,
) -> list[DeadlineNote]:
    """Compute calendar-day deadline notes from rules_config.json entries."""
    active_rules = rules if rules is not None else load_rules()

    release_rule, release_threshold_inr = _find_rule(
        active_rules, "release_review_days", "release_threshold_inr"
    )
    threshold_inr = release_threshold_inr if release_threshold_inr is not None else 50000
    threshold_paise = threshold_inr * 100

    if disputed_total >= threshold_paise:
        verified = bool(release_rule.get("verified", False)) if release_rule else False
        source = (
            str(release_rule.get("source_title", ""))
            if release_rule
            else "rules_config.json"
        )
        return [
            DeadlineNote(
                id="no_automatic_timeline",
                date=None,
                days=None,
                verified=verified,
                source=source,
                text=_tag_unverified(
                    (
                        f"No automatic timeline was found in the sources read for a disputed "
                        f"total of {format_inr(disputed_total)} (at or above "
                        f"{format_inr(threshold_paise)}; calendar-day timelines in the sources "
                        f"read apply below {format_inr(threshold_paise)})."
                    ),
                    verified,
                ),
            )
        ]

    specs = [
        (
            "bank_forward_days",
            "bank_forward_days",
            "calendar days from notice date for the bank to forward the review request to the investigating officer.",
        ),
        (
            "officer_reply_days",
            "officer_reply_days",
            "calendar days from notice date for the investigating officer to reply.",
        ),
        (
            "release_review_days",
            "release_review_days",
            f"calendar days from notice date for review where disputed total is below {format_inr(threshold_paise)} (no automatic release).",
        ),
    ]

    notes: list[DeadlineNote] = []
    for rule_id, param_key, description in specs:
        rule, days = _find_rule(active_rules, rule_id, param_key)
        if days is None:
            continue
        verified = bool(rule.get("verified", False)) if rule else False
        source = str(rule.get("source_title", "")) if rule else "rules_config.json"
        due = placed_on + dt.timedelta(days=days) if placed_on is not None else None
        notes.append(
            DeadlineNote(
                id=rule_id,
                date=due,
                days=days,
                verified=verified,
                source=source,
                text=_tag_unverified(
                    f"{days} {description} (measured in calendar days).",
                    verified,
                ),
            )
        )

    return notes
