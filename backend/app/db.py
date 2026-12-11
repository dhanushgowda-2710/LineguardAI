"""SQLAlchemy 2.x SQLite persistence for LienGuard v2 cases, analyses, and audit chain."""

from __future__ import annotations

import datetime as dt
import json
import shutil
from pathlib import Path
from typing import Any

from sqlalchemy import (
    Boolean,
    ForeignKey,
    Integer,
    PrimaryKeyConstraint,
    String,
    Text,
    create_engine,
    delete,
    event,
    select,
)
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

from app.audit import GENESIS_PREV_HASH, build_audit_event
from app.config import settings
from app.privacy import extract_last4, mask_account_numbers_in_text
from app.schemas import (
    AnalysisResult,
    AuditEvent,
    AuditEventType,
    Case,
    CaseSummaryItem,
    CaseWorkflowStatus,
    ComplaintRef,
    DocKind,
    Notice,
    SourceTrust,
    Statement,
    StatementRow,
    SupportingDoc,
    UpstreamTransfer,
    UserRole,
    WorkflowActionItem,
    WorkflowVisibility,
)

DATA_DIR = Path(__file__).resolve().parents[1] / "data"
DEFAULT_DB_PATH = DATA_DIR / "lienguard.db"

_ENGINES: dict[Path, Engine] = {}


class Base(DeclarativeBase):
    """Base class for SQLAlchemy ORM models."""


class CaseRow(Base):
    __tablename__ = "cases"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(256), nullable=False)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    simulated: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    scenario_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    disputed_utr: Mapped[str | None] = mapped_column(String(128), nullable=True)
    account_last4: Mapped[str | None] = mapped_column(String(4), nullable=True)
    status: Mapped[str] = mapped_column(String(64), nullable=False, default="DRAFT")
    owner_user_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    assigned_bank: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)
    forwarded_department: Mapped[str | None] = mapped_column(String(128), nullable=True)
    submitted_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    forwarded_at: Mapped[str | None] = mapped_column(String(64), nullable=True)


class NoticeRow(Base):
    __tablename__ = "notices"

    case_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("cases.id", ondelete="CASCADE"), primary_key=True
    )
    notice_json: Mapped[str] = mapped_column(Text, nullable=False)
    proposed_json: Mapped[str | None] = mapped_column(Text, nullable=True)


class ComplaintRow(Base):
    __tablename__ = "complaints"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    case_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("cases.id", ondelete="CASCADE"), index=True
    )
    complaint_ref: Mapped[str] = mapped_column(String(128), nullable=False)
    disputed_amount: Mapped[int] = mapped_column(Integer, nullable=False)
    utr: Mapped[str] = mapped_column(String(128), nullable=False)


class StatementMetaRow(Base):
    __tablename__ = "statements"

    case_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("cases.id", ondelete="CASCADE"), primary_key=True
    )
    source_trust: Mapped[str] = mapped_column(String(64), nullable=False)
    account_label: Mapped[str] = mapped_column(String(256), nullable=False, default="")
    filename: Mapped[str | None] = mapped_column(String(256), nullable=True)
    file_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)


class StatementEntryRow(Base):
    __tablename__ = "statement_rows"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    case_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("cases.id", ondelete="CASCADE"), index=True
    )
    row_index: Mapped[int] = mapped_column(Integer, nullable=False)
    date: Mapped[str] = mapped_column(String(16), nullable=False)
    time: Mapped[str | None] = mapped_column(String(16), nullable=True)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    ref: Mapped[str] = mapped_column(String(128), nullable=False)
    debit: Mapped[int] = mapped_column(Integer, nullable=False)
    credit: Mapped[int] = mapped_column(Integer, nullable=False)
    balance: Mapped[int] = mapped_column(Integer, nullable=False)
    counterparty: Mapped[str] = mapped_column(String(256), nullable=False, default="")


class SupportingDocRow(Base):
    __tablename__ = "supporting_docs"
    __table_args__ = (PrimaryKeyConstraint("case_id", "id"),)

    id: Mapped[str] = mapped_column(String(64))
    case_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("cases.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    filename: Mapped[str | None] = mapped_column(String(256), nullable=True)
    invoice_no: Mapped[str | None] = mapped_column(String(128), nullable=True)
    date: Mapped[str | None] = mapped_column(String(16), nullable=True)
    amount: Mapped[int | None] = mapped_column(Integer, nullable=True)
    customer_name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    utr: Mapped[str | None] = mapped_column(String(128), nullable=True)
    file_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    source_trust: Mapped[str] = mapped_column(String(64), nullable=False)
    uploader_role: Mapped[str] = mapped_column(String(32), nullable=False, default="MERCHANT")
    proposed_json: Mapped[str | None] = mapped_column(Text, nullable=True)


class UpstreamTransferRow(Base):
    __tablename__ = "upstream_records"
    __table_args__ = (PrimaryKeyConstraint("case_id", "id"),)

    id: Mapped[str] = mapped_column(String(64))
    case_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("cases.id", ondelete="CASCADE"), index=True
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False)
    from_account: Mapped[str] = mapped_column(String(256), nullable=False)
    to_account: Mapped[str] = mapped_column(String(256), nullable=False)
    amount: Mapped[int | None] = mapped_column(Integer, nullable=True)
    date: Mapped[str | None] = mapped_column(String(16), nullable=True)
    utr: Mapped[str | None] = mapped_column(String(128), nullable=True)
    is_gap: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    simulated: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class AnalysisRow(Base):
    __tablename__ = "analyses"

    case_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("cases.id", ondelete="CASCADE"), primary_key=True
    )
    engine_version: Mapped[str] = mapped_column(String(32), nullable=False)
    analyzed_at: Mapped[str] = mapped_column(String(64), nullable=False)
    analysis_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    analysis_json: Mapped[str] = mapped_column(Text, nullable=False)


class AuditEventRow(Base):
    __tablename__ = "audit_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    case_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("cases.id", ondelete="CASCADE"), index=True
    )
    seq: Mapped[int] = mapped_column(Integer, nullable=False)
    timestamp: Mapped[str] = mapped_column(String(64), nullable=False)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    actor: Mapped[str] = mapped_column(String(64), nullable=False)
    payload_json: Mapped[str] = mapped_column(Text, nullable=False)
    prev_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    hash: Mapped[str] = mapped_column(String(64), nullable=False)


class CaseWorkflowActionRow(Base):
    __tablename__ = "case_workflow_actions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    case_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("cases.id", ondelete="CASCADE"), index=True
    )
    actor_user_id: Mapped[str] = mapped_column(String(64), nullable=False)
    actor_name: Mapped[str] = mapped_column(String(128), nullable=False)
    actor_role: Mapped[str] = mapped_column(String(32), nullable=False)
    action_type: Mapped[str] = mapped_column(String(64), nullable=False)
    visibility: Mapped[str] = mapped_column(String(32), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    new_status: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)


def get_db_path(db_path: Path | None = None) -> Path:
    """Resolve the SQLite database path."""
    if db_path is not None:
        return db_path.resolve()
    if settings.database_path:
        return Path(settings.database_path).resolve()
    return DEFAULT_DB_PATH.resolve()


def get_data_dir(db_path: Path | None = None) -> Path:
    """Resolve the base directory for uploaded case files."""
    if db_path is not None:
        return db_path.resolve().parent
    if settings.database_path:
        return Path(settings.database_path).resolve().parent
    return DATA_DIR.resolve()


def get_engine(db_path: Path | None = None) -> Engine:
    """Return a cached SQLAlchemy Engine for the target SQLite file."""
    resolved = get_db_path(db_path)
    resolved.parent.mkdir(parents=True, exist_ok=True)
    engine = _ENGINES.get(resolved)
    if engine is None:
        engine = create_engine(
            f"sqlite:///{resolved.as_posix()}",
            connect_args={"check_same_thread": False},
        )

        @event.listens_for(engine, "connect")
        def _enable_sqlite_fks(dbapi_connection: Any, _: Any) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

        _ENGINES[resolved] = engine
    return engine


def init_db(db_path: Path | None = None) -> None:
    """Create all SQLite tables if they do not exist."""
    engine = get_engine(db_path)
    with engine.begin() as conn:
        cols = conn.exec_driver_sql("PRAGMA table_info(cases)").fetchall()
        if cols and "title" not in {c[1] for c in cols}:
            conn.exec_driver_sql("DROP TABLE IF EXISTS cases")
        # Migrate legacy single-PK supporting_docs / upstream_records to composite (case_id, id)
        for tbl in ("supporting_docs", "upstream_records"):
            tcols = conn.exec_driver_sql(f"PRAGMA table_info({tbl})").fetchall()
            if tcols:
                pk_cols = [c[1] for c in tcols if c[5] > 0]
                if pk_cols == ["id"]:
                    conn.exec_driver_sql(f"DROP TABLE {tbl}")

        # Additive column migrations for multi-role workflow fields
        if cols:
            existing_case_cols = {c[1] for c in cols}
            migrations = [
                ("status", "TEXT NOT NULL DEFAULT 'DRAFT'"),
                ("owner_user_id", "TEXT"),
                ("assigned_bank", "TEXT"),
                ("forwarded_department", "TEXT"),
                ("submitted_at", "TEXT"),
                ("forwarded_at", "TEXT"),
            ]
            for col_name, col_def in migrations:
                if col_name not in existing_case_cols:
                    conn.exec_driver_sql(
                        f"ALTER TABLE cases ADD COLUMN {col_name} {col_def}"
                    )

        doc_cols = conn.exec_driver_sql("PRAGMA table_info(supporting_docs)").fetchall()
        if doc_cols and "uploader_role" not in {c[1] for c in doc_cols}:
            conn.exec_driver_sql(
                "ALTER TABLE supporting_docs ADD COLUMN uploader_role TEXT NOT NULL DEFAULT 'MERCHANT'"
            )
    Base.metadata.create_all(bind=engine)


def _sanitize_notice(notice: Notice) -> Notice:
    return notice.model_copy(
        update={
            "authority": mask_account_numbers_in_text(notice.authority),
            "reference_no": mask_account_numbers_in_text(notice.reference_no),
            "bank": mask_account_numbers_in_text(notice.bank),
        }
    )


def _sanitize_statement(statement: Statement) -> Statement:
    sanitized_rows = [
        r.model_copy(
            update={
                "description": mask_account_numbers_in_text(r.description),
                "counterparty": mask_account_numbers_in_text(r.counterparty),
            }
        )
        for r in statement.rows
    ]
    return statement.model_copy(
        update={
            "account_label": mask_account_numbers_in_text(statement.account_label),
            "rows": sanitized_rows,
        }
    )


def _upsert_notice_in_session(
    session: Session,
    case_id: str,
    notice: Notice,
    proposed_notice: dict[str, Any] | None = None,
) -> None:
    clean_notice = _sanitize_notice(notice)
    existing = session.get(NoticeRow, case_id)
    notice_without_complaints = clean_notice.model_copy(update={"complaints": []})
    if existing is None:
        session.add(
            NoticeRow(
                case_id=case_id,
                notice_json=notice_without_complaints.model_dump_json(),
                proposed_json=json.dumps(proposed_notice) if proposed_notice is not None else None,
            )
        )
    else:
        existing.notice_json = notice_without_complaints.model_dump_json()
        if proposed_notice is not None:
            existing.proposed_json = json.dumps(proposed_notice)

    session.execute(delete(ComplaintRow).where(ComplaintRow.case_id == case_id))
    for comp in clean_notice.complaints:
        session.add(
            ComplaintRow(
                case_id=case_id,
                complaint_ref=comp.complaint_ref,
                disputed_amount=comp.disputed_amount,
                utr=comp.utr,
            )
        )


def _upsert_statement_in_session(session: Session, case_id: str, statement: Statement) -> None:
    clean_stmt = _sanitize_statement(statement)
    existing = session.get(StatementMetaRow, case_id)
    if existing is None:
        session.add(
            StatementMetaRow(
                case_id=case_id,
                source_trust=clean_stmt.source_trust.value,
                account_label=clean_stmt.account_label,
                filename=clean_stmt.filename,
                file_sha256=clean_stmt.file_sha256,
            )
        )
    else:
        existing.source_trust = clean_stmt.source_trust.value
        existing.account_label = clean_stmt.account_label
        existing.filename = clean_stmt.filename
        existing.file_sha256 = clean_stmt.file_sha256

    session.execute(delete(StatementEntryRow).where(StatementEntryRow.case_id == case_id))
    for idx, row in enumerate(clean_stmt.rows):
        session.add(
            StatementEntryRow(
                case_id=case_id,
                row_index=idx,
                date=row.date.isoformat(),
                time=row.time,
                description=row.description,
                ref=row.ref,
                debit=row.debit,
                credit=row.credit,
                balance=row.balance,
                counterparty=row.counterparty,
            )
        )


def _add_doc_in_session(
    session: Session,
    case_id: str,
    doc: SupportingDoc,
    proposed_doc: dict[str, Any] | None = None,
    uploader_role: str = "MERCHANT",
) -> None:
    existing = session.get(SupportingDocRow, (case_id, doc.id))
    row = SupportingDocRow(
        id=doc.id,
        case_id=case_id,
        kind=doc.kind.value,
        filename=doc.filename,
        invoice_no=doc.invoice_no,
        date=doc.date.isoformat() if doc.date else None,
        amount=doc.amount,
        customer_name=mask_account_numbers_in_text(doc.customer_name) if doc.customer_name else None,
        utr=doc.utr,
        file_sha256=doc.file_sha256,
        source_trust=doc.source_trust.value,
        uploader_role=uploader_role,
        proposed_json=json.dumps(proposed_doc) if proposed_doc is not None else None,
    )
    if existing is None:
        session.add(row)
    else:
        existing.kind = row.kind
        existing.filename = row.filename
        existing.invoice_no = row.invoice_no
        existing.date = row.date
        existing.amount = row.amount
        existing.customer_name = row.customer_name
        existing.utr = row.utr
        existing.file_sha256 = row.file_sha256
        existing.source_trust = row.source_trust
        existing.uploader_role = row.uploader_role
        if proposed_doc is not None:
            existing.proposed_json = row.proposed_json


def save_case(
    case: Case,
    raw_account_number: str | None = None,
    db_path: Path | None = None,
) -> Case:
    """Create or replace a full Case record while masking any account numbers."""
    init_db(db_path)
    last4 = extract_last4(raw_account_number) or extract_last4(case.account_last4)
    clean_title = mask_account_numbers_in_text(case.title)

    assigned_bank = case.assigned_bank or (case.notice.bank if case.notice and case.notice.bank else None)

    with Session(get_engine(db_path)) as session:
        existing = session.get(CaseRow, case.id)
        if existing is None:
            session.add(
                CaseRow(
                    id=case.id,
                    title=clean_title,
                    created_at=case.created_at.isoformat(),
                    simulated=case.simulated,
                    scenario_id=case.scenario_id,
                    disputed_utr=case.disputed_utr,
                    account_last4=last4,
                    status=case.status.value,
                    owner_user_id=case.owner_user_id,
                    assigned_bank=assigned_bank,
                    forwarded_department=case.forwarded_department,
                    submitted_at=case.submitted_at.isoformat() if case.submitted_at else None,
                    forwarded_at=case.forwarded_at.isoformat() if case.forwarded_at else None,
                )
            )
        else:
            existing.title = clean_title
            existing.simulated = case.simulated
            existing.scenario_id = case.scenario_id
            existing.disputed_utr = case.disputed_utr
            if last4 is not None:
                existing.account_last4 = last4
            existing.status = case.status.value
            if case.owner_user_id is not None:
                existing.owner_user_id = case.owner_user_id
            if assigned_bank is not None:
                existing.assigned_bank = assigned_bank
            if case.forwarded_department is not None:
                existing.forwarded_department = case.forwarded_department
            if case.submitted_at is not None:
                existing.submitted_at = case.submitted_at.isoformat()
            if case.forwarded_at is not None:
                existing.forwarded_at = case.forwarded_at.isoformat()

        if case.notice is not None:
            _upsert_notice_in_session(session, case.id, case.notice)

        if case.statement is not None:
            _upsert_statement_in_session(session, case.id, case.statement)

        session.execute(delete(SupportingDocRow).where(SupportingDocRow.case_id == case.id))
        for doc in case.supporting_docs:
            _add_doc_in_session(session, case.id, doc)

        session.execute(
            delete(UpstreamTransferRow).where(UpstreamTransferRow.case_id == case.id)
        )
        for idx, edge in enumerate(case.upstream_records):
            session.add(
                UpstreamTransferRow(
                    id=edge.id,
                    case_id=case.id,
                    sort_order=idx,
                    from_account=mask_account_numbers_in_text(edge.from_account),
                    to_account=mask_account_numbers_in_text(edge.to_account),
                    amount=edge.amount,
                    date=edge.date.isoformat() if edge.date else None,
                    utr=edge.utr,
                    is_gap=edge.is_gap,
                    note=edge.note,
                    simulated=edge.simulated,
                )
            )

        session.commit()

    saved = get_case(case.id, db_path=db_path)
    assert saved is not None
    return saved


def get_case(case_id: str, db_path: Path | None = None) -> Case | None:
    """Load a full Case and all related records from SQLite."""
    init_db(db_path)
    with Session(get_engine(db_path)) as session:
        case_row = session.get(CaseRow, case_id)
        if case_row is None:
            return None

        notice: Notice | None = None
        notice_row = session.get(NoticeRow, case_id)
        if notice_row is not None:
            complaint_rows = session.scalars(
                select(ComplaintRow)
                .where(ComplaintRow.case_id == case_id)
                .order_by(ComplaintRow.id)
            ).all()
            complaints = [
                ComplaintRef(
                    complaint_ref=c.complaint_ref,
                    disputed_amount=c.disputed_amount,
                    utr=c.utr,
                )
                for c in complaint_rows
            ]
            parsed_notice = Notice.model_validate_json(notice_row.notice_json)
            notice = parsed_notice.model_copy(update={"complaints": complaints})

        statement: Statement | None = None
        stmt_meta = session.get(StatementMetaRow, case_id)
        if stmt_meta is not None:
            entry_rows = session.scalars(
                select(StatementEntryRow)
                .where(StatementEntryRow.case_id == case_id)
                .order_by(StatementEntryRow.row_index)
            ).all()
            rows = [
                StatementRow(
                    date=dt.date.fromisoformat(r.date),
                    time=r.time,
                    description=r.description,
                    ref=r.ref,
                    debit=r.debit,
                    credit=r.credit,
                    balance=r.balance,
                    counterparty=r.counterparty,
                )
                for r in entry_rows
            ]
            statement = Statement(
                source_trust=SourceTrust(stmt_meta.source_trust),
                account_label=stmt_meta.account_label,
                filename=stmt_meta.filename,
                file_sha256=stmt_meta.file_sha256,
                rows=rows,
            )

        doc_rows = session.scalars(
            select(SupportingDocRow).where(SupportingDocRow.case_id == case_id)
        ).all()
        docs = [
            SupportingDoc(
                id=d.id,
                kind=DocKind(d.kind),
                filename=d.filename,
                invoice_no=d.invoice_no,
                date=dt.date.fromisoformat(d.date) if d.date else None,
                amount=d.amount,
                customer_name=d.customer_name,
                utr=d.utr,
                file_sha256=d.file_sha256,
                source_trust=SourceTrust(d.source_trust),
            )
            for d in doc_rows
        ]

        up_rows = session.scalars(
            select(UpstreamTransferRow)
            .where(UpstreamTransferRow.case_id == case_id)
            .order_by(UpstreamTransferRow.sort_order)
        ).all()
        upstream = [
            UpstreamTransfer(
                id=u.id,
                from_account=u.from_account,
                to_account=u.to_account,
                amount=u.amount,
                date=dt.date.fromisoformat(u.date) if u.date else None,
                utr=u.utr,
                is_gap=u.is_gap,
                note=u.note,
                simulated=u.simulated,
            )
            for u in up_rows
        ]

        has_analysis = session.get(AnalysisRow, case_id) is not None

        return Case(
            id=case_row.id,
            title=case_row.title,
            created_at=dt.datetime.fromisoformat(case_row.created_at),
            simulated=case_row.simulated,
            scenario_id=case_row.scenario_id,
            disputed_utr=case_row.disputed_utr,
            account_last4=case_row.account_last4,
            has_analysis=has_analysis,
            status=CaseWorkflowStatus(case_row.status or "DRAFT"),
            owner_user_id=case_row.owner_user_id,
            assigned_bank=case_row.assigned_bank,
            forwarded_department=case_row.forwarded_department,
            submitted_at=(
                dt.datetime.fromisoformat(case_row.submitted_at)
                if case_row.submitted_at
                else None
            ),
            forwarded_at=(
                dt.datetime.fromisoformat(case_row.forwarded_at)
                if case_row.forwarded_at
                else None
            ),
            notice=notice,
            statement=statement,
            supporting_docs=docs,
            upstream_records=upstream,
        )


def update_case_notice(
    case_id: str,
    notice: Notice,
    proposed_notice: dict[str, Any] | None = None,
    disputed_utr: str | None = None,
    db_path: Path | None = None,
) -> tuple[Notice | None, Case | None]:
    """Update confirmed notice (and optional AI proposal) for a case, returning (previous_notice, updated_case)."""
    previous_case = get_case(case_id, db_path=db_path)
    if previous_case is None:
        return None, None

    with Session(get_engine(db_path)) as session:
        case_row = session.get(CaseRow, case_id)
        if case_row is None:
            return None, None
        if disputed_utr is not None:
            case_row.disputed_utr = disputed_utr
        elif case_row.disputed_utr is None and notice.complaints:
            case_row.disputed_utr = notice.complaints[0].utr
        if notice.bank:
            case_row.assigned_bank = mask_account_numbers_in_text(notice.bank)
        _upsert_notice_in_session(session, case_id, notice, proposed_notice=proposed_notice)
        session.commit()

    return previous_case.notice, get_case(case_id, db_path=db_path)


def get_stored_proposals(case_id: str, db_path: Path | None = None) -> dict[str, Any]:
    """Retrieve stored raw extraction proposals alongside confirmed values."""
    init_db(db_path)
    with Session(get_engine(db_path)) as session:
        notice_row = session.get(NoticeRow, case_id)
        doc_rows = session.scalars(
            select(SupportingDocRow).where(SupportingDocRow.case_id == case_id)
        ).all()
        return {
            "notice_proposed": (
                json.loads(notice_row.proposed_json)
                if notice_row and notice_row.proposed_json
                else None
            ),
            "docs_proposed": {
                d.id: json.loads(d.proposed_json)
                for d in doc_rows
                if d.proposed_json
            },
        }


def save_case_statement(
    case_id: str,
    statement: Statement,
    db_path: Path | None = None,
) -> Case | None:
    """Save or replace a Case statement."""
    init_db(db_path)
    with Session(get_engine(db_path)) as session:
        case_row = session.get(CaseRow, case_id)
        if case_row is None:
            return None
        _upsert_statement_in_session(session, case_id, statement)
        session.commit()
    return get_case(case_id, db_path=db_path)


def add_case_doc(
    case_id: str,
    doc: SupportingDoc,
    proposed_doc: dict[str, Any] | None = None,
    uploader_role: str = "MERCHANT",
    db_path: Path | None = None,
) -> Case | None:
    """Attach a supporting document (and optional AI extraction proposal) to a Case."""
    init_db(db_path)
    with Session(get_engine(db_path)) as session:
        case_row = session.get(CaseRow, case_id)
        if case_row is None:
            return None
        _add_doc_in_session(
            session,
            case_id,
            doc,
            proposed_doc=proposed_doc,
            uploader_role=uploader_role,
        )
        session.commit()
    return get_case(case_id, db_path=db_path)


def get_doc_uploader_roles(case_id: str, db_path: Path | None = None) -> dict[str, str]:
    """Return mapping of supporting_doc.id -> uploader_role for visibility filtering."""
    init_db(db_path)
    with Session(get_engine(db_path)) as session:
        rows = session.execute(
            select(SupportingDocRow.id, SupportingDocRow.uploader_role).where(
                SupportingDocRow.case_id == case_id
            )
        ).all()
        return {r[0]: r[1] for r in rows}


def update_case_workflow(
    case_id: str,
    status: CaseWorkflowStatus,
    assigned_bank: str | None = None,
    forwarded_department: str | None = None,
    submitted_at: dt.datetime | None = None,
    forwarded_at: dt.datetime | None = None,
    db_path: Path | None = None,
) -> Case | None:
    """Update workflow status and routing metadata on a Case."""
    init_db(db_path)
    with Session(get_engine(db_path)) as session:
        case_row = session.get(CaseRow, case_id)
        if case_row is None:
            return None
        case_row.status = status.value
        if assigned_bank is not None:
            case_row.assigned_bank = assigned_bank
        if forwarded_department is not None:
            case_row.forwarded_department = forwarded_department
        if submitted_at is not None:
            case_row.submitted_at = submitted_at.isoformat()
        if forwarded_at is not None:
            case_row.forwarded_at = forwarded_at.isoformat()
        session.commit()
    return get_case(case_id, db_path=db_path)


def add_workflow_action(
    action: WorkflowActionItem,
    db_path: Path | None = None,
) -> WorkflowActionItem:
    """Persist a role-attributed workflow remark, request, or decision."""
    init_db(db_path)
    with Session(get_engine(db_path)) as session:
        session.add(
            CaseWorkflowActionRow(
                id=action.id,
                case_id=action.case_id,
                actor_user_id=action.actor_user_id,
                actor_name=action.actor_name,
                actor_role=action.actor_role.value,
                action_type=action.action_type,
                visibility=action.visibility.value,
                message=action.message,
                new_status=action.new_status.value if action.new_status else None,
                created_at=action.created_at.isoformat(),
            )
        )
        session.commit()
    return action


def get_workflow_actions(
    case_id: str,
    include_bank_internal: bool = True,
    db_path: Path | None = None,
) -> list[WorkflowActionItem]:
    """Return workflow actions for a case, optionally hiding BANK_INTERNAL notes."""
    init_db(db_path)
    with Session(get_engine(db_path)) as session:
        rows = session.scalars(
            select(CaseWorkflowActionRow)
            .where(CaseWorkflowActionRow.case_id == case_id)
            .order_by(CaseWorkflowActionRow.created_at.asc())
        ).all()
        items: list[WorkflowActionItem] = []
        for r in rows:
            vis = WorkflowVisibility(r.visibility)
            if not include_bank_internal and vis == WorkflowVisibility.BANK_INTERNAL:
                continue
            items.append(
                WorkflowActionItem(
                    id=r.id,
                    case_id=r.case_id,
                    actor_user_id=r.actor_user_id,
                    actor_name=r.actor_name,
                    actor_role=UserRole(r.actor_role),
                    action_type=r.action_type,
                    visibility=vis,
                    message=r.message,
                    new_status=CaseWorkflowStatus(r.new_status) if r.new_status else None,
                    created_at=dt.datetime.fromisoformat(r.created_at),
                )
            )
        return items


def list_all_cases(db_path: Path | None = None) -> list[Case]:
    """Return all Cases ordered newest-first for role-scoped filtering."""
    init_db(db_path)
    with Session(get_engine(db_path)) as session:
        ids = session.scalars(
            select(CaseRow.id).order_by(CaseRow.created_at.desc())
        ).all()
    results: list[Case] = []
    for cid in ids:
        c = get_case(cid, db_path=db_path)
        if c is not None:
            results.append(c)
    return results


def build_case_summary(
    case: Case,
    include_bank_internal: bool = True,
    db_path: Path | None = None,
) -> CaseSummaryItem:
    """Build a lightweight summary item for role queues."""
    actions = get_workflow_actions(
        case.id, include_bank_internal=include_bank_internal, db_path=db_path
    )
    pending_msg = None
    if case.status in (
        CaseWorkflowStatus.DOC_REQUESTED,
        CaseWorkflowStatus.OFFICER_INFO_REQUESTED,
    ):
        for act in reversed(actions):
            if act.action_type in ("request_docs", "request_info"):
                pending_msg = act.message
                break

    doc_count = len(case.supporting_docs)
    if not include_bank_internal:
        roles_map = get_doc_uploader_roles(case.id, db_path=db_path)
        doc_count = sum(
            1 for d in case.supporting_docs if roles_map.get(d.id, "MERCHANT") == "MERCHANT"
        )

    return CaseSummaryItem(
        id=case.id,
        title=case.title,
        created_at=case.created_at,
        simulated=case.simulated,
        scenario_id=case.scenario_id,
        status=case.status,
        assigned_bank=case.assigned_bank or (case.notice.bank if case.notice else None),
        forwarded_department=case.forwarded_department,
        disputed_utr=case.disputed_utr,
        disputed_amount=case.notice.disputed_amount if case.notice else None,
        held_amount=case.notice.held_amount if case.notice else None,
        notice_type=case.notice.type if case.notice else None,
        has_analysis=case.has_analysis,
        doc_count=doc_count,
        pending_request_message=pending_msg,
    )


def save_analysis(analysis: AnalysisResult, db_path: Path | None = None) -> None:
    """Persist an AnalysisResult JSON with its engine_version."""
    init_db(db_path)
    with Session(get_engine(db_path)) as session:
        existing = session.get(AnalysisRow, analysis.case_id)
        if existing is None:
            session.add(
                AnalysisRow(
                    case_id=analysis.case_id,
                    engine_version=analysis.engine_version,
                    analyzed_at=analysis.analyzed_at.isoformat(),
                    analysis_sha256=analysis.analysis_sha256,
                    analysis_json=analysis.model_dump_json(),
                )
            )
        else:
            existing.engine_version = analysis.engine_version
            existing.analyzed_at = analysis.analyzed_at.isoformat()
            existing.analysis_sha256 = analysis.analysis_sha256
            existing.analysis_json = analysis.model_dump_json()
        session.commit()


def get_analysis(case_id: str, db_path: Path | None = None) -> AnalysisResult | None:
    """Fetch the latest stored AnalysisResult for a Case."""
    init_db(db_path)
    with Session(get_engine(db_path)) as session:
        row = session.get(AnalysisRow, case_id)
        if row is None:
            return None
        return AnalysisResult.model_validate_json(row.analysis_json)


def append_audit_event(
    case_id: str,
    event_type: AuditEventType,
    payload: dict[str, Any] | None = None,
    actor: str = "system",
    db_path: Path | None = None,
) -> AuditEvent:
    """Append a SHA-256 hash-chained audit event to the append-only audit_events table."""
    init_db(db_path)
    with Session(get_engine(db_path)) as session:
        last_event = session.scalars(
            select(AuditEventRow)
            .where(AuditEventRow.case_id == case_id)
            .order_by(AuditEventRow.seq.desc())
            .limit(1)
        ).first()
        if last_event is None:
            seq = 0
            prev_hash = GENESIS_PREV_HASH
        else:
            seq = last_event.seq + 1
            prev_hash = last_event.hash

        event_obj = build_audit_event(
            seq=seq,
            case_id=case_id,
            event_type=event_type,
            prev_hash=prev_hash,
            payload=payload,
            actor=actor,
        )
        session.add(
            AuditEventRow(
                case_id=event_obj.case_id,
                seq=event_obj.seq,
                timestamp=event_obj.timestamp.isoformat(),
                event_type=event_obj.event_type.value,
                actor=event_obj.actor,
                payload_json=json.dumps(event_obj.payload, sort_keys=True, ensure_ascii=False),
                prev_hash=event_obj.prev_hash,
                hash=event_obj.hash,
            )
        )
        session.commit()
    return event_obj


def get_audit_events(case_id: str, db_path: Path | None = None) -> list[AuditEvent]:
    """Return all audit events for a case ordered by sequence number."""
    init_db(db_path)
    with Session(get_engine(db_path)) as session:
        rows = session.scalars(
            select(AuditEventRow)
            .where(AuditEventRow.case_id == case_id)
            .order_by(AuditEventRow.seq.asc(), AuditEventRow.id.asc())
        ).all()
        return [
            AuditEvent(
                seq=r.seq,
                case_id=r.case_id,
                timestamp=dt.datetime.fromisoformat(r.timestamp),
                event_type=AuditEventType(r.event_type),
                actor=r.actor,
                payload=json.loads(r.payload_json),
                prev_hash=r.prev_hash,
                hash=r.hash,
            )
            for r in rows
        ]


def delete_case(case_id: str, db_path: Path | None = None) -> bool:
    """Wipe all SQLite rows and uploaded files under backend/data/<case_id>/."""
    init_db(db_path)
    with Session(get_engine(db_path)) as session:
        case_row = session.get(CaseRow, case_id)
        if case_row is None:
            return False
        session.delete(case_row)
        session.commit()

    case_dir = get_data_dir(db_path) / case_id
    if case_dir.exists():
        shutil.rmtree(case_dir, ignore_errors=True)
    return True
