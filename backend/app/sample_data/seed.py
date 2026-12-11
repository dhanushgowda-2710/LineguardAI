"""Demo case startup seeding helpers."""

from __future__ import annotations

import datetime as dt
import hashlib
import json

from app.audit import verify_audit_chain  # noqa: F401
from app.db import (
    add_workflow_action,
    append_audit_event,
    get_analysis,
    get_case,
    get_workflow_actions,
    save_analysis,
    save_case,
)
from app.engine.coverage import coverage
from app.engine.deadlines import deadlines, load_rules
from app.engine.hold_check import hold_check
from app.engine.observations import observations
from app.engine.reconcile import reconcile
from app.sample_data.loader import load_scenario_as_case
from app.schemas import (
    AnalysisResult,
    AuditEventType,
    CaseWorkflowStatus,
    UserRole,
    WorkflowActionItem,
    WorkflowVisibility,
)

DEMO_SEED_IDS = ("S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8")
ENGINE_VERSION = "2.0.0"

_SEED_WORKFLOW_METADATA: dict[str, dict] = {
    "S1": {
        "owner_user_id": "user-merchant-1",
        "status": CaseWorkflowStatus.SUBMITTED,
    },
    "S2": {
        "owner_user_id": "user-merchant-1",
        "status": CaseWorkflowStatus.BANK_REVIEW_COMPLETED,
    },
    "S3": {
        "owner_user_id": "user-merchant-2",
        "status": CaseWorkflowStatus.SUBMITTED,
    },
    "S4": {
        "owner_user_id": "user-merchant-1",
        "status": CaseWorkflowStatus.FORWARDED_TO_OFFICER,
        "forwarded_department": "Cyber Crime Reporting Cell (Simulated)",
    },
    "S5": {
        "owner_user_id": "user-merchant-1",
        "status": CaseWorkflowStatus.DOC_REQUESTED,
    },
    "S6": {
        "owner_user_id": "user-merchant-1",
        "status": CaseWorkflowStatus.DRAFT,
    },
    "S7": {
        "owner_user_id": "user-merchant-2",
        "status": CaseWorkflowStatus.FORWARDED_TO_OFFICER,
        "forwarded_department": "Cyber Crime Reporting Cell (Simulated)",
    },
    "S8": {
        "owner_user_id": "user-merchant-1",
        "status": CaseWorkflowStatus.SUBMITTED,
    },
}


def seed_demo_cases() -> list[str]:
    """Ensure deterministic pre-loaded demo cases (demo-s1..demo-s8) exist on startup."""
    seeded_ids: list[str] = []
    rules = load_rules()
    now = dt.datetime.now(dt.timezone.utc)

    for sid in DEMO_SEED_IDS:
        fixed_id = f"demo-{sid.lower()}"
        existing = get_case(fixed_id)
        if existing is not None:
            seeded_ids.append(fixed_id)
            continue

        loaded = load_scenario_as_case(sid)
        if loaded is None:
            continue

        meta = _SEED_WORKFLOW_METADATA[sid]
        status: CaseWorkflowStatus = meta["status"]
        submitted_at = now if status != CaseWorkflowStatus.DRAFT else None
        forwarded_at = (
            now
            if status == CaseWorkflowStatus.FORWARDED_TO_OFFICER
            else None
        )
        assigned_bank = loaded.notice.bank if loaded.notice and loaded.notice.bank else None

        case = save_case(
            loaded.model_copy(
                update={
                    "id": fixed_id,
                    "owner_user_id": meta["owner_user_id"],
                    "assigned_bank": assigned_bank,
                    "status": status,
                    "forwarded_department": meta.get("forwarded_department"),
                    "submitted_at": submitted_at,
                    "forwarded_at": forwarded_at,
                }
            )
        )
        append_audit_event(
            case_id=case.id,
            event_type=AuditEventType.CASE_CREATED,
            payload={"scenario_id": sid, "title": case.title, "simulated": True, "seeded": True},
        )
        if case.statement is not None and case.statement.file_sha256:
            append_audit_event(
                case_id=case.id,
                event_type=AuditEventType.FILE_ADDED,
                payload={
                    "kind": "statement",
                    "filename": case.statement.filename,
                    "sha256": case.statement.file_sha256,
                },
            )
        for doc in case.supporting_docs:
            append_audit_event(
                case_id=case.id,
                event_type=AuditEventType.FILE_ADDED,
                payload={
                    "kind": doc.kind.value,
                    "doc_id": doc.id,
                    "filename": doc.filename,
                    "sha256": doc.file_sha256,
                },
            )

        if get_analysis(case.id) is None:
            disputed_utrs = (
                [c.utr for c in case.notice.complaints]
                if case.notice and case.notice.complaints
                else ([case.disputed_utr] if case.disputed_utr else [])
            )
            disputed_credit = None
            if case.statement is not None:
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
                rules,
            )
            incomplete = case.statement is None
            result = AnalysisResult(
                case_id=case.id,
                engine_version=ENGINE_VERSION,
                analyzed_at=dt.datetime.now(dt.timezone.utc),
                simulated=case.simulated,
                incomplete=incomplete,
                incomplete_reason=(
                    "Analysis incomplete: no bank statement has been supplied." if incomplete else None
                ),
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
            )

        if not get_workflow_actions(case.id):
            if status == CaseWorkflowStatus.DOC_REQUESTED:
                add_workflow_action(
                    WorkflowActionItem(
                        id=f"wf-{case.id}-req-1",
                        case_id=case.id,
                        actor_user_id="user-bank-1",
                        actor_name="Priya Rao (Bank Nodal Reviewer)",
                        actor_role=UserRole.BANK_REVIEWER,
                        action_type="request_docs",
                        visibility=WorkflowVisibility.MERCHANT_VISIBLE,
                        message=(
                            "Please upload delivery or service proof for the two complaints sharing "
                            "UTR SIMUTRS5DISP001 so we can attach them to the review folder."
                        ),
                        new_status=CaseWorkflowStatus.DOC_REQUESTED,
                        created_at=now,
                    )
                )
            elif status == CaseWorkflowStatus.FORWARDED_TO_OFFICER:
                add_workflow_action(
                    WorkflowActionItem(
                        id=f"wf-{case.id}-fwd-1",
                        case_id=case.id,
                        actor_user_id="user-bank-1" if assigned_bank == "Demo National Bank (Simulated)" else "user-bank-2",
                        actor_name="Bank Nodal Reviewer",
                        actor_role=UserRole.BANK_REVIEWER,
                        action_type="forward_to_officer",
                        visibility=WorkflowVisibility.OFFICER_VISIBLE,
                        message=(
                            "Evidence package compiled and forwarded to Cyber Crime Reporting Cell "
                            "(Simulated) for officer review."
                        ),
                        new_status=CaseWorkflowStatus.FORWARDED_TO_OFFICER,
                        created_at=now,
                    )
                )
            elif status == CaseWorkflowStatus.BANK_REVIEW_COMPLETED:
                add_workflow_action(
                    WorkflowActionItem(
                        id=f"wf-{case.id}-done-1",
                        case_id=case.id,
                        actor_user_id="user-bank-1",
                        actor_name="Priya Rao (Bank Nodal Reviewer)",
                        actor_role=UserRole.BANK_REVIEWER,
                        action_type="complete_review",
                        visibility=WorkflowVisibility.MERCHANT_VISIBLE,
                        message=(
                            "Bank review completed: hold matches the disputed amount (₹2,000); "
                            "review report PDF is available."
                        ),
                        new_status=CaseWorkflowStatus.BANK_REVIEW_COMPLETED,
                        created_at=now,
                    )
                )

        seeded_ids.append(case.id)

    return seeded_ids
