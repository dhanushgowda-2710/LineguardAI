"""DejaVu TrueType font registration and shared ReportLab canvas/styles."""

from __future__ import annotations

from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, StyleSheet1
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

FONTS_DIR = Path(__file__).resolve().parent / "fonts"
FONT_REGULAR = "DejaVuSans"
FONT_BOLD = "DejaVuSans-Bold"
FONT_ITALIC = "DejaVuSans-Oblique"

FOOTER_TEXT = (
    "Organises evidence only. Not legal advice. Does not decide innocence or release money."
)

_FONTS_REGISTERED = False


def ensure_dejavu_fonts() -> None:
    """Register DejaVuSans TTF fonts so the rupee symbol (₹) renders cleanly."""
    global _FONTS_REGISTERED
    if _FONTS_REGISTERED:
        return

    pdfmetrics.registerFont(TTFont(FONT_REGULAR, str(FONTS_DIR / "DejaVuSans.ttf")))
    pdfmetrics.registerFont(TTFont(FONT_BOLD, str(FONTS_DIR / "DejaVuSans-Bold.ttf")))
    pdfmetrics.registerFont(TTFont(FONT_ITALIC, str(FONTS_DIR / "DejaVuSans-Oblique.ttf")))
    pdfmetrics.registerFontFamily(
        FONT_REGULAR,
        normal=FONT_REGULAR,
        bold=FONT_BOLD,
        italic=FONT_ITALIC,
        boldItalic=FONT_BOLD,
    )
    _FONTS_REGISTERED = True


def build_styles() -> StyleSheet1:
    """Create a stylesheet whose every style uses DejaVuSans (never Helvetica)."""
    ensure_dejavu_fonts()
    styles = StyleSheet1()
    styles.add(
        ParagraphStyle(
            name="DocTitle",
            fontName=FONT_BOLD,
            fontSize=16,
            leading=20,
            textColor=colors.HexColor("#0f172a"),
            spaceAfter=6,
        )
    )
    styles.add(
        ParagraphStyle(
            name="SectionHeading",
            fontName=FONT_BOLD,
            fontSize=12,
            leading=15,
            textColor=colors.HexColor("#0f172a"),
            spaceBefore=12,
            spaceAfter=5,
            keepWithNext=True,
        )
    )
    styles.add(
        ParagraphStyle(
            name="Body",
            fontName=FONT_REGULAR,
            fontSize=9.5,
            leading=13.5,
            textColor=colors.HexColor("#1e293b"),
            spaceAfter=4,
        )
    )
    styles.add(
        ParagraphStyle(
            name="BodyBold",
            fontName=FONT_BOLD,
            fontSize=9.5,
            leading=13.5,
            textColor=colors.HexColor("#0f172a"),
            spaceAfter=4,
        )
    )
    styles.add(
        ParagraphStyle(
            name="Caveat",
            fontName=FONT_ITALIC,
            fontSize=8.5,
            leading=12,
            textColor=colors.HexColor("#475569"),
            spaceAfter=4,
        )
    )
    styles.add(
        ParagraphStyle(
            name="TableCell",
            fontName=FONT_REGULAR,
            fontSize=8.5,
            leading=11.5,
            textColor=colors.HexColor("#1e293b"),
        )
    )
    styles.add(
        ParagraphStyle(
            name="TableHeader",
            fontName=FONT_BOLD,
            fontSize=8.5,
            leading=11.5,
            textColor=colors.HexColor("#0f172a"),
        )
    )
    return styles


class LienGuardCanvas(canvas.Canvas):
    """Canvas that stamps page numbers, optional SIMULATED/DRAFT headers, and mandatory footer."""

    def __init__(
        self,
        *args,
        simulated: bool = False,
        draft_banner: str | None = None,
        **kwargs,
    ) -> None:
        super().__init__(*args, **kwargs)
        ensure_dejavu_fonts()
        self._saved_page_states: list[dict] = []
        self._simulated = simulated
        self._draft_banner = draft_banner

    def showPage(self) -> None:
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self) -> None:
        total_pages = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self._draw_chrome(total_pages)
            super().showPage()
        super().save()

    def _draw_chrome(self, total_pages: int) -> None:
        width, height = A4
        self.saveState()

        # Top header band(s)
        top_y = height - 24
        if self._simulated:
            self.setFillColor(colors.HexColor("#fef3c7"))
            self.rect(36, top_y - 4, width - 72, 16, fill=1, stroke=0)
            self.setFillColor(colors.HexColor("#78350f"))
            self.setFont(FONT_BOLD, 8.5)
            self.drawCentredString(width / 2, top_y, "SIMULATED DEMO DATA")
            top_y -= 18

        if self._draft_banner:
            self.setFillColor(colors.HexColor("#e2e8f0"))
            self.rect(36, top_y - 4, width - 72, 16, fill=1, stroke=0)
            self.setFillColor(colors.HexColor("#0f172a"))
            self.setFont(FONT_BOLD, 8.5)
            self.drawCentredString(width / 2, top_y, self._draft_banner)

        # Bottom rule and mandatory footer on every page
        self.setStrokeColor(colors.HexColor("#cbd5e1"))
        self.setLineWidth(0.6)
        self.line(36, 36, width - 36, 36)

        self.setFillColor(colors.HexColor("#475569"))
        self.setFont(FONT_REGULAR, 7.5)
        self.drawString(36, 23, FOOTER_TEXT)
        self.drawRightString(width - 36, 23, f"Page {self._pageNumber} of {total_pages}")

        self.restoreState()
