"""Helpers to list and load synthetic demo scenarios into Case models."""

from __future__ import annotations

import csv
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from app.sample_data.generate import SCENARIOS_DIR
from app.schemas import (
    Case,
    Notice,
    ScenarioSummary,
    SourceTrust,
    Statement,
    StatementRow,
    SupportingDoc,
    UpstreamTransfer,
)


def list_scenarios(scenarios_dir: Path | None = None) -> list[ScenarioSummary]:
    """Return summary metadata for all generated demo scenarios."""
    base_dir = scenarios_dir or SCENARIOS_DIR
    if not base_dir.exists():
        return []

    summaries: list[ScenarioSummary] = []
    for scenario_dir in sorted(base_dir.iterdir()):
        scenario_file = scenario_dir / "scenario.json"
        if not scenario_dir.is_dir() or not scenario_file.exists():
            continue
        data = json.loads(scenario_file.read_text(encoding="utf-8"))
        summaries.append(
            ScenarioSummary(
                id=data["id"],
                title=data["title"],
                story=data["story"],
                simulated=bool(data.get("simulated", True)),
            )
        )
    return summaries


def load_scenario_as_case(
    scenario_id: str,
    scenarios_dir: Path | None = None,
) -> Case | None:
    """Construct a Case from a generated demo scenario directory without analyzing it."""
    base_dir = scenarios_dir or SCENARIOS_DIR
    scenario_dir = base_dir / scenario_id
    scenario_file = scenario_dir / "scenario.json"
    if not scenario_file.exists():
        return None

    data = json.loads(scenario_file.read_text(encoding="utf-8"))
    notice = Notice.model_validate(data["notice"])
    supporting_docs = [SupportingDoc.model_validate(d) for d in data.get("supporting_docs", [])]

    statement: Statement | None = None
    statement_file = scenario_dir / "statement.csv"
    if statement_file.exists():
        raw_bytes = statement_file.read_bytes()
        file_sha256 = hashlib.sha256(raw_bytes).hexdigest()
        rows: list[StatementRow] = []
        with statement_file.open("r", newline="", encoding="utf-8") as fh:
            reader = csv.DictReader(fh)
            for raw in reader:
                rows.append(
                    StatementRow(
                        date=raw["date"],
                        time=raw["time"] or None,
                        description=raw["description"],
                        ref=raw["ref"],
                        debit=int(raw["debit"]),
                        credit=int(raw["credit"]),
                        balance=int(raw["balance"]),
                        counterparty=raw["counterparty"],
                    )
                )
        trust = SourceTrust(data.get("source_trust") or SourceTrust.BANK_FEED_SIMULATED.value)
        statement = Statement(
            source_trust=trust,
            account_label=data.get("account_label", ""),
            filename="statement.csv",
            file_sha256=file_sha256,
            rows=rows,
        )

    upstream_records: list[UpstreamTransfer] = []
    upstream_file = scenario_dir / "upstream.json"
    if upstream_file.exists():
        raw_upstream = json.loads(upstream_file.read_text(encoding="utf-8"))
        upstream_records = [UpstreamTransfer.model_validate(u) for u in raw_upstream]

    return Case(
        id=f"case-{scenario_id.lower()}-{uuid4().hex[:8]}",
        title=data["title"],
        created_at=datetime.now(timezone.utc),
        simulated=bool(data.get("simulated", True)),
        scenario_id=data["id"],
        disputed_utr=data.get("disputed_utr"),
        notice=notice,
        statement=statement,
        supporting_docs=supporting_docs,
        upstream_records=upstream_records,
    )
