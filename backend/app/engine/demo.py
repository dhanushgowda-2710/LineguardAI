"""CLI helper to print hold_check, coverage, observations, and deadlines for a scenario."""

from __future__ import annotations

import sys

from app.engine.coverage import coverage
from app.engine.deadlines import deadlines, load_rules
from app.engine.hold_check import hold_check
from app.engine.observations import observations
from app.sample_data.loader import load_scenario_as_case


def main() -> None:
    """Run and print all four deterministic checks for a scenario ID (default: S1)."""
    scenario_id = sys.argv[1] if len(sys.argv) > 1 else "S1"
    case = load_scenario_as_case(scenario_id)
    if case is None:
        raise SystemExit(f"Scenario '{scenario_id}' not found")

    disputed_credit = None
    if case.statement is not None and case.disputed_utr:
        matches = [
            r for r in case.statement.rows if r.ref == case.disputed_utr and r.credit > 0
        ]
        if len(matches) == 1:
            disputed_credit = matches[0]

    hold_res = hold_check(case.notice)
    cov_res = coverage(case.statement, disputed_credit, hold_res.disputed_total)
    obs_res = observations(case.statement, disputed_credit)
    dl_res = deadlines(
        case.notice.placed_on if case.notice else None,
        hold_res.disputed_total,
        load_rules(),
    )

    print(f"=== {scenario_id}: {case.title} ===")
    print("\n[1] HOLD CHECK")
    print(f"  flag:       {hold_res.flag.value}")
    print(f"  summary:    {hold_res.summary}")
    print(f"  diff_paise: {hold_res.difference}")
    for q in hold_res.questions_for_reviewer:
        print(f"  question:   {q}")

    print("\n[2] COVERAGE CHECK")
    print(f"  covers:     {cov_res.covers_disputed}")
    print(f"  summary:    {cov_res.summary}")

    print("\n[3] OBSERVATIONS")
    if not obs_res:
        print("  (none - no statement supplied)")
    for obs in obs_res:
        print(f"  - {obs.name}: {obs.formatted_value} -> {obs.plain_meaning}")

    print("\n[4] DEADLINE NOTES")
    for note in dl_res:
        due = note.date.isoformat() if note.date else "N/A"
        print(f"  - [{due}] verified={note.verified} | {note.text} (source: {note.source})")


if __name__ == "__main__":
    main()
