"""Tests for hold_check, coverage, observations, deadlines, and rules_config.json."""

from __future__ import annotations

import datetime as dt

from app.engine.coverage import FUNGIBILITY_NOTE, coverage
from app.engine.deadlines import deadlines, load_rules
from app.engine.hold_check import hold_check
from app.engine.observations import observations
from app.sample_data.loader import load_scenario_as_case
from app.schemas import HoldFlag, Notice


def _get_disputed_credit(case):
    assert case.statement is not None and case.disputed_utr is not None
    matches = [r for r in case.statement.rows if r.ref == case.disputed_utr and r.credit > 0]
    assert len(matches) == 1
    return matches[0]


def test_rules_config_seeded_unverified() -> None:
    """rules_config.json entries start with verified=False and source_url=None."""
    rules = load_rules()
    assert len(rules) >= 4
    by_id = {r["id"]: r for r in rules}
    assert "lien_default" in by_id
    assert by_id["lien_default"]["parameters"]["bank_forward_days"] == 7
    assert by_id["lien_default"]["parameters"]["officer_reply_days"] == 15
    assert by_id["lien_default"]["parameters"]["release_review_days"] == 90
    assert by_id["lien_default"]["parameters"]["release_threshold_inr"] == 50000

    for rule in rules:
        assert rule["verified"] is False
        assert rule["source_url"] is None


def test_hold_check_s1_s2_s4_s5_and_constraints() -> None:
    """hold_check handles S1, S2, S4, S5 accurately and uses neutral request phrasing."""
    s1 = load_scenario_as_case("S1")
    assert s1 is not None and s1.notice is not None
    r1 = hold_check(s1.notice)
    assert r1.flag == HoldFlag.HOLD_EXCEEDS_DISPUTED
    assert r1.held_amount == 12000000
    assert r1.disputed_total == 45000
    assert r1.difference == 11955000
    assert "exceeds the disputed amount stated in the notice" in r1.summary
    assert any("a reviewer may wish to ask" in q.lower() for q in r1.questions_for_reviewer)
    assert "unlawful" not in r1.summary.lower()

    s2 = load_scenario_as_case("S2")
    assert s2 is not None and s2.notice is not None
    r2 = hold_check(s2.notice)
    assert r2.flag == HoldFlag.HOLD_MATCHES_DISPUTED
    assert r2.difference == 0

    s4 = load_scenario_as_case("S4")
    assert s4 is not None and s4.notice is not None
    r4 = hold_check(s4.notice)
    assert r4.flag == HoldFlag.HOLD_EXCEEDS_DISPUTED
    assert r4.difference == 7500000

    s5 = load_scenario_as_case("S5")
    assert s5 is not None and s5.notice is not None
    r5 = hold_check(s5.notice, s5.notice.complaints)
    assert r5.flag == HoldFlag.HOLD_EXCEEDS_DISPUTED
    assert r5.disputed_total == 350000
    assert r5.held_amount == 800000
    assert r5.difference == 450000

    unknown_res = hold_check(Notice(disputed_amount=10000, held_amount=None))
    assert unknown_res.flag == HoldFlag.HOLD_UNKNOWN
    assert unknown_res.difference is None


def test_coverage_s1_s2_s4_s5() -> None:
    """coverage computes post-credit minimum balance and always includes fungibility note."""
    s1 = load_scenario_as_case("S1")
    assert s1 is not None and s1.notice is not None
    c1 = coverage(s1.statement, _get_disputed_credit(s1), s1.notice.disputed_amount)
    assert c1.lowest_balance == 9200000
    assert c1.current_balance == 12000000
    assert c1.covers_disputed is True
    assert FUNGIBILITY_NOTE in c1.summary
    assert c1.fungibility_note == FUNGIBILITY_NOTE

    for sid in ("S2", "S4", "S5"):
        case = load_scenario_as_case(sid)
        assert case is not None and case.notice is not None
        res = coverage(case.statement, _get_disputed_credit(case), case.notice.disputed_amount)
        assert res.covers_disputed is True
        assert FUNGIBILITY_NOTE in res.summary


def test_observations_s1_s2_s4_s5() -> None:
    """observations produces all 6 descriptive metrics with no scores or thresholds."""
    expected_names = [
        "credits_90d_total",
        "disputed_share_pct",
        "distinct_payers_90d",
        "statement_days_covered",
        "median_credit",
        "debits_within_24h_after_credit",
    ]
    for sid in ("S1", "S2", "S4", "S5"):
        case = load_scenario_as_case(sid)
        assert case is not None
        obs = observations(case.statement, _get_disputed_credit(case))
        assert [o.name for o in obs] == expected_names
        by_name = {o.name: o for o in obs}
        assert type(by_name["credits_90d_total"].value) is int
        assert type(by_name["median_credit"].value) is int
        assert type(by_name["debits_within_24h_after_credit"].value) is int
        assert by_name["statement_days_covered"].value >= 85
        for o in obs:
            assert "score" not in o.plain_meaning.lower()
            assert "innocent" not in o.plain_meaning.lower()
            assert "risk" not in o.plain_meaning.lower()


def test_deadlines_s1_s2_s4_s5() -> None:
    """deadlines uses calendar days, marks UNVERIFIED, and omits 90-day note for S4."""
    rules = load_rules()

    for sid in ("S1", "S2", "S5"):
        case = load_scenario_as_case(sid)
        assert case is not None and case.notice is not None
        notes = deadlines(case.notice.placed_on, case.notice.disputed_amount, rules)
        assert len(notes) == 3
        assert [n.days for n in notes] == [7, 15, 90]
        assert case.notice.placed_on is not None
        assert notes[0].date == case.notice.placed_on + dt.timedelta(days=7)
        assert notes[1].date == case.notice.placed_on + dt.timedelta(days=15)
        assert notes[2].date == case.notice.placed_on + dt.timedelta(days=90)
        for note in notes:
            assert note.verified is False
            assert "UNVERIFIED" in note.text
            assert "calendar days" in note.text.lower()

    s4 = load_scenario_as_case("S4")
    assert s4 is not None and s4.notice is not None
    notes_s4 = deadlines(s4.notice.placed_on, s4.notice.disputed_amount, rules)
    assert len(notes_s4) == 1
    assert notes_s4[0].verified is False
    assert "UNVERIFIED" in notes_s4[0].text
    assert "no automatic timeline was found in the sources read" in notes_s4[0].text.lower()
    assert "90" not in notes_s4[0].text
    assert notes_s4[0].date is None
