"""FastAPI application entry point for LienGuard v2."""

from __future__ import annotations

import csv
import datetime as dt
import hashlib
import io
import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from decimal import Decimal, InvalidOperation
from pathlib import Path
from uuid import uuid4

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response

from app.ai.extract import (
    ExtractedInvoice,
    ExtractedNotice,
    extract_invoice,
    extract_notice,
)
from app.audit import verify_audit_chain
from app.auth import (
    assert_can_view_case,
    assert_merchant_owner,
    authenticate_user,
    can_view_case,
    get_optional_user,
    issue_token,
    list_demo_account_hints,
    require_user,
)
from app.config import settings
from app.db import (
    add_case_doc,
    add_workflow_action,
    append_audit_event,
    build_case_summary,
    delete_case,
    get_analysis,
    get_audit_events,
    get_case,
    get_data_dir,
    get_doc_uploader_roles,
    get_workflow_actions,
    init_db,
    list_all_cases,
    save_analysis,
    save_case,
    save_case_statement,
    update_case_notice,
    update_case_workflow,
)
from app.engine.coverage import coverage
from app.engine.deadlines import deadlines, load_rules
from app.engine.graph import build_fund_flow_graph
from app.engine.hold_check import hold_check
from app.engine.observations import observations
from app.engine.reconcile import reconcile
from app.privacy import extract_last4, mask_account_numbers_in_text
from app.reports.letters import build_letter_pdf, normalize_letter_kind
from app.reports.report_pdf import build_report_pdf
from app.sample_data.loader import list_scenarios, load_scenario_as_case
from app.sample_data.seed import seed_demo_cases
from app.schemas import (
    AnalysisResult,
    AuditEvent,
    AuditEventType,
    AuditVerifyResult,
    BankReviewActionRequest,
    Case,
    CaseCreateRequest,
    CaseSummaryItem,
    CaseWorkflowStatus,
    DemoAccountHint,
    DocKind,
    FundFlowGraph,
    LoginRequest,
    LoginResponse,
    NoticeUpdateRequest,
    OfficerActionRequest,
    ScenarioSummary,
    SourceTrust,
    Statement,
    StatementRow,
    SupportingDoc,
    UserAccount,
    UserRole,
    WorkflowActionItem,
    WorkflowVisibility,
)

ENGINE_VERSION = "2.0.0"
MAX_UPLOAD_BYTES = 5 * 1024 * 1024
ALLOWED_DOC_EXTENSIONS = {".csv", ".png", ".jpg", ".jpeg", ".pdf"}
DEFAULT_OFFICER_DEPARTMENT = "Cyber Crime Investigation Cell"


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Initialize local SQLite storage and seed preloaded demo cases on startup."""
    init_db()
    seed_demo_cases()
    yield


app = FastAPI(title="LienGuard v2", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


async def _read_extract_input(request: Request) -> tuple[bytes | str, str]:
    """Extract uploaded file bytes or pasted text from JSON, form, or plain-text requests."""
    content_type = request.headers.get("content-type", "").lower()

    if "application/json" in content_type:
        try:
            body = await request.json()
        except Exception as exc:
            raise HTTPException(status_code=422, detail="Invalid JSON payload") from exc
        if (
            not isinstance(body, dict)
            or not isinstance(body.get("text"), str)
            or not body["text"].strip()
        ):
            raise HTTPException(status_code=422, detail="Provide non-empty 'text' in JSON body")
        return body["text"], "text/plain"

    if "text/plain" in content_type:
        text_body = (await request.body()).decode("utf-8", errors="replace").strip()
        if not text_body:
            raise HTTPException(status_code=422, detail="Request body text is empty")
        return text_body, "text/plain"

    form = await request.form()
    upload = form.get("file")
    if upload is not None and hasattr(upload, "read"):
        data = await upload.read()
        if not data:
            raise HTTPException(status_code=422, detail="Uploaded file is empty")
        mime = getattr(upload, "content_type", None) or "application/octet-stream"
        return data, mime

    text_val = form.get("text")
    if isinstance(text_val, str) and text_val.strip():
        return text_val, "text/plain"

    raise HTTPException(status_code=422, detail="Provide either 'file' or non-empty 'text'")


def _save_uploaded_bytes(case_id: str, raw_bytes: bytes, ext: str) -> str:
    """Validate size/extension and store uploaded file under backend/data/<case_id>/<sha256><ext>."""
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded file exceeds 5 MB limit")

    sha256 = hashlib.sha256(raw_bytes).hexdigest()
    case_dir = get_data_dir() / case_id
    case_dir.mkdir(parents=True, exist_ok=True)
    target = case_dir / f"{sha256}{ext}"
    target.write_bytes(raw_bytes)
    return sha256


def _parse_money_cell(raw_value: str | None, amount_unit: str) -> int:
    """Parse a CSV money cell into integer paise without floating-point arithmetic."""
    text = (raw_value or "").strip().replace(",", "").replace("₹", "")
    if not text:
        return 0
    try:
        dec = Decimal(text)
    except InvalidOperation as exc:
        raise HTTPException(status_code=400, detail=f"Invalid money value '{raw_value}' in CSV") from exc

    if amount_unit == "rupees" or "." in text:
        return int((dec * 100).to_integral_value())
    return int(dec)


def _parse_statement_csv(raw_bytes: bytes, amount_unit: str) -> list[StatementRow]:
    """Parse uploaded CSV bytes into StatementRow objects."""
    try:
        decoded = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="Statement CSV must be UTF-8 encoded") from exc

    reader = csv.DictReader(io.StringIO(decoded))
    if not reader.fieldnames:
        raise HTTPException(status_code=400, detail="Statement CSV is missing a header row")

    normalized_headers = {name.strip().lower(): name for name in reader.fieldnames if name}
    required = {"date", "description", "ref", "debit", "credit", "balance"}
    missing = required - set(normalized_headers.keys())
    if missing:
        raise HTTPException(
            status_code=400,
            detail=f"Statement CSV missing required columns: {', '.join(sorted(missing))}",
        )

    rows: list[StatementRow] = []
    for raw in reader:
        norm = {k.strip().lower(): (v or "").strip() for k, v in raw.items() if k}
        try:
            row_date = dt.date.fromisoformat(norm["date"])
        except ValueError as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid ISO date '{norm['date']}' in statement CSV",
            ) from exc

        rows.append(
            StatementRow(
                date=row_date,
                time=norm.get("time") or None,
                description=norm["description"],
                ref=norm["ref"],
                debit=_parse_money_cell(norm["debit"], amount_unit),
                credit=_parse_money_cell(norm["credit"], amount_unit),
                balance=_parse_money_cell(norm["balance"], amount_unit),
                counterparty=norm.get("counterparty", ""),
            )
        )

    if not rows:
        raise HTTPException(status_code=400, detail="Statement CSV contains no rows")
    return rows


def _filter_case_for_role(case: Case, user: UserAccount | None) -> Case:
    """Restrict merchant views to merchant-uploaded documents only."""
    if user is None or user.role != UserRole.MERCHANT:
        return case

    roles_map = get_doc_uploader_roles(case.id)
    merchant_docs = [
        d for d in case.supporting_docs if roles_map.get(d.id, "MERCHANT") == "MERCHANT"
    ]
    merchant_statement = (
        case.statement
        if case.statement is not None and case.statement.source_trust == SourceTrust.USER_UPLOAD
        else None
    )
    return case.model_copy(
        update={
            "supporting_docs": merchant_docs,
            "statement": merchant_statement,
            "upstream_records": [],
        }
    )


def _run_and_store_analysis(case: Case, actor: str = "system") -> AnalysisResult:
    """Execute deterministic engine checks and persist AnalysisResult."""
    disputed_utrs: list[str] = []
    if case.notice and case.notice.complaints:
        disputed_utrs = [c.utr for c in case.notice.complaints]
    elif case.disputed_utr:
        disputed_utrs = [case.disputed_utr]

    disputed_credit = None
    if case.statement is not None and disputed_utrs:
        for utr in disputed_utrs:
            matches = [r for r in case.statement.rows if r.ref == utr and r.credit > 0]
            if len(matches) == 1:
                disputed_credit = matches[0]
                break

    ledger, missing = reconcile(case)
    hold_res = hold_check(case.notice, case.notice.complaints if case.notice else None)
    cov_res = coverage(case.statement, disputed_credit, hold_res.disputed_total)
    obs_res = observations(case.statement, disputed_credit)
    dl_res = deadlines(
        case.notice.placed_on if case.notice else None,
        hold_res.disputed_total,
        load_rules(),
    )

    incomplete = case.statement is None
    incomplete_reason = (
        "Analysis incomplete: no bank statement has been supplied." if incomplete else None
    )

    result = AnalysisResult(
        case_id=case.id,
        engine_version=ENGINE_VERSION,
        analyzed_at=dt.datetime.now(dt.timezone.utc),
        simulated=case.simulated,
        incomplete=incomplete,
        incomplete_reason=incomplete_reason,
        ledger=ledger,
        missing_records=missing,
        hold_check=hold_res,
        coverage=cov_res,
        observations=obs_res,
        deadline_notes=dl_res,
        analysis_sha256="",
    )
    canonical = json.dumps(
        result.model_dump(mode="json", exclude={"analysis_sha256"}),
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    )
    result = result.model_copy(
        update={"analysis_sha256": hashlib.sha256(canonical.encode("utf-8")).hexdigest()}
    )

    save_analysis(result)
    append_audit_event(
        case_id=case.id,
        event_type=AuditEventType.CHECKS_RUN,
        payload={
            "engine_version": ENGINE_VERSION,
            "analysis_sha256": result.analysis_sha256,
            "incomplete": incomplete,
        },
        actor=actor,
    )
    return result


@app.get("/")
def root() -> dict[str, str]:
    """Return basic API info and links to /health and /docs."""
    return {
        "service": "LienGuard v2 API",
        "status": "ok",
        "health": "/health",
        "docs": "/docs",
    }


@app.get("/health")
def health() -> dict[str, str]:
    """Return service health and active AI mode."""
    return {"status": "ok", "ai_mode": settings.lienguard_ai_mode}


@app.post("/auth/login", response_model=LoginResponse)
def auth_login(payload: LoginRequest) -> LoginResponse:
    """Authenticate a demo role account and return a signed bearer token."""
    user = authenticate_user(payload.email, payload.password)
    if user is None:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    return LoginResponse(token=issue_token(user), user=user)


@app.get("/auth/me", response_model=UserAccount)
def auth_me(user: UserAccount = Depends(require_user)) -> UserAccount:
    """Return the currently authenticated user profile."""
    return user


@app.get("/auth/demo-accounts", response_model=list[DemoAccountHint])
def auth_demo_accounts() -> list[DemoAccountHint]:
    """Return demo credentials for the three supported roles."""
    return list_demo_account_hints()


@app.post("/extract/notice", response_model=ExtractedNotice)
async def post_extract_notice(request: Request) -> ExtractedNotice:
    """Return proposed notice fields only; writes nothing to the database."""
    payload, mime = await _read_extract_input(request)
    return extract_notice(payload, mime)


@app.post("/extract/invoice", response_model=ExtractedInvoice)
async def post_extract_invoice(request: Request) -> ExtractedInvoice:
    """Return proposed invoice/bill fields only; writes nothing to the database."""
    payload, mime = await _read_extract_input(request)
    return extract_invoice(payload, mime)


@app.get("/cases", response_model=list[CaseSummaryItem])
def list_role_cases(user: UserAccount = Depends(require_user)) -> list[CaseSummaryItem]:
    """List cases authorized for the authenticated user's role."""
    include_internal = user.role != UserRole.MERCHANT
    visible: list[CaseSummaryItem] = []
    for case in list_all_cases():
        if can_view_case(user, case):
            visible.append(build_case_summary(case, include_bank_internal=include_internal))
    return visible


@app.post("/cases", response_model=Case, status_code=201)
def create_case(
    payload: CaseCreateRequest,
    user: UserAccount | None = Depends(get_optional_user),
) -> Case:
    """Create a new Case (Merchant only when authenticated) and log CASE_CREATED."""
    if user is not None and user.role != UserRole.MERCHANT:
        raise HTTPException(status_code=403, detail="Only merchants can create new cases.")

    case_id = f"case-{uuid4().hex[:10]}"
    last4 = extract_last4(payload.account_number)
    new_case = Case(
        id=case_id,
        title=payload.title,
        created_at=dt.datetime.now(dt.timezone.utc),
        simulated=False,
        disputed_utr=payload.disputed_utr,
        account_last4=last4,
        status=CaseWorkflowStatus.DRAFT,
        owner_user_id=user.id if user else None,
        assigned_bank=payload.assigned_bank or (user.bank_name if user else None),
    )
    saved = save_case(new_case, raw_account_number=payload.account_number)
    append_audit_event(
        case_id=saved.id,
        event_type=AuditEventType.CASE_CREATED,
        payload={"title": saved.title, "account_last4": saved.account_last4, "simulated": False},
        actor=user.id if user else "system",
    )
    return _filter_case_for_role(saved, user)


@app.get("/cases/{case_id}", response_model=Case)
def read_case(
    case_id: str,
    user: UserAccount | None = Depends(get_optional_user),
) -> Case:
    """Retrieve a Case by ID with role-based access and merchant document filtering."""
    case = get_case(case_id)
    if case is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    assert_can_view_case(user, case)
    return _filter_case_for_role(case, user)


@app.put("/cases/{case_id}/notice", response_model=Case)
def put_case_notice(
    case_id: str,
    payload: NoticeUpdateRequest,
    user: UserAccount | None = Depends(get_optional_user),
) -> Case:
    """Confirm or edit a Case's notice details, preserving any AI extraction proposal."""
    existing = get_case(case_id)
    if existing is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    assert_merchant_owner(user, existing)

    prev_notice, updated = update_case_notice(
        case_id=case_id,
        notice=payload.notice,
        proposed_notice=payload.proposed_notice,
        disputed_utr=payload.disputed_utr,
    )
    assert updated is not None

    if payload.proposed_notice is not None or payload.extraction_mode is not None:
        append_audit_event(
            case_id=case_id,
            event_type=AuditEventType.EXTRACTION_RUN,
            payload={
                "target": "notice",
                "mode": payload.extraction_mode or settings.lienguard_ai_mode,
                "model": payload.extraction_model or settings.gemini_model,
            },
            actor=user.id if user else "system",
        )

    append_audit_event(
        case_id=case_id,
        event_type=AuditEventType.FIELD_EDITED,
        payload={
            "target": "notice",
            "old": prev_notice.model_dump(mode="json") if prev_notice else None,
            "new": updated.notice.model_dump(mode="json") if updated.notice else None,
        },
        actor=user.id if user else "user",
    )
    return _filter_case_for_role(updated, user)


@app.post("/cases/{case_id}/statement", response_model=Case)
async def upload_case_statement(
    case_id: str,
    file: UploadFile = File(...),
    account_label: str = Form(default=""),
    amount_unit: str = Form(default="paise"),
    user: UserAccount | None = Depends(get_optional_user),
) -> Case:
    """Upload a CSV bank statement (USER_UPLOAD), store under sha256 filename, and log FILE_ADDED."""
    existing = get_case(case_id)
    if existing is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    assert_merchant_owner(user, existing)

    filename = file.filename or "statement.csv"
    ext = Path(filename).suffix.lower()
    if ext != ".csv":
        raise HTTPException(status_code=400, detail="Statement upload must be a .csv file")

    raw_bytes = await file.read()
    sha256 = _save_uploaded_bytes(case_id, raw_bytes, ".csv")
    rows = _parse_statement_csv(raw_bytes, amount_unit)

    statement = Statement(
        source_trust=SourceTrust.USER_UPLOAD,
        account_label=account_label,
        filename=filename,
        file_sha256=sha256,
        rows=rows,
    )
    updated = save_case_statement(case_id, statement)
    assert updated is not None

    append_audit_event(
        case_id=case_id,
        event_type=AuditEventType.FILE_ADDED,
        payload={"kind": "statement", "filename": filename, "sha256": sha256, "rows": len(rows)},
        actor=user.id if user else "user",
    )
    return _filter_case_for_role(updated, user)


@app.post("/cases/{case_id}/bank-statement", response_model=Case)
async def upload_bank_verified_statement(
    case_id: str,
    file: UploadFile = File(...),
    account_label: str = Form(default=""),
    amount_unit: str = Form(default="paise"),
    user: UserAccount = Depends(require_user),
) -> Case:
    """Bank Reviewer uploads bank-side verified statement CSV (BANK_SIGNED_PDF_VALID)."""
    if user.role != UserRole.BANK_REVIEWER:
        raise HTTPException(
            status_code=403,
            detail="Only authorized Bank Reviewers can upload bank-verified statements.",
        )
    existing = get_case(case_id)
    if existing is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    assert_can_view_case(user, existing)

    filename = file.filename or "bank_statement.csv"
    if Path(filename).suffix.lower() != ".csv":
        raise HTTPException(status_code=400, detail="Bank statement upload must be a .csv file")

    raw_bytes = await file.read()
    sha256 = _save_uploaded_bytes(case_id, raw_bytes, ".csv")
    rows = _parse_statement_csv(raw_bytes, amount_unit)

    statement = Statement(
        source_trust=SourceTrust.BANK_SIGNED_PDF_VALID,
        account_label=account_label or (existing.assigned_bank or user.bank_name or ""),
        filename=filename,
        file_sha256=sha256,
        rows=rows,
    )
    updated = save_case_statement(case_id, statement)
    assert updated is not None

    append_audit_event(
        case_id=case_id,
        event_type=AuditEventType.FILE_ADDED,
        payload={
            "kind": "bank_statement",
            "source_trust": SourceTrust.BANK_SIGNED_PDF_VALID.value,
            "filename": filename,
            "sha256": sha256,
            "rows": len(rows),
        },
        actor=user.id,
    )
    _run_and_store_analysis(updated, actor=user.id)
    refreshed = get_case(case_id)
    assert refreshed is not None
    return refreshed


@app.post("/cases/{case_id}/docs", response_model=Case)
async def upload_case_doc(
    case_id: str,
    file: UploadFile = File(...),
    kind: DocKind = Form(default=DocKind.INVOICE),
    invoice_no: str | None = Form(default=None),
    date: str | None = Form(default=None),
    amount_paise: int | None = Form(default=None),
    customer_name: str | None = Form(default=None),
    utr: str | None = Form(default=None),
    proposed_json: str | None = Form(default=None),
    extraction_mode: str | None = Form(default=None),
    extraction_model: str | None = Form(default=None),
    user: UserAccount | None = Depends(get_optional_user),
) -> Case:
    """Upload a supporting document (csv, png, jpg, pdf; <= 5 MB) with confirmed + proposed fields."""
    existing = get_case(case_id)
    if existing is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    assert_merchant_owner(user, existing)

    filename = file.filename or "document"
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_DOC_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail="Unsupported file type. Allowed extensions: csv, png, jpg, pdf",
        )

    parsed_date: dt.date | None = None
    if date:
        try:
            parsed_date = dt.date.fromisoformat(date)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Document date must be ISO YYYY-MM-DD") from exc

    parsed_proposal: dict | None = None
    if proposed_json:
        try:
            parsed_proposal = json.loads(proposed_json)
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail="proposed_json must be valid JSON") from exc

    raw_bytes = await file.read()
    sha256 = _save_uploaded_bytes(case_id, raw_bytes, ext)

    doc = SupportingDoc(
        id=f"doc-{uuid4().hex[:10]}",
        kind=kind,
        filename=filename,
        invoice_no=invoice_no or None,
        date=parsed_date,
        amount=amount_paise,
        customer_name=customer_name or None,
        utr=utr or None,
        file_sha256=sha256,
        source_trust=SourceTrust.USER_UPLOAD,
    )
    updated = add_case_doc(
        case_id,
        doc,
        proposed_doc=parsed_proposal,
        uploader_role="MERCHANT",
    )
    assert updated is not None

    append_audit_event(
        case_id=case_id,
        event_type=AuditEventType.FILE_ADDED,
        payload={"kind": kind.value, "doc_id": doc.id, "filename": filename, "sha256": sha256},
        actor=user.id if user else "user",
    )
    if parsed_proposal is not None or extraction_mode is not None:
        append_audit_event(
            case_id=case_id,
            event_type=AuditEventType.EXTRACTION_RUN,
            payload={
                "target": doc.id,
                "mode": extraction_mode or settings.lienguard_ai_mode,
                "model": extraction_model or settings.gemini_model,
            },
            actor=user.id if user else "system",
        )
        append_audit_event(
            case_id=case_id,
            event_type=AuditEventType.FIELD_EDITED,
            payload={
                "target": doc.id,
                "old": parsed_proposal,
                "new": doc.model_dump(mode="json"),
            },
            actor=user.id if user else "user",
        )
    return _filter_case_for_role(updated, user)


@app.post("/cases/{case_id}/submit", response_model=Case)
def submit_case_for_review(
    case_id: str,
    user: UserAccount = Depends(require_user),
) -> Case:
    """Merchant submits a case folder to the assigned bank for review."""
    case = get_case(case_id)
    if case is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    assert_merchant_owner(user, case)
    if case.notice is None:
        raise HTTPException(status_code=400, detail="Confirm notice details before submitting.")

    bank_name = mask_account_numbers_in_text(
        case.assigned_bank or (case.notice.bank if case.notice else None) or user.bank_name or "State Bank of India (SBI)"
    )
    now = dt.datetime.now(dt.timezone.utc)
    updated = update_case_workflow(
        case_id=case_id,
        status=CaseWorkflowStatus.SUBMITTED,
        assigned_bank=bank_name,
        submitted_at=now,
    )
    assert updated is not None

    _run_and_store_analysis(updated, actor=user.id)
    add_workflow_action(
        WorkflowActionItem(
            id=f"wf-{uuid4().hex[:10]}",
            case_id=case_id,
            actor_user_id=user.id,
            actor_name=user.display_name,
            actor_role=user.role,
            action_type="submit_case",
            visibility=WorkflowVisibility.MERCHANT_VISIBLE,
            message=f"Submitted case folder to {bank_name} for evidence review.",
            new_status=CaseWorkflowStatus.SUBMITTED,
            created_at=now,
        )
    )
    append_audit_event(
        case_id=case_id,
        event_type=AuditEventType.CASE_SUBMITTED,
        payload={"assigned_bank": bank_name},
        actor=user.id,
    )
    refreshed = get_case(case_id)
    assert refreshed is not None
    return _filter_case_for_role(refreshed, user)


@app.get("/cases/{case_id}/workflow", response_model=list[WorkflowActionItem])
def read_case_workflow(
    case_id: str,
    user: UserAccount = Depends(require_user),
) -> list[WorkflowActionItem]:
    """Return workflow actions/requests/updates, hiding BANK_INTERNAL remarks from merchants."""
    case = get_case(case_id)
    if case is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    assert_can_view_case(user, case)
    include_internal = user.role != UserRole.MERCHANT
    return get_workflow_actions(case_id, include_bank_internal=include_internal)


@app.post("/cases/{case_id}/bank-review", response_model=Case)
def bank_review_action(
    case_id: str,
    payload: BankReviewActionRequest,
    user: UserAccount = Depends(require_user),
) -> Case:
    """Bank Reviewer records remarks, requests docs, completes review, or forwards to officer."""
    if user.role != UserRole.BANK_REVIEWER:
        raise HTTPException(status_code=403, detail="Only Bank Reviewers can perform bank review actions.")

    case = get_case(case_id)
    if case is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    assert_can_view_case(user, case)

    msg = payload.message.strip()
    if not msg:
        raise HTTPException(status_code=400, detail="A review note or request message is required.")

    now = dt.datetime.now(dt.timezone.utc)
    action = payload.action.strip().lower()

    if action == "start_review":
        new_status = CaseWorkflowStatus.BANK_REVIEW
        visibility = WorkflowVisibility.MERCHANT_VISIBLE
        audit_type = AuditEventType.BANK_REMARK_ADDED
        forwarded_dept = None
        forwarded_at = None
    elif action == "request_docs":
        new_status = CaseWorkflowStatus.DOC_REQUESTED
        visibility = WorkflowVisibility.MERCHANT_VISIBLE
        audit_type = AuditEventType.DOC_REQUESTED
        forwarded_dept = None
        forwarded_at = None
    elif action == "internal_remark":
        new_status = case.status
        visibility = WorkflowVisibility.BANK_INTERNAL
        audit_type = AuditEventType.BANK_REMARK_ADDED
        forwarded_dept = None
        forwarded_at = None
    elif action == "complete_review":
        new_status = CaseWorkflowStatus.BANK_REVIEW_COMPLETED
        visibility = WorkflowVisibility.MERCHANT_VISIBLE
        audit_type = AuditEventType.BANK_REVIEW_COMPLETED
        forwarded_dept = None
        forwarded_at = None
    elif action == "forward_to_officer":
        new_status = CaseWorkflowStatus.FORWARDED_TO_OFFICER
        visibility = WorkflowVisibility.OFFICER_VISIBLE
        audit_type = AuditEventType.FORWARDED_TO_OFFICER
        forwarded_dept = payload.department or DEFAULT_OFFICER_DEPARTMENT
        forwarded_at = now
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported bank review action '{payload.action}'")

    updated = update_case_workflow(
        case_id=case_id,
        status=new_status,
        forwarded_department=forwarded_dept,
        forwarded_at=forwarded_at,
    )
    assert updated is not None

    if action in ("complete_review", "forward_to_officer"):
        _run_and_store_analysis(updated, actor=user.id)

    add_workflow_action(
        WorkflowActionItem(
            id=f"wf-{uuid4().hex[:10]}",
            case_id=case_id,
            actor_user_id=user.id,
            actor_name=user.display_name,
            actor_role=user.role,
            action_type=action,
            visibility=visibility,
            message=msg,
            new_status=new_status if new_status != case.status else None,
            created_at=now,
        )
    )
    append_audit_event(
        case_id=case_id,
        event_type=audit_type,
        payload={
            "action": action,
            "visibility": visibility.value,
            "new_status": new_status.value,
            "forwarded_department": forwarded_dept,
        },
        actor=user.id,
    )
    refreshed = get_case(case_id)
    assert refreshed is not None
    return refreshed


@app.post("/cases/{case_id}/officer-action", response_model=Case)
def officer_review_action(
    case_id: str,
    payload: OfficerActionRequest,
    user: UserAccount = Depends(require_user),
) -> Case:
    """Investigating Officer records official remarks or information requests on forwarded cases."""
    if user.role != UserRole.INVESTIGATING_OFFICER:
        raise HTTPException(
            status_code=403,
            detail="Only Investigating Authority Officers can perform officer actions.",
        )

    case = get_case(case_id)
    if case is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    assert_can_view_case(user, case)

    msg = payload.message.strip()
    if not msg:
        raise HTTPException(status_code=400, detail="An official remark or request message is required.")

    now = dt.datetime.now(dt.timezone.utc)
    action = payload.action.strip().lower()
    if action == "official_remark":
        new_status = CaseWorkflowStatus.OFFICER_REVIEW_RECORDED
        audit_type = AuditEventType.OFFICER_REMARK_ADDED
    elif action == "request_info":
        new_status = CaseWorkflowStatus.OFFICER_INFO_REQUESTED
        audit_type = AuditEventType.DOC_REQUESTED
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported officer action '{payload.action}'")

    updated = update_case_workflow(case_id=case_id, status=new_status)
    assert updated is not None

    add_workflow_action(
        WorkflowActionItem(
            id=f"wf-{uuid4().hex[:10]}",
            case_id=case_id,
            actor_user_id=user.id,
            actor_name=user.display_name,
            actor_role=user.role,
            action_type=action,
            visibility=WorkflowVisibility.MERCHANT_VISIBLE,
            message=msg,
            new_status=new_status,
            created_at=now,
        )
    )
    append_audit_event(
        case_id=case_id,
        event_type=audit_type,
        payload={"action": action, "new_status": new_status.value},
        actor=user.id,
    )
    return updated


@app.post("/cases/{case_id}/officer-docs", response_model=Case)
async def upload_officer_doc(
    case_id: str,
    file: UploadFile = File(...),
    note: str = Form(default="Official instruction uploaded"),
    user: UserAccount = Depends(require_user),
) -> Case:
    """Investigating Officer uploads official instructions or supporting documents to forwarded cases."""
    if user.role != UserRole.INVESTIGATING_OFFICER:
        raise HTTPException(
            status_code=403,
            detail="Only Investigating Authority Officers can upload official documents.",
        )
    case = get_case(case_id)
    if case is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    assert_can_view_case(user, case)

    filename = file.filename or "official_instruction.pdf"
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_DOC_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail="Unsupported file type. Allowed extensions: csv, png, jpg, pdf",
        )

    raw_bytes = await file.read()
    sha256 = _save_uploaded_bytes(case_id, raw_bytes, ext)
    now = dt.datetime.now(dt.timezone.utc)

    doc = SupportingDoc(
        id=f"doc-off-{uuid4().hex[:8]}",
        kind=DocKind.OTHER,
        filename=filename,
        date=now.date(),
        file_sha256=sha256,
        source_trust=SourceTrust.BANK_FEED_SIMULATED,
    )
    updated = add_case_doc(
        case_id,
        doc,
        uploader_role=UserRole.INVESTIGATING_OFFICER.value,
    )
    assert updated is not None

    add_workflow_action(
        WorkflowActionItem(
            id=f"wf-{uuid4().hex[:10]}",
            case_id=case_id,
            actor_user_id=user.id,
            actor_name=user.display_name,
            actor_role=user.role,
            action_type="officer_doc_uploaded",
            visibility=WorkflowVisibility.MERCHANT_VISIBLE,
            message=f"{note.strip()} ({filename})",
            new_status=None,
            created_at=now,
        )
    )
    append_audit_event(
        case_id=case_id,
        event_type=AuditEventType.FILE_ADDED,
        payload={
            "kind": "officer_instruction",
            "doc_id": doc.id,
            "filename": filename,
            "sha256": sha256,
        },
        actor=user.id,
    )
    return updated


@app.post("/cases/{case_id}/analyze", response_model=AnalysisResult)
def analyze_case(
    case_id: str,
    user: UserAccount | None = Depends(get_optional_user),
) -> AnalysisResult:
    """Run all deterministic engine checks (reconcile, hold_check, coverage, observations, deadlines)."""
    case = get_case(case_id)
    if case is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    if user is not None:
        if user.role == UserRole.MERCHANT:
            raise HTTPException(
                status_code=403,
                detail="Internal transaction analysis is only visible to Bank Reviewers and Investigating Officers.",
            )
        assert_can_view_case(user, case)
    return _run_and_store_analysis(case, actor=user.id if user else "system")


@app.get("/cases/{case_id}/analysis", response_model=AnalysisResult)
def read_analysis(
    case_id: str,
    user: UserAccount | None = Depends(get_optional_user),
) -> AnalysisResult:
    """Return the stored AnalysisResult (restricted to Bank Reviewers & Officers when authenticated)."""
    case = get_case(case_id)
    if case is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    if user is not None:
        if user.role == UserRole.MERCHANT:
            raise HTTPException(
                status_code=403,
                detail="Internal transaction analysis is only visible to Bank Reviewers and Investigating Officers.",
            )
        assert_can_view_case(user, case)

    analysis = get_analysis(case_id)
    if analysis is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' has not been analyzed yet")
    return analysis


@app.get("/cases/{case_id}/graph", response_model=FundFlowGraph)
def read_graph(
    case_id: str,
    user: UserAccount | None = Depends(get_optional_user),
) -> FundFlowGraph:
    """Build and return the deterministic fund-flow graph (Bank Reviewers & Officers when authenticated)."""
    case = get_case(case_id)
    if case is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    if user is not None:
        if user.role == UserRole.MERCHANT:
            raise HTTPException(
                status_code=403,
                detail="Transaction-flow graph is only visible to Bank Reviewers and Investigating Officers.",
            )
        assert_can_view_case(user, case)
    return build_fund_flow_graph(case)


@app.get("/cases/{case_id}/audit", response_model=list[AuditEvent])
def read_audit(
    case_id: str,
    user: UserAccount | None = Depends(get_optional_user),
) -> list[AuditEvent]:
    """Return the append-only SHA-256 hash-chained audit trail for a Case."""
    case = get_case(case_id)
    if case is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    assert_can_view_case(user, case)
    return get_audit_events(case_id)


@app.get("/cases/{case_id}/audit/verify", response_model=AuditVerifyResult)
def verify_audit(
    case_id: str,
    user: UserAccount | None = Depends(get_optional_user),
) -> AuditVerifyResult:
    """Recompute the audit hash chain and report the first broken event if tampered."""
    case = get_case(case_id)
    if case is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    assert_can_view_case(user, case)
    events = get_audit_events(case_id)
    return verify_audit_chain(events)


@app.get("/cases/{case_id}/report.pdf")
def download_report_pdf(
    case_id: str,
    user: UserAccount | None = Depends(get_optional_user),
) -> Response:
    """Generate the 12-section review report PDF and log REPORT_GENERATED."""
    case = get_case(case_id)
    if case is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    assert_can_view_case(user, case)

    analysis = get_analysis(case_id)
    if analysis is None:
        analysis = _run_and_store_analysis(case, actor=user.id if user else "system")

    events = get_audit_events(case_id)
    pdf_bytes = build_report_pdf(case, analysis, events)
    report_sha = hashlib.sha256(pdf_bytes).hexdigest()

    append_audit_event(
        case_id=case_id,
        event_type=AuditEventType.REPORT_GENERATED,
        payload={
            "kind": "report",
            "report_sha256": report_sha,
            "analysis_sha256": analysis.analysis_sha256,
        },
        actor=user.id if user else "system",
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="lienguard_report_{case_id}.pdf"'
        },
    )


@app.get("/cases/{case_id}/letters/{kind}.pdf")
def download_letter_pdf(
    case_id: str,
    kind: str,
    user: UserAccount | None = Depends(get_optional_user),
) -> Response:
    """Generate a draft request letter PDF ('hold_details' or 'hold_review') and log REPORT_GENERATED."""
    canonical_kind = normalize_letter_kind(kind)
    if canonical_kind is None:
        raise HTTPException(
            status_code=400,
            detail="Invalid letter kind. Use 'hold_details' (or 'a') or 'hold_review' (or 'b').",
        )

    case = get_case(case_id)
    if case is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    assert_can_view_case(user, case)

    analysis = get_analysis(case_id)
    if analysis is None:
        analysis = _run_and_store_analysis(case, actor=user.id if user else "system")

    pdf_bytes = build_letter_pdf(case, analysis, canonical_kind)
    letter_sha = hashlib.sha256(pdf_bytes).hexdigest()

    append_audit_event(
        case_id=case_id,
        event_type=AuditEventType.REPORT_GENERATED,
        payload={
            "kind": f"letter_{canonical_kind}",
            "report_sha256": letter_sha,
            "analysis_sha256": analysis.analysis_sha256,
        },
        actor=user.id if user else "system",
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": (
                f'attachment; filename="lienguard_letter_{canonical_kind}_{case_id}.pdf"'
            )
        },
    )


@app.delete("/cases/{case_id}")
def remove_case(
    case_id: str,
    user: UserAccount | None = Depends(get_optional_user),
) -> dict[str, str | bool]:
    """Delete a Case, all associated SQLite rows, and all uploaded files."""
    case = get_case(case_id)
    if case is None:
        raise HTTPException(status_code=404, detail=f"Case '{case_id}' not found")
    assert_merchant_owner(user, case)
    delete_case(case_id)
    return {"deleted": True, "case_id": case_id}


@app.get("/demo/scenarios", response_model=list[ScenarioSummary])
def get_demo_scenarios() -> list[ScenarioSummary]:
    """List all synthetic demo scenarios (SIMULATED)."""
    return list_scenarios()


@app.post("/demo/load/{scenario_id}", response_model=Case)
def load_demo_scenario(
    scenario_id: str,
    assign_default_bank: bool = False,
    user: UserAccount | None = Depends(get_optional_user),
) -> Case:
    """Create and persist a new Case from a demo scenario without running analysis."""
    if user is not None and user.role != UserRole.MERCHANT:
        raise HTTPException(
            status_code=403,
            detail="Only merchants can create new cases from presets.",
        )

    case = load_scenario_as_case(scenario_id)
    if case is None:
        raise HTTPException(status_code=404, detail=f"Scenario '{scenario_id}' not found")

    if user is not None:
        assigned_bank = (
            "State Bank of India (SBI)"
            if assign_default_bank
            else (case.notice.bank if case.notice and case.notice.bank else user.bank_name)
        )
        updated_notice = (
            case.notice.model_copy(update={"bank": assigned_bank})
            if assign_default_bank and case.notice is not None and assigned_bank
            else case.notice
        )
        case = case.model_copy(
            update={
                "owner_user_id": user.id,
                "assigned_bank": assigned_bank,
                "notice": updated_notice,
                "status": CaseWorkflowStatus.DRAFT,
            }
        )

    saved = save_case(case)
    append_audit_event(
        case_id=saved.id,
        event_type=AuditEventType.CASE_CREATED,
        payload={"scenario_id": scenario_id, "title": saved.title, "simulated": True},
        actor=user.id if user else "system",
    )
    if saved.statement is not None and saved.statement.file_sha256:
        append_audit_event(
            case_id=saved.id,
            event_type=AuditEventType.FILE_ADDED,
            payload={
                "kind": "statement",
                "filename": saved.statement.filename,
                "sha256": saved.statement.file_sha256,
            },
            actor=user.id if user else "system",
        )
    for doc in saved.supporting_docs:
        append_audit_event(
            case_id=saved.id,
            event_type=AuditEventType.FILE_ADDED,
            payload={
                "kind": doc.kind.value,
                "doc_id": doc.id,
                "filename": doc.filename,
                "sha256": doc.file_sha256,
            },
            actor=user.id if user else "system",
        )
    return _filter_case_for_role(saved, user)
