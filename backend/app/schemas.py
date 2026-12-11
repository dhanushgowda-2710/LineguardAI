"""Pydantic v2 request and response schemas and INR formatting helpers."""

import datetime as dt
from enum import Enum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, StrictInt


def format_inr(paise: int) -> str:
    """Format integer paise as an INR string with Indian digit grouping."""
    if not isinstance(paise, int) or isinstance(paise, bool):
        raise TypeError("paise must be an integer")

    sign = "-" if paise < 0 else ""
    abs_paise = abs(paise)
    rupees, rem = divmod(abs_paise, 100)
    digits = str(rupees)

    if len(digits) > 3:
        last_three = digits[-3:]
        prefix = digits[:-3]
        groups: list[str] = []
        while prefix:
            groups.append(prefix[-2:])
            prefix = prefix[:-2]
        grouped = f"{','.join(reversed(groups))},{last_three}"
    else:
        grouped = digits

    if rem:
        return f"{sign}₹{grouped}.{rem:02d}"
    return f"{sign}₹{grouped}"


class NoticeType(str, Enum):
    LIEN = "LIEN"
    DEBIT_FREEZE = "DEBIT_FREEZE"
    UNKNOWN = "UNKNOWN"


class SourceTrust(str, Enum):
    BANK_FEED_SIMULATED = "BANK_FEED_SIMULATED"
    BANK_SIGNED_PDF_VALID = "BANK_SIGNED_PDF_VALID"
    USER_UPLOAD = "USER_UPLOAD"


class DocKind(str, Enum):
    INVOICE = "INVOICE"
    POS = "POS"
    DELIVERY = "DELIVERY"
    OTHER = "OTHER"


class LedgerStatus(str, Enum):
    VERIFIED = "VERIFIED"
    CLAIMED = "CLAIMED"
    CONFLICTING = "CONFLICTING"


class HoldFlag(str, Enum):
    HOLD_EXCEEDS_DISPUTED = "HOLD_EXCEEDS_DISPUTED"
    HOLD_MATCHES_DISPUTED = "HOLD_MATCHES_DISPUTED"
    HOLD_LESS_THAN_DISPUTED = "HOLD_LESS_THAN_DISPUTED"
    HOLD_UNKNOWN = "HOLD_UNKNOWN"


class AuditEventType(str, Enum):
    CASE_CREATED = "CASE_CREATED"
    FILE_ADDED = "FILE_ADDED"
    EXTRACTION_RUN = "EXTRACTION_RUN"
    FIELD_EDITED = "FIELD_EDITED"
    CHECKS_RUN = "CHECKS_RUN"
    REPORT_GENERATED = "REPORT_GENERATED"
    CASE_SUBMITTED = "CASE_SUBMITTED"
    DOC_REQUESTED = "DOC_REQUESTED"
    BANK_REMARK_ADDED = "BANK_REMARK_ADDED"
    BANK_REVIEW_COMPLETED = "BANK_REVIEW_COMPLETED"
    FORWARDED_TO_OFFICER = "FORWARDED_TO_OFFICER"
    OFFICER_REMARK_ADDED = "OFFICER_REMARK_ADDED"


class UserRole(str, Enum):
    MERCHANT = "MERCHANT"
    BANK_REVIEWER = "BANK_REVIEWER"
    INVESTIGATING_OFFICER = "INVESTIGATING_OFFICER"


class CaseWorkflowStatus(str, Enum):
    DRAFT = "DRAFT"
    SUBMITTED = "SUBMITTED"
    BANK_REVIEW = "BANK_REVIEW"
    DOC_REQUESTED = "DOC_REQUESTED"
    FORWARDED_TO_OFFICER = "FORWARDED_TO_OFFICER"
    OFFICER_INFO_REQUESTED = "OFFICER_INFO_REQUESTED"
    OFFICER_REVIEW_RECORDED = "OFFICER_REVIEW_RECORDED"
    BANK_REVIEW_COMPLETED = "BANK_REVIEW_COMPLETED"


class WorkflowVisibility(str, Enum):
    MERCHANT_VISIBLE = "MERCHANT_VISIBLE"
    BANK_INTERNAL = "BANK_INTERNAL"
    OFFICER_VISIBLE = "OFFICER_VISIBLE"


class ComplaintRef(BaseModel):
    model_config = ConfigDict(extra="forbid")

    complaint_ref: str
    disputed_amount: StrictInt = Field(ge=0)
    utr: str


class Notice(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: NoticeType = NoticeType.UNKNOWN
    authority: str = ""
    reference_no: str = ""
    disputed_amount: StrictInt = Field(ge=0)
    held_amount: StrictInt | None = Field(default=None, ge=0)
    placed_on: dt.date | None = None
    bank: str = ""
    complaints: list[ComplaintRef] = Field(default_factory=list)


class StatementRow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    date: dt.date
    time: str | None = None
    description: str
    ref: str
    debit: StrictInt = Field(default=0, ge=0)
    credit: StrictInt = Field(default=0, ge=0)
    balance: StrictInt
    counterparty: str = ""


class Statement(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_trust: SourceTrust
    account_label: str = ""
    filename: str | None = None
    file_sha256: str | None = None
    rows: list[StatementRow] = Field(default_factory=list)


class SupportingDoc(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    kind: DocKind
    filename: str | None = None
    invoice_no: str | None = None
    date: dt.date | None = None
    amount: StrictInt | None = Field(default=None, ge=0)
    customer_name: str | None = None
    utr: str | None = None
    file_sha256: str
    source_trust: SourceTrust = SourceTrust.USER_UPLOAD


class UpstreamTransfer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    from_account: str
    to_account: str
    amount: StrictInt | None = Field(default=None, ge=0)
    date: dt.date | None = None
    utr: str | None = None
    is_gap: bool = False
    note: str = ""
    simulated: bool = True


class Case(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    title: str
    created_at: dt.datetime
    simulated: bool = False
    scenario_id: str | None = None
    disputed_utr: str | None = None
    account_last4: str | None = None
    has_analysis: bool = False
    status: CaseWorkflowStatus = CaseWorkflowStatus.DRAFT
    owner_user_id: str | None = None
    assigned_bank: str | None = None
    forwarded_department: str | None = None
    submitted_at: dt.datetime | None = None
    forwarded_at: dt.datetime | None = None
    notice: Notice | None = None
    statement: Statement | None = None
    supporting_docs: list[SupportingDoc] = Field(default_factory=list)
    upstream_records: list[UpstreamTransfer] = Field(default_factory=list)


class LedgerItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    subject: str
    status: LedgerStatus
    verified_what: str
    basis: str
    sources: list[str] = Field(default_factory=list)


class MissingRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    record_type: str
    description: str
    note: str = "Informational only; absence of a record does not imply wrongdoing."


class HoldCheckResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    flag: HoldFlag
    held_amount: StrictInt | None = Field(default=None, ge=0)
    disputed_total: StrictInt = Field(ge=0)
    difference: StrictInt | None = None
    summary: str
    questions_for_reviewer: list[str] = Field(default_factory=list)


class CoverageResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    disputed_total: StrictInt = Field(ge=0)
    lowest_balance: StrictInt | None = None
    current_balance: StrictInt | None = None
    covers_disputed: bool | None = None
    summary: str
    fungibility_note: str = "This does not identify which rupees were involved."


class Observation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    value: StrictInt | float | str | None = None
    plain_meaning: str
    formatted_value: str = ""


class DeadlineNote(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = ""
    date: dt.date | None = None
    text: str
    verified: bool = False
    source: str
    days: StrictInt | None = None


class AnalysisResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    case_id: str
    engine_version: str = "2.0.0"
    analyzed_at: dt.datetime
    simulated: bool = False
    incomplete: bool = False
    incomplete_reason: str | None = None
    ledger: list[LedgerItem] = Field(default_factory=list)
    missing_records: list[MissingRecord] = Field(default_factory=list)
    hold_check: HoldCheckResult
    coverage: CoverageResult
    observations: list[Observation] = Field(default_factory=list)
    deadline_notes: list[DeadlineNote] = Field(default_factory=list)
    analysis_sha256: str = ""


class AuditEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    seq: StrictInt = Field(ge=0)
    case_id: str
    timestamp: dt.datetime
    event_type: AuditEventType
    actor: str = "system"
    payload: dict[str, Any] = Field(default_factory=dict)
    prev_hash: str
    hash: str


class ScenarioSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    title: str
    story: str
    simulated: bool = True


class AuditVerifyResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    valid: bool
    checked_events: StrictInt = Field(ge=0)
    first_broken_seq: StrictInt | None = None
    first_broken_event_type: str | None = None
    reason: str | None = None


class CaseCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str
    disputed_utr: str | None = None
    account_number: str | None = None
    assigned_bank: str | None = None


class NoticeUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    notice: Notice
    proposed_notice: dict[str, Any] | None = None
    extraction_mode: str | None = None
    extraction_model: str | None = None
    disputed_utr: str | None = None


class GraphNode(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    label: str
    role: str
    simulated: bool = False


class GraphEdge(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    source: str
    target: str
    label: str
    amount: StrictInt | None = None
    utr: str | None = None
    date: dt.date | None = None
    dashed: bool = False
    is_gap: bool = False
    simulated: bool = False


class FundFlowGraph(BaseModel):
    model_config = ConfigDict(extra="forbid")

    case_id: str
    simulated: bool = False
    nodes: list[GraphNode] = Field(default_factory=list)
    edges: list[GraphEdge] = Field(default_factory=list)


class UserAccount(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    email: str
    display_name: str
    role: UserRole
    bank_name: str | None = None
    department: str | None = None


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str
    password: str


class LoginResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: str
    user: UserAccount


class DemoAccountHint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str
    password: str
    display_name: str
    role: UserRole
    scope_label: str


class WorkflowActionItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    case_id: str
    actor_user_id: str
    actor_name: str
    actor_role: UserRole
    action_type: str
    visibility: WorkflowVisibility
    message: str
    new_status: CaseWorkflowStatus | None = None
    created_at: dt.datetime


class CaseSummaryItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    title: str
    created_at: dt.datetime
    simulated: bool = False
    scenario_id: str | None = None
    status: CaseWorkflowStatus = CaseWorkflowStatus.DRAFT
    assigned_bank: str | None = None
    forwarded_department: str | None = None
    disputed_utr: str | None = None
    disputed_amount: StrictInt | None = None
    held_amount: StrictInt | None = None
    notice_type: NoticeType | None = None
    has_analysis: bool = False
    doc_count: StrictInt = 0
    pending_request_message: str | None = None


class BankReviewActionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: str
    message: str
    department: str | None = None


class OfficerActionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: str
    message: str
