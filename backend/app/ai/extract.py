"""Structured extraction of notices and bills via Gemini or deterministic/mock fallback.

Returns proposed fields only (each field = {value, confidence, evidence_text}).
Nothing is saved to the database; fields remain editable before saving.
"""

from __future__ import annotations

import concurrent.futures
import datetime as dt
import io
import json
import re
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import TypeVar

from google import genai
from google.genai import types
from pydantic import BaseModel, ConfigDict, Field, StrictInt
from pypdf import PdfReader

from app.config import settings

MOCK_FIXTURES_DIR = Path(__file__).resolve().parent / "mock_fixtures"
LIVE_TIMEOUT_SECONDS = 10.0
AI_UNAVAILABLE_FLAG = "AI unavailable - enter manually"

COMMON_EXTRACTION_RULES = (
    "You are reading a bank freeze/lien notice or supporting bill document for human review. "
    "Follow these rules strictly:\n"
    "1. Extract only what is printed in the document.\n"
    "2. Return null if absent.\n"
    "3. Do not infer or guess amounts, dates, UTRs, or names.\n"
    "4. Copy the evidence text verbatim from the document for each extracted field.\n"
    "5. Format all dates in ISO format (YYYY-MM-DD).\n"
    "6. Return amounts as printed plus a parsed integer in paise (for example, ₹450 -> 45000, "
    "₹1,20,000 -> 12000000). Never output floating-point paise.\n"
    "7. Provide a confidence score between 0.0 and 1.0 (0.0 when null)."
)

NOTICE_EXTRACTION_INSTRUCTION = (
    f"{COMMON_EXTRACTION_RULES}\n\n"
    "Extract notice fields:\n"
    "- notice_type: LIEN, DEBIT_FREEZE, or UNKNOWN\n"
    "- authority: issuing police/cyber cell or authority\n"
    "- reference_no: notice/acknowledgement/complaint reference number\n"
    "- bank: bank name\n"
    "- placed_on: notice/hold date in ISO format (YYYY-MM-DD)\n"
    "- disputed_utr: disputed transaction UTR/reference\n"
    "- disputed_amount_printed / disputed_amount_paise\n"
    "- held_amount_printed / held_amount_paise"
)

INVOICE_EXTRACTION_INSTRUCTION = (
    f"{COMMON_EXTRACTION_RULES}\n\n"
    "Extract supporting bill/invoice fields:\n"
    "- doc_kind: INVOICE, POS, DELIVERY, or OTHER\n"
    "- invoice_no: bill or invoice number\n"
    "- date: bill/invoice date in ISO format (YYYY-MM-DD)\n"
    "- customer_name: customer/payer name printed on the bill\n"
    "- utr: UPI/payment reference UTR if printed\n"
    "- amount_printed / amount_paise"
)

_BANK_PATTERNS: list[tuple[str, str]] = [
    (r"\b(?:State Bank of India|SBI)\b", "State Bank of India (SBI)"),
    (r"\bHDFC(?:\s*Bank(?:\s*Ltd\.?)?)?\b", "HDFC Bank"),
    (r"\bICICI(?:\s*Bank(?:\s*Ltd\.?)?)?\b", "ICICI Bank"),
    (r"\bAxis(?:\s*Bank(?:\s*Ltd\.?)?)?\b", "Axis Bank"),
    (r"\b(?:Punjab National Bank|PNB)\b", "Punjab National Bank (PNB)"),
    (r"\bBank of Baroda\b", "Bank of Baroda"),
    (r"\bCanara Bank\b", "Canara Bank"),
    (r"\bUnion Bank of India\b", "Union Bank of India"),
    (r"\bKotak(?:\s*Mahindra)?(?:\s*Bank)?\b", "Kotak Mahindra Bank"),
    (r"\bYes Bank\b", "Yes Bank"),
]


class ExtractedStrField(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: str | None = None
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    evidence_text: str | None = None


class ExtractedIntField(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: StrictInt | None = None
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    evidence_text: str | None = None


class NoticeExtractionPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    notice_type: ExtractedStrField = Field(default_factory=ExtractedStrField)
    authority: ExtractedStrField = Field(default_factory=ExtractedStrField)
    reference_no: ExtractedStrField = Field(default_factory=ExtractedStrField)
    bank: ExtractedStrField = Field(default_factory=ExtractedStrField)
    placed_on: ExtractedStrField = Field(default_factory=ExtractedStrField)
    disputed_utr: ExtractedStrField = Field(default_factory=ExtractedStrField)
    disputed_amount_printed: ExtractedStrField = Field(default_factory=ExtractedStrField)
    disputed_amount_paise: ExtractedIntField = Field(default_factory=ExtractedIntField)
    held_amount_printed: ExtractedStrField = Field(default_factory=ExtractedStrField)
    held_amount_paise: ExtractedIntField = Field(default_factory=ExtractedIntField)


class InvoiceExtractionPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    doc_kind: ExtractedStrField = Field(default_factory=ExtractedStrField)
    invoice_no: ExtractedStrField = Field(default_factory=ExtractedStrField)
    date: ExtractedStrField = Field(default_factory=ExtractedStrField)
    customer_name: ExtractedStrField = Field(default_factory=ExtractedStrField)
    utr: ExtractedStrField = Field(default_factory=ExtractedStrField)
    amount_printed: ExtractedStrField = Field(default_factory=ExtractedStrField)
    amount_paise: ExtractedIntField = Field(default_factory=ExtractedIntField)


class ExtractedNotice(NoticeExtractionPayload):
    """Proposed notice fields awaiting review/edit."""

    ai_mode: str = "mock"
    status_flag: str | None = None
    requires_human_confirmation: bool = True


class ExtractedInvoice(InvoiceExtractionPayload):
    """Proposed invoice/bill fields awaiting review/edit."""

    ai_mode: str = "mock"
    status_flag: str | None = None
    requires_human_confirmation: bool = True


PayloadT = TypeVar("PayloadT", NoticeExtractionPayload, InvoiceExtractionPayload)


def _extract_plain_text(file_bytes_or_text: bytes | str, mime: str) -> str:
    if isinstance(file_bytes_or_text, str):
        return file_bytes_or_text
    if mime == "application/pdf" or file_bytes_or_text.startswith(b"%PDF"):
        try:
            reader = PdfReader(io.BytesIO(file_bytes_or_text))
            pages = [page.extract_text() or "" for page in reader.pages]
            joined = "\n".join(pages).strip()
            if joined:
                return joined
        except Exception:
            pass
    return file_bytes_or_text.decode("utf-8", errors="ignore")


def _match_known_fixture_variant(sample_text: str) -> str | None:
    """Return 's1' or 's3' only when explicit scenario markers appear; else None."""
    upper = sample_text.upper()
    if any(m in upper for m in ("S3", "KIRAN", "3003", "SIM-KE-301", "VIKRAM TRADING")):
        return "s3"
    if any(
        m in upper
        for m in (
            "RAVI'S CHAI",
            "SIMUTRS1DISP001",
            "SIM-RCC-104",
            "SIM-NCCRP-2026-1001",
        )
    ):
        return "s1"
    return None


def _load_mock_fixture(kind: str, variant: str) -> dict:
    fixture_path = MOCK_FIXTURES_DIR / f"{kind}_{variant}.json"
    return json.loads(fixture_path.read_text(encoding="utf-8"))


def _rupees_to_paise_int(raw: str) -> int | None:
    cleaned = raw.replace(",", "").strip()
    if not cleaned:
        return None
    try:
        dec = Decimal(cleaned)
    except InvalidOperation:
        return None
    if dec < 0:
        return None
    return int(dec * 100)


def _parse_iso_date(text: str) -> tuple[str, str] | None:
    iso = re.search(r"\b(20\d{2}-\d{2}-\d{2})\b", text)
    if iso:
        return iso.group(1), iso.group(0)
    dmy = re.search(r"\b(\d{2})[-/](\d{2})[-/](20\d{2})\b", text)
    if dmy:
        day, mon, yr = dmy.groups()
        try:
            parsed = dt.date(int(yr), int(mon), int(day))
            return parsed.isoformat(), dmy.group(0)
        except ValueError:
            return None
    return None


def _str_field(value: str | None, confidence: float, evidence: str | None) -> ExtractedStrField:
    if value is None:
        return ExtractedStrField()
    return ExtractedStrField(value=value, confidence=confidence, evidence_text=evidence)


def _int_field(value: int | None, confidence: float, evidence: str | None) -> ExtractedIntField:
    if value is None:
        return ExtractedIntField()
    return ExtractedIntField(value=value, confidence=confidence, evidence_text=evidence)


def _parse_custom_notice(text: str) -> NoticeExtractionPayload:
    """Deterministically parse real pasted/uploaded freeze notice fields without guessing."""
    lower = text.lower()
    if any(k in lower for k in ("debit freeze", "account freeze", "frozen", "debit-freeze")):
        m = re.search(r"(?:debit[\s-]*freeze|account\s+freeze|frozen)", text, re.I)
        nt_field = _str_field("DEBIT_FREEZE", 0.92, m.group(0) if m else "debit freeze")
    elif any(k in lower for k in ("lien", "hold marked", "lien mark")):
        m = re.search(r"(?:lien\s*mark(?:ed)?|hold\s*marked|lien)", text, re.I)
        nt_field = _str_field("LIEN", 0.92, m.group(0) if m else "lien")
    else:
        nt_field = ExtractedStrField()

    ref_m = re.search(
        r"(?:Acknowledgement|Ack\.?|Complaint|Reference|Ref\.?|FIR|Case)[ \t]*(?:(?:No\.?|Number|ID|#)[ \t]*[:\-]?|[:#])[ \t]*([A-Z0-9/-]*\d[A-Z0-9/-]{2,})",
        text,
        re.I,
    ) or re.search(r"\b((?:NCCRP|NCRP|FIR|COMP|CYB)[-/A-Z0-9]*\d[A-Z0-9/-]*)\b", text, re.I)
    ref_field = _str_field(ref_m.group(1).strip(), 0.93, ref_m.group(0).strip()) if ref_m else ExtractedStrField()

    bank_field = ExtractedStrField()
    for pat, canonical in _BANK_PATTERNS:
        bm = re.search(pat, text, re.I)
        if bm:
            bank_field = _str_field(canonical, 0.94, bm.group(0).strip())
            break
    if bank_field.value is None:
        bm = re.search(r"(?:Bank\s*Name|Bank)\s*[:\-]\s*([^\n,;]{3,50})", text, re.I)
        if bm:
            bank_field = _str_field(bm.group(1).strip(), 0.85, bm.group(0).strip())

    auth_m = re.search(
        r"(?:Freezing\s*Authority|Issuing\s*Authority|Police\s*Station|Authority|Cyber\s*Crime(?:\s*Police\s*Station|\s*Cell)?)\s*[:\-]\s*([^\n;]{4,80})",
        text,
        re.I,
    ) or re.search(r"\b([A-Za-z\s]{2,35}Cyber\s*Crime\s*(?:Police\s*Station|Cell|PS|Unit))\b", text, re.I)
    auth_field = _str_field(auth_m.group(1).strip(), 0.89, auth_m.group(0).strip()) if auth_m else ExtractedStrField()

    dt_res = _parse_iso_date(text)
    date_field = _str_field(dt_res[0], 0.91, dt_res[1]) if dt_res else ExtractedStrField()

    utr_m = re.search(
        r"(?:UTR|RRN|Txn\s*Ref|Transaction\s*(?:Ref(?:erence)?|ID|No\.?))\s*(?:No\.?|#)?\s*[:\-]?\s*([A-Z0-9]{8,24})",
        text,
        re.I,
    ) or re.search(r"\b(\d{12})\b", text)
    utr_field = _str_field(utr_m.group(1).strip(), 0.92, utr_m.group(0).strip()) if utr_m else ExtractedStrField()

    disp_m = re.search(
        r"(?:Disputed|Fraud|Complaint|Claim)\s*(?:Amount|Sum|Value)?\s*[:\-]?\s*(?:₹|Rs\.?|INR)?\s*([\d,]+(?:\.\d{1,2})?)",
        text,
        re.I,
    )
    held_m = re.search(
        r"(?:Freeze|Frozen|Held|Lien|Hold)\s*(?:Amount|Balance|Sum)?\s*[:\-]?\s*(?:₹|Rs\.?|INR)?\s*([\d,]+(?:\.\d{1,2})?)",
        text,
        re.I,
    )

    disp_paise = _rupees_to_paise_int(disp_m.group(1)) if disp_m else None
    held_paise = _rupees_to_paise_int(held_m.group(1)) if held_m else None

    if disp_paise is None:
        all_amts = re.findall(r"(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)", text, re.I)
        if all_amts:
            disp_paise = _rupees_to_paise_int(all_amts[0])
            disp_printed = f"₹{all_amts[0]}"
            disp_ev = disp_printed
            if held_paise is None and len(all_amts) > 1:
                held_paise = _rupees_to_paise_int(all_amts[1])
                held_printed = f"₹{all_amts[1]}"
                held_ev = held_printed
            else:
                held_printed = held_m.group(0).strip() if held_m else None
                held_ev = held_printed
        else:
            disp_printed = None
            disp_ev = None
            held_printed = held_m.group(0).strip() if held_m else None
            held_ev = held_printed
    else:
        disp_printed = f"₹{disp_m.group(1)}"
        disp_ev = disp_m.group(0).strip()
        held_printed = f"₹{held_m.group(1)}" if held_m else None
        held_ev = held_m.group(0).strip() if held_m else None

    return NoticeExtractionPayload(
        notice_type=nt_field,
        authority=auth_field,
        reference_no=ref_field,
        bank=bank_field,
        placed_on=date_field,
        disputed_utr=utr_field,
        disputed_amount_printed=_str_field(disp_printed, 0.90, disp_ev),
        disputed_amount_paise=_int_field(disp_paise, 0.90, disp_ev),
        held_amount_printed=_str_field(held_printed, 0.90, held_ev),
        held_amount_paise=_int_field(held_paise, 0.90, held_ev),
    )


def _parse_custom_invoice(text: str) -> InvoiceExtractionPayload:
    """Deterministically parse real pasted/uploaded invoice or supporting doc fields."""
    lower = text.lower()
    if any(k in lower for k in ("pos", "receipt", "slip")):
        kind = "POS"
    elif any(k in lower for k in ("delivery", "challan", "waybill", "dispatch")):
        kind = "DELIVERY"
    elif any(k in lower for k in ("invoice", "bill", "order", "gst")):
        kind = "INVOICE"
    else:
        kind = "OTHER"
    kind_field = _str_field(kind, 0.88, kind)

    inv_m = re.search(
        r"(?:Invoice|Inv\.?|Order|Bill|Receipt)[ \t]*(?:(?:No\.?|Number|ID|#)[ \t]*[:\-]?|[:#])[ \t]*([A-Z0-9/-]*\d[A-Z0-9/-]{1,})",
        text,
        re.I,
    ) or re.search(r"\b((?:INV|ORD|REC)[-/A-Z0-9]*\d[A-Z0-9/-]*)\b", text, re.I)
    inv_field = _str_field(inv_m.group(1).strip(), 0.93, inv_m.group(0).strip()) if inv_m else ExtractedStrField()

    dt_res = _parse_iso_date(text)
    date_field = _str_field(dt_res[0], 0.91, dt_res[1]) if dt_res else ExtractedStrField()

    cust_m = re.search(
        r"(?:Customer(?:\s*Name)?|Billed\s*To|Buyer(?:\s*Name)?|Counterparty(?:\s*Name)?|Client(?:\s*Name)?|Party\s*Name)[ \t]*[:\-][ \t]*([A-Za-z][A-Za-z0-9 .,&'-]{1,50})",
        text,
        re.I,
    )
    cust_field = _str_field(cust_m.group(1).strip(), 0.89, cust_m.group(0).strip()) if cust_m else ExtractedStrField()

    utr_m = re.search(
        r"(?:UTR|RRN|Payment\s*Ref|Transaction\s*(?:ID|Ref))\s*(?:No\.?|#)?\s*[:\-]?\s*([A-Z0-9]{8,24})",
        text,
        re.I,
    ) or re.search(r"\b(\d{12})\b", text)
    utr_field = _str_field(utr_m.group(1).strip(), 0.91, utr_m.group(0).strip()) if utr_m else ExtractedStrField()

    amt_m = re.search(
        r"(?:Grand\s*Total|Total|Amount|Paid|Value)\s*[:\-]?\s*(?:₹|Rs\.?|INR)?\s*([\d,]+(?:\.\d{1,2})?)",
        text,
        re.I,
    ) or re.search(r"(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d{1,2})?)", text, re.I)
    amt_paise = _rupees_to_paise_int(amt_m.group(1)) if amt_m else None
    amt_printed = f"₹{amt_m.group(1)}" if amt_m and amt_paise is not None else None
    amt_ev = amt_m.group(0).strip() if amt_m and amt_paise is not None else None

    return InvoiceExtractionPayload(
        doc_kind=kind_field,
        invoice_no=inv_field,
        date=date_field,
        customer_name=cust_field,
        utr=utr_field,
        amount_printed=_str_field(amt_printed, 0.90, amt_ev),
        amount_paise=_int_field(amt_paise, 0.90, amt_ev),
    )


def _build_content_parts(
    file_bytes_or_text: bytes | str,
    mime: str,
) -> list[types.Part] | str:
    if isinstance(file_bytes_or_text, str):
        return file_bytes_or_text
    if mime.startswith("text/"):
        return file_bytes_or_text.decode("utf-8", errors="replace")
    return [types.Part.from_bytes(data=file_bytes_or_text, mime_type=mime)]


def _invoke_gemini(
    file_bytes_or_text: bytes | str,
    mime: str,
    instruction: str,
    payload_cls: type[PayloadT],
    api_key: str,
    model_name: str,
) -> PayloadT:
    """Call Gemini structured output synchronously with a 10s HTTP timeout."""
    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(timeout=int(LIVE_TIMEOUT_SECONDS * 1000)),
    )
    contents = _build_content_parts(file_bytes_or_text, mime)
    response = client.models.generate_content(
        model=model_name,
        contents=contents,
        config=types.GenerateContentConfig(
            system_instruction=instruction,
            response_mime_type="application/json",
            response_schema=payload_cls,
            temperature=0.0,
        ),
    )
    raw_text = getattr(response, "text", None)
    if not raw_text:
        raise ValueError("Empty response from Gemini")
    return payload_cls.model_validate_json(raw_text)


def _run_live_extraction(
    file_bytes_or_text: bytes | str,
    mime: str,
    instruction: str,
    payload_cls: type[PayloadT],
) -> tuple[PayloadT, str | None]:
    api_key = settings.gemini_api_key.strip()
    model_name = settings.gemini_model.strip()
    if not api_key or not model_name:
        return payload_cls(), AI_UNAVAILABLE_FLAG

    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
            future = executor.submit(
                _invoke_gemini,
                file_bytes_or_text,
                mime,
                instruction,
                payload_cls,
                api_key,
                model_name,
            )
            payload = future.result(timeout=LIVE_TIMEOUT_SECONDS)
            return payload, None
    except Exception:
        return payload_cls(), AI_UNAVAILABLE_FLAG


def extract_notice(
    file_bytes_or_text: bytes | str,
    mime: str = "text/plain",
) -> ExtractedNotice:
    """Extract proposed notice fields via deterministic mock/text parsing or live Gemini."""
    mode = settings.lienguard_ai_mode
    if mode == "mock":
        text = _extract_plain_text(file_bytes_or_text, mime)
        variant = _match_known_fixture_variant(text)
        if variant is not None:
            payload = NoticeExtractionPayload.model_validate(_load_mock_fixture("notice", variant))
        elif text.strip():
            payload = _parse_custom_notice(text)
        else:
            payload = NoticeExtractionPayload.model_validate(_load_mock_fixture("notice", "s1"))
        return ExtractedNotice(**payload.model_dump(), ai_mode="mock")

    payload, flag = _run_live_extraction(
        file_bytes_or_text,
        mime,
        NOTICE_EXTRACTION_INSTRUCTION,
        NoticeExtractionPayload,
    )
    return ExtractedNotice(**payload.model_dump(), ai_mode="live", status_flag=flag)


def extract_invoice(
    file_bytes_or_text: bytes | str,
    mime: str = "text/plain",
) -> ExtractedInvoice:
    """Extract proposed invoice/bill fields via deterministic mock/text parsing or live Gemini."""
    mode = settings.lienguard_ai_mode
    if mode == "mock":
        text = _extract_plain_text(file_bytes_or_text, mime)
        variant = _match_known_fixture_variant(text)
        if variant is not None:
            payload = InvoiceExtractionPayload.model_validate(_load_mock_fixture("invoice", variant))
        elif text.strip():
            payload = _parse_custom_invoice(text)
        else:
            payload = InvoiceExtractionPayload.model_validate(_load_mock_fixture("invoice", "s1"))
        return ExtractedInvoice(**payload.model_dump(), ai_mode="mock")

    payload, flag = _run_live_extraction(
        file_bytes_or_text,
        mime,
        INVOICE_EXTRACTION_INSTRUCTION,
        InvoiceExtractionPayload,
    )
    return ExtractedInvoice(**payload.model_dump(), ai_mode="live", status_flag=flag)
