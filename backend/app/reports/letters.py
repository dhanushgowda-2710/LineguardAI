"""Draft request letter PDF generators using ReportLab Platypus."""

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
from app.schemas import AnalysisResult, Case, format_inr

DRAFT_BANNER = "DRAFT - review before sending"


def normalize_letter_kind(kind: str) -> str | None:
    """Map letter kind aliases ('a', 'hold_details', 'b', 'hold_review') to canonical IDs."""
    cleaned = kind.strip().lower()
    if cleaned in ("a", "hold_details"):
        return "hold_details"
    if cleaned in ("b", "hold_review"):
        return "hold_review"
    return None


def _p(text: str, style) -> Paragraph:
    return Paragraph(escape(text), style)


def _notice_summary_table(case: Case, styles) -> Table:
    n = case.notice
    acct_str = f"XXXX{case.account_last4}" if case.account_last4 else "Not stated"
    disputed_utrs = (
        ", ".join(dict.fromkeys(c.utr for c in n.complaints))
        if n and n.complaints
        else (case.disputed_utr or "Not stated")
    )
    rows = [
        [_p("Notice Detail", styles["TableHeader"]), _p("Recorded Value", styles["TableHeader"])],
        [_p("Account Reference", styles["TableCell"]), _p(acct_str, styles["TableCell"])],
        [
            _p("Hold Type", styles["TableCell"]),
            _p(n.type.value if n else "UNKNOWN", styles["TableCell"]),
        ],
        [
            _p("Issuing Authority", styles["TableCell"]),
            _p((n.authority if n and n.authority else "Not stated"), styles["TableCell"]),
        ],
        [
            _p("Complaint / Notice Reference", styles["TableCell"]),
            _p((n.reference_no if n and n.reference_no else "Not stated"), styles["TableCell"]),
        ],
        [
            _p("Notice Placed Date", styles["TableCell"]),
            _p(
                n.placed_on.isoformat() if n and n.placed_on else "Not stated",
                styles["TableCell"],
            ),
        ],
        [
            _p("Disputed Amount", styles["TableCell"]),
            _p(
                format_inr(n.disputed_amount) if n else "Not stated",
                styles["TableCell"],
            ),
        ],
        [
            _p("Held / Frozen Amount", styles["TableCell"]),
            _p(
                format_inr(n.held_amount) if n and n.held_amount is not None else "Not stated",
                styles["TableCell"],
            ),
        ],
        [_p("Disputed UTR(s)", styles["TableCell"]), _p(disputed_utrs, styles["TableCell"])],
    ]
    tbl = Table(rows, colWidths=[175, 348], repeatRows=1)
    tbl.setStyle(
        TableStyle(
            [
                ("FONTNAME", (0, 0), (-1, 0), FONT_BOLD),
                ("FONTNAME", (0, 1), (-1, -1), FONT_REGULAR),
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f1f5f9")),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    return tbl


def build_letter_pdf(
    case: Case,
    analysis: AnalysisResult,
    kind: str,
    generated_at: dt.datetime | None = None,
) -> bytes:
    """Generate either draft request letter ('hold_details' or 'hold_review') as PDF bytes."""
    canonical = normalize_letter_kind(kind)
    if canonical is None:
        raise ValueError(f"Unsupported letter kind: {kind}")

    ensure_dejavu_fonts()
    styles = build_styles()
    buf = io.BytesIO()
    top_margin = 72 if case.simulated else 54

    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=36,
        rightMargin=36,
        topMargin=top_margin,
        bottomMargin=48,
        title=f"LienGuard Draft Letter ({canonical}) - {case.id}",
    )

    story: list = []
    date_str = (generated_at or dt.datetime.now(dt.timezone.utc)).date().isoformat()
    bank_name = case.notice.bank if case.notice and case.notice.bank else "the Bank"
    authority = (
        case.notice.authority
        if case.notice and case.notice.authority
        else "the issuing authority"
    )
    ref_no = (
        case.notice.reference_no
        if case.notice and case.notice.reference_no
        else "the referenced complaint"
    )
    disputed_amt = format_inr(analysis.hold_check.disputed_total)

    if canonical == "hold_details":
        story.append(
            _p("Draft Letter (a): Request for Hold Details — DRAFT - review before sending", styles["DocTitle"])
        )
        story.append(_p(f"Date: {date_str}", styles["Body"]))
        story.append(_p(f"To: The Nodal Officer / Grievance Redressal Officer, {bank_name}", styles["BodyBold"]))
        story.append(
            _p(
                f"Subject: Request for written details of hold / debit restriction (Ref: {ref_no})",
                styles["BodyBold"],
            )
        )
        story.append(Spacer(1, 6))
        story.append(_p("Dear Nodal Officer,", styles["Body"]))
        story.append(
            _p(
                "We are writing regarding the restriction noted on our account as summarised below:",
                styles["Body"],
            )
        )
        story.append(Spacer(1, 4))
        story.append(_notice_summary_table(case, styles))
        story.append(Spacer(1, 8))
        story.append(
            _p(
                f"We request that you provide the following written details so we can understand the "
                f"basis of the restriction and respond properly to {authority}:",
                styles["Body"],
            )
        )
        for item in (
            "1. The exact authority name, police station / cyber cell, and order or intimation reference number.",
            "2. The hold type (lien mark vs. full debit freeze) and the exact date the restriction was placed.",
            f"3. The exact disputed amount ({disputed_amt} as noted on record) and the exact amount currently held or frozen.",
            "4. Confirmation of whether the restriction is intended to apply only to the disputed amount or to the entire account balance.",
            "5. The officer contact / nodal channel to which supporting transaction records may be submitted for review.",
        ):
            story.append(_p(item, styles["Body"]))
        story.append(Spacer(1, 6))
        story.append(
            _p(
                "We request your written response at your earliest convenience. This draft is for "
                "information gathering and review preparation only and is not legal advice.",
                styles["Body"],
            )
        )
    else:
        story.append(
            _p("Draft Letter (b): Request for Review of Hold — DRAFT - review before sending", styles["DocTitle"])
        )
        story.append(_p(f"Date: {date_str}", styles["Body"]))
        story.append(
            _p(
                f"To: The Nodal Officer ({bank_name}) / Investigating Officer ({authority})",
                styles["BodyBold"],
            )
        )
        story.append(
            _p(
                f"Subject: Request for review of hold / restriction (Ref: {ref_no})",
                styles["BodyBold"],
            )
        )
        story.append(Spacer(1, 6))
        story.append(_p("Dear Sir / Madam,", styles["Body"]))
        story.append(
            _p(
                f"We request a review of the hold placed on our account in connection with {ref_no}. "
                f"Where the underlying order and applicable procedures allow, we request that any "
                f"restriction be limited to the disputed amount of {disputed_amt} rather than locking "
                f"excess funds in the account.",
                styles["Body"],
            )
        )
        story.append(Spacer(1, 4))
        story.append(_notice_summary_table(case, styles))
        story.append(Spacer(1, 8))

        story.append(_p("Summary of Facts Checked (Including Conflicting & Unverified Items)", styles["SectionHeading"]))
        story.append(_p(f"• Hold size comparison: {analysis.hold_check.summary}", styles["Body"]))
        story.append(_p(f"• Account balance coverage: {analysis.coverage.summary}", styles["Body"]))

        if not analysis.ledger:
            story.append(
                _p(
                    "• Evidence ledger: Analysis incomplete because no bank statement has been supplied yet.",
                    styles["Body"],
                )
            )
        else:
            for item in analysis.ledger:
                story.append(
                    _p(
                        f"• [{item.status.value}] {item.subject}: {item.verified_what}",
                        styles["Body"],
                    )
                )

        if analysis.missing_records:
            story.append(_p("Records Currently Absent (Informational):", styles["BodyBold"]))
            for rec in analysis.missing_records:
                story.append(_p(f"• {rec.record_type}: {rec.description}", styles["Body"]))

        if analysis.deadline_notes:
            story.append(_p("Published Timeline Notes (Marked UNVERIFIED Until Confirmed):", styles["BodyBold"]))
            for note in analysis.deadline_notes:
                tag = "VERIFIED" if note.verified else "UNVERIFIED"
                story.append(_p(f"• [{tag}] {note.text}", styles["Body"]))

        story.append(Spacer(1, 6))
        story.append(
            _p(
                "We request that the reviewer examine all records above — including any items marked "
                "CLAIMED, CONFLICTING, or UNVERIFIED — and advise on the next steps or whether the "
                "hold can be limited to the disputed amount.",
                styles["Body"],
            )
        )

    story.append(Spacer(1, 10))
    story.append(_p("Sincerely,", styles["Body"]))
    story.append(_p("Account Holder (DRAFT - review before sending; not legal advice)", styles["BodyBold"]))

    def _make_canvas(*args, **kwargs):
        return LienGuardCanvas(
            *args,
            simulated=case.simulated,
            draft_banner=DRAFT_BANNER,
            **kwargs,
        )

    doc.build(story, canvasmaker=_make_canvas)
    return buf.getvalue()
