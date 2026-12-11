"""Tests for Pydantic schemas, format_inr, synthetic scenarios S1-S8, and demo API."""

from __future__ import annotations

import csv
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.config import settings
from app.db import get_case
from app.main import app
from app.sample_data.generate import SCENARIOS_DIR, generate_all
from app.sample_data.loader import load_scenario_as_case
from app.schemas import ComplaintRef, Notice, format_inr

SCENARIO_IDS = ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8"]


def test_format_inr_indian_grouping() -> None:
    """format_inr formats integer paise using Indian digit grouping."""
    assert format_inr(12000000) == "₹1,20,000"
    assert format_inr(45000) == "₹450"
    assert format_inr(0) == "₹0"
    assert format_inr(200000) == "₹2,000"
    assert format_inr(100000000) == "₹10,00,000"
    assert format_inr(45050) == "₹450.50"
    assert format_inr(-45000) == "-₹450"

    with pytest.raises(TypeError):
        format_inr(450.0)  # type: ignore[arg-type]
    with pytest.raises(TypeError):
        format_inr(True)  # type: ignore[arg-type]


def test_money_fields_reject_floats() -> None:
    """Pydantic schemas enforce integer paise and reject float values."""
    with pytest.raises(ValidationError):
        Notice(disputed_amount=450.0)  # type: ignore[arg-type]
    with pytest.raises(ValidationError):
        ComplaintRef(complaint_ref="C1", disputed_amount=450.0, utr="U1")  # type: ignore[arg-type]


def test_generator_is_deterministic(tmp_path: Path) -> None:
    """Running generate_all twice produces byte-for-byte identical output."""
    dir_a = tmp_path / "run_a"
    dir_b = tmp_path / "run_b"
    generate_all(dir_a)
    generate_all(dir_b)

    for sid in SCENARIO_IDS:
        assert (dir_a / sid / "scenario.json").read_text(encoding="utf-8") == (
            dir_b / sid / "scenario.json"
        ).read_text(encoding="utf-8")
        csv_a = dir_a / sid / "statement.csv"
        csv_b = dir_b / sid / "statement.csv"
        assert csv_a.exists() == csv_b.exists()
        if csv_a.exists():
            assert csv_a.read_text(encoding="utf-8") == csv_b.read_text(encoding="utf-8")


def test_statements_balance_consistency_and_row_counts() -> None:
    """Every statement has 60-120 rows, non-negative balances, and consistent running totals."""
    for sid in SCENARIO_IDS:
        csv_path = SCENARIOS_DIR / sid / "statement.csv"
        if sid == "S6":
            assert not csv_path.exists(), "S6 must not have a statement.csv"
            continue

        assert csv_path.exists(), f"{sid} missing statement.csv"
        with csv_path.open("r", newline="", encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))

        assert 60 <= len(rows) <= 120, f"{sid} row count {len(rows)} out of [60, 120]"

        prev_balance: int | None = None
        prev_dt: tuple[str, str] | None = None
        for idx, row in enumerate(rows):
            cur_dt = (row["date"], row["time"] or "")
            if prev_dt is not None:
                assert cur_dt >= prev_dt, f"{sid} row {idx} out of chronological order: {cur_dt} < {prev_dt}"
            prev_dt = cur_dt

            debit = int(row["debit"])
            credit = int(row["credit"])
            balance = int(row["balance"])
            assert balance >= 0, f"{sid} row {idx} has negative balance {balance}"
            if prev_balance is not None:
                assert (
                    balance == prev_balance + credit - debit
                ), f"{sid} row {idx} running balance mismatch"
            prev_balance = balance


def test_disputed_utr_present_in_statement_except_s6_s7() -> None:
    """Each scenario's disputed UTR exists exactly once as credit except S6 and S7."""
    for sid in SCENARIO_IDS:
        scenario = json.loads((SCENARIOS_DIR / sid / "scenario.json").read_text(encoding="utf-8"))
        assert scenario["simulated"] is True
        disputed_utr = scenario["disputed_utr"]
        csv_path = SCENARIOS_DIR / sid / "statement.csv"

        if sid == "S6":
            assert not csv_path.exists()
            continue

        with csv_path.open("r", newline="", encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))

        matches = [r for r in rows if r["ref"] == disputed_utr]
        if sid == "S7":
            assert len(matches) == 0
            upstream_path = SCENARIOS_DIR / sid / "upstream.json"
            assert upstream_path.exists()
            upstream = json.loads(upstream_path.read_text(encoding="utf-8"))
            assert any(u["utr"] == disputed_utr for u in upstream)
            assert any(u["is_gap"] is True for u in upstream)
        else:
            assert len(matches) == 1, f"{sid} expected 1 statement row for {disputed_utr}"
            assert int(matches[0]["credit"]) > 0


def test_all_money_values_are_strict_ints() -> None:
    """All money fields across scenario.json, upstream.json, and loaded Cases are strict ints."""
    for sid in SCENARIO_IDS:
        scenario = json.loads((SCENARIOS_DIR / sid / "scenario.json").read_text(encoding="utf-8"))
        notice = scenario["notice"]
        assert type(notice["disputed_amount"]) is int
        if notice["held_amount"] is not None:
            assert type(notice["held_amount"]) is int
        for comp in notice["complaints"]:
            assert type(comp["disputed_amount"]) is int
        for doc in scenario["supporting_docs"]:
            if doc["amount"] is not None:
                assert type(doc["amount"]) is int

        upstream_path = SCENARIOS_DIR / sid / "upstream.json"
        if upstream_path.exists():
            for edge in json.loads(upstream_path.read_text(encoding="utf-8")):
                if edge["amount"] is not None:
                    assert type(edge["amount"]) is int

        case = load_scenario_as_case(sid)
        assert case is not None
        assert case.notice is not None
        assert type(case.notice.disputed_amount) is int
        if case.statement is not None:
            for row in case.statement.rows:
                assert type(row.debit) is int
                assert type(row.credit) is int
                assert type(row.balance) is int


def test_s1_and_s2_key_balances() -> None:
    """S1 and S2 match the exact worked examples from the specification."""
    s1 = load_scenario_as_case("S1")
    assert s1 is not None and s1.statement is not None
    disputed_idx = next(i for i, r in enumerate(s1.statement.rows) if r.ref == "SIMUTRS1DISP001")
    post_min = min(r.balance for r in s1.statement.rows[disputed_idx:])
    assert post_min == 9200000
    assert s1.statement.rows[-1].balance == 12000000

    s2 = load_scenario_as_case("S2")
    assert s2 is not None and s2.statement is not None
    assert s2.statement.rows[-1].balance == 2350000


def test_demo_endpoints_list_and_load(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """GET /demo/scenarios lists S1-S8 and POST /demo/load/{id} persists a Case in SQLite."""
    db_file = tmp_path / "test_demo.db"
    monkeypatch.setattr(settings, "database_path", str(db_file))

    client = TestClient(app)

    list_resp = client.get("/demo/scenarios")
    assert list_resp.status_code == 200
    scenarios = list_resp.json()
    assert [s["id"] for s in scenarios] == SCENARIO_IDS
    for item in scenarios:
        assert item["title"]
        assert item["story"]
        assert item["simulated"] is True

    for sid in SCENARIO_IDS:
        load_resp = client.post(f"/demo/load/{sid}")
        assert load_resp.status_code == 200
        payload = load_resp.json()
        assert payload["scenario_id"] == sid
        assert payload["simulated"] is True
        if sid == "S6":
            assert payload["statement"] is None
        else:
            assert 60 <= len(payload["statement"]["rows"]) <= 120

        persisted = get_case(payload["id"], db_path=db_file)
        assert persisted is not None
        assert persisted.id == payload["id"]

    missing_resp = client.post("/demo/load/S99")
    assert missing_resp.status_code == 404
