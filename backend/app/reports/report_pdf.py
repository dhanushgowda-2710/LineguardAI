"""Tamper-evident 12-section review report PDF generator using ReportLab Platypus."""

from __future__ import annotations

import datetime as dt
import io
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.reports.fonts import (
    FONT_BOLD,
    FONT_REGULAR,
    LienGuardCanvas,
    build_styles,
    ensure_dejavu_fonts,
)
from app.schemas import AnalysisResult, AuditEvent, Case, format_inr


def _p(text: str, style) -> Paragraph:
    return Paragraph(escape(text), style)


def _table(data: list[list], col_widths: list[float], header_bg: str = "#f1f5f9") -> Table:
    tbl = Table(data, colWidths=col_widths, repeatRows=1)
    tbl.setStyle(
        TableStyle(
            [
                ("FONTNAME", (0, 0), (-1, 0), FONT_BOLD),
                ("FONTNAME", (0, 1), (-1, -1), FONT_REGULAR),
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(header_bg)),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    return tbl


def _find_disputed_credit_amount(case: Case) -> int | None:
    if case.statement is None:
        return None
    utrs = (
        [c.utr for c in case.notice.complaints]
        if case.notice and case.notice.complaints
        else ([case.disputed_utr] if case.disputed_utr else [])
    )
    total = 0
    found = False
    for utr in set(utrs):
        matches = [r for r in case.statement.rows if r.ref == utr and r.credit > 0]
        if len(matches) == 1:
            total += matches[0].credit
            found = True
    return total if found else None


def build_report_pdf(
    case: Case,
    analysis: AnalysisResult,
    audit_events: list[AuditEvent],
    generated_at: dt.datetime | None = None,
) -> bytes:
    """Build the 12-section LienGuard v2 review report PDF."""
    ensure_dejavu_fonts()
    styles = build_styles()
    buf = io.BytesIO()
    top_margin = 54 if case.simulated else 42

    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=36,
        rightMargin=36,
        topMargin=top_margin,
        bottomMargin=48,
        title=f"LienGuard Review Report - {case.id}",
    )

    story: list = []
    ts_str = (generated_at or dt.datetime.now(dt.timezone.utc)).isoformat()
    audit_head_hash = audit_events[-1].hash if audit_events else "None"

    story.append(_p("LienGuard v2 — Case Evidence Review Report", styles["DocTitle"]))
    if case.simulated:
        story.append(
            _p(
                "SIMULATED DEMO DATA: Synthetic test case for demonstration only.",
                styles["Caveat"],
            )
        )
    story.append(Spacer(1, 6))

    # 1. Case summary
    story.append(_p("1. Case Summary", styles["SectionHeading"]))
    acct_str = f"XXXX{case.account_last4}" if case.account_last4 else "Not supplied"
    stmt_trust = (
        case.statement.source_trust.value if case.statement else "No statement supplied"
    )
    summary_rows = [
        [_p("Field", styles["TableHeader"]), _p("Value", styles["TableHeader"])],
        [_p("Case ID", styles["TableCell"]), _p(case.id, styles["TableCell"])],
        [_p("Case Title", styles["TableCell"]), _p(case.title, styles["TableCell"])],
        [_p("Account (masked)", styles["TableCell"]), _p(acct_str, styles["TableCell"])],
        [_p("Statement Source Trust", styles["TableCell"]), _p(stmt_trust, styles["TableCell"])],
        [
            _p("Analysis Status", styles["TableCell"]),
            _p(
                analysis.incomplete_reason
                or "Complete (all deterministic checks executed)",
                styles["TableCell"],
            ),
        ],
    ]
    story.append(_table(summary_rows, [160, 363]))

    # 2. What the notice says
    story.append(_p("2. What the Notice Says", styles["SectionHeading"]))
    if case.notice is None:
        story.append(_p("No freeze or lien notice has been recorded yet.", styles["Body"]))
    else:
        n = case.notice
        notice_rows = [
            [_p("Notice Field", styles["TableHeader"]), _p("Value", styles["TableHeader"])],
            [_p("Type", styles["TableCell"]), _p(n.type.value, styles["TableCell"])],
            [_p("Authority", styles["TableCell"]), _p(n.authority or "Not stated", styles["TableCell"])],
            [_p("Reference No.", styles["TableCell"]), _p(n.reference_no or "Not stated", styles["TableCell"])],
            [_p("Bank", styles["TableCell"]), _p(n.bank or "Not stated", styles["TableCell"])],
            [
                _p("Placed On", styles["TableCell"]),
                _p(n.placed_on.isoformat() if n.placed_on else "Not stated", styles["TableCell"]),
            ],
            [
                _p("Complaints Listed", styles["TableCell"]),
                _p(
                    "; ".join(
                        f"{c.complaint_ref} ({format_inr(c.disputed_amount)}, UTR {c.utr})"
                        for c in n.complaints
                    )
                    or "None",
                    styles["TableCell"],
                ),
            ],
        ]
        story.append(_table(notice_rows, [160, 363]))

    # 3. Amount reconciliation table (separate rows, never netted)
    story.append(_p("3. Amount Reconciliation Table", styles["SectionHeading"]))
    story.append(
        _p(
            "Each figure is listed on a separate row and is never netted or combined across sources.",
            styles["Caveat"],
        )
    )
    reported_disputed = (
        sum(c.disputed_amount for c in case.notice.complaints)
        if case.notice and case.notice.complaints
        else (case.notice.disputed_amount if case.notice else 0)
    )
    credit_amt = _find_disputed_credit_amount(case)
    notice_amt = case.notice.disputed_amount if case.notice else None
    held_amt = case.notice.held_amount if case.notice else None
    curr_bal = analysis.coverage.current_balance

    recon_rows = [
        [_p("Item (kept separate)", styles["TableHeader"]), _p("Amount", styles["TableHeader"])],
        [
            _p("Reported disputed amount (sum of complaints)", styles["TableCell"]),
            _p(format_inr(reported_disputed), styles["TableCell"]),
        ],
        [
            _p("Amount of the statement credit", styles["TableCell"]),
            _p(
                format_inr(credit_amt) if credit_amt is not None else "Not matched / no statement",
                styles["TableCell"],
            ),
        ],
        [
            _p("Notice disputed amount", styles["TableCell"]),
            _p(
                format_inr(notice_amt) if notice_amt is not None else "No notice",
                styles["TableCell"],
            ),
        ],
        [
            _p("Held / frozen amount", styles["TableCell"]),
            _p(
                format_inr(held_amt) if held_amt is not None else "Not stated in notice",
                styles["TableCell"],
            ),
        ],
        [
            _p("Current statement balance", styles["TableCell"]),
            _p(
                format_inr(curr_bal) if curr_bal is not None else "No statement supplied",
                styles["TableCell"],
            ),
        ],
    ]
    story.append(_table(recon_rows, [320, 203]))

    # 4. Evidence ledger
    story.append(_p("4. Evidence Ledger", styles["SectionHeading"]))
    if not analysis.ledger:
        story.append(
            _p(
                "Analysis incomplete: no statement supplied; zero items are VERIFIED.",
                styles["Body"],
            )
        )
    else:
        ledger_rows = [
            [
                _p("Subject", styles["TableHeader"]),
                _p("Status", styles["TableHeader"]),
                _p("What Exactly Is Verified", styles["TableHeader"]),
            ]
        ]
        for item in analysis.ledger:
            ledger_rows.append(
                [
                    _p(item.subject, styles["TableCell"]),
                    _p(item.status.value, styles["TableHeader"]),
                    _p(item.verified_what, styles["TableCell"]),
                ]
            )
        story.append(_table(ledger_rows, [155, 85, 283]))

    # 5. Hold check
    story.append(_p("5. Hold Check", styles["SectionHeading"]))
    story.append(_p(f"Flag: {analysis.hold_check.flag.value}", styles["BodyBold"]))
    story.append(_p(analysis.hold_check.summary, styles["Body"]))

    # 6. Coverage check
    story.append(_p("6. Coverage Check", styles["SectionHeading"]))
    story.append(_p(analysis.coverage.summary, styles["Body"]))
    if analysis.coverage.fungibility_note not in analysis.coverage.summary:
        story.append(_p(analysis.coverage.fungibility_note, styles["Caveat"]))

    # 7. Observations (with "descriptive only" caveat)
    story.append(_p("7. Observations", styles["SectionHeading"]))
    story.append(
        _p(
            "Descriptive only: these figures summarise statement records and do not score, "
            "rank, or judge an account.",
            styles["Caveat"],
        )
    )
    if not analysis.observations:
        msg = (
            "Analysis incomplete: no statement observations available."
            if analysis.incomplete
            else "No statement observations available."
        )
        story.append(_p(msg, styles["Body"]))
    else:
        obs_rows = [
            [
                _p("Metric", styles["TableHeader"]),
                _p("Value", styles["TableHeader"]),
                _p("Plain Meaning", styles["TableHeader"]),
            ]
        ]
        for obs in analysis.observations:
            obs_rows.append(
                [
                    _p(obs.name, styles["TableCell"]),
                    _p(obs.formatted_value, styles["TableCell"]),
                    _p(obs.plain_meaning, styles["TableCell"]),
                ]
            )
        story.append(_table(obs_rows, [145, 85, 293]))

    # 8. Deadline notes (UNVERIFIED while verified=false)
    story.append(_p("8. Deadline Notes", styles["SectionHeading"]))
    for note in analysis.deadline_notes:
        status_tag = "VERIFIED" if note.verified else "UNVERIFIED"
        due_txt = note.date.isoformat() if note.date else "N/A"
        story.append(
            _p(
                f"[{status_tag}] (Due: {due_txt}) {note.text} — Source: {note.source}",
                styles["Body"],
            )
        )

    # 9. Missing records
    story.append(_p("9. Missing Records", styles["SectionHeading"]))
    if not analysis.missing_records:
        story.append(_p("None noted.", styles["Body"]))
    else:
        for rec in analysis.missing_records:
            story.append(
                _p(f"• {rec.record_type}: {rec.description} ({rec.note})", styles["Body"])
            )

    # 10. Questions for the reviewer
    story.append(_p("10. Questions for the Reviewer", styles["SectionHeading"]))
    questions = list(analysis.hold_check.questions_for_reviewer)
    if any(item.status.value == "CONFLICTING" for item in analysis.ledger):
        questions.append(
            "A reviewer may wish to examine the items marked CONFLICTING in Section 4."
        )
    if not questions:
        story.append(_p("No specific reviewer questions generated.", styles["Body"]))
    else:
        for q in questions:
            story.append(_p(f"• {q}", styles["Body"]))

    # 11. Integrity
    story.append(_p("11. Integrity", styles["SectionHeading"]))
    integrity_rows = [
        [_p("Integrity Field", styles["TableHeader"]), _p("Value", styles["TableHeader"])],
        [
            _p("Analysis JSON SHA-256", styles["TableCell"]),
            _p(analysis.analysis_sha256, styles["TableCell"]),
        ],
        [
            _p("Audit-Chain Head Hash", styles["TableCell"]),
            _p(audit_head_hash, styles["TableCell"]),
        ],
        [_p("Engine Version", styles["TableCell"]), _p(analysis.engine_version, styles["TableCell"])],
        [_p("Report Generated (UTC)", styles["TableCell"]), _p(ts_str, styles["TableCell"])],
    ]
    story.append(_table(integrity_rows, [160, 363]))

    # 12. Limits
    story.append(_p("12. Limits — What This Report Does Not Prove", styles["SectionHeading"]))
    limits_text = (
        "This report does not decide innocence. It organises documents and checks consistency "
        "against supplied records. It does NOT verify authenticity or delivery for account-holder "
        "uploads (which remain CLAIMED), does NOT trace physical rupees across mixed funds, does "
        "NOT connect live to banks, police, CFCFRMS, GST, or Account Aggregator, does NOT "
        "constitute legal advice, and cannot order or release held funds."
    )
    limits_box = Table([[_p(limits_text, styles["Body"])]], colWidths=[523])
    limits_box.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f8fafc")),
                ("BOX", (0, 0), (-1, -1), 1.0, colors.HexColor("#64748b")),
                ("LEFTPADDING", (0, 0), (-1, -1), 10),
                ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                ("TOPPADDING", (0, 0), (-1, -1), 8),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
            ]
        )
    )
    story.append(limits_box)

    def _make_canvas(*args, **kwargs):
        return LienGuardCanvas(*args, simulated=case.simulated, **kwargs)

    doc.build(story, canvasmaker=_make_canvas)
    return buf.getvalue()
