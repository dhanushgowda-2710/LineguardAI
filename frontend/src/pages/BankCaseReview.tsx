import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  analyzeCase,
  bankReviewAction,
  downloadPdf,
  getAnalysis,
  getCase,
  getWorkflowActions,
  setActiveCaseId,
  uploadBankStatement,
} from "../api";
import { AiQuickSummaryCard } from "../components/AiVerificationBadge";
import { ResultsStep } from "../components/ResultsStep";
import { SendIcon } from "../components/Icons";
import { StatusChip } from "../components/StatusChip";
import type { AnalysisResult, Case, WorkflowActionItem } from "../types";
import {
  getOpenSupportTicketForCase,
  resolveSupportTicket,
} from "../utils/aiDocVerifier";
import {
  cleanDisplayLabel,
  formatNoticeType,
  formatSourceTrust,
  formatWorkflowStatus,
  workflowStatusBadgeClasses,
} from "../utils/display";
import { formatInr } from "../utils/money";

export function BankCaseReview() {
  const { id } = useParams();
  const [caseData, setCaseData] = useState<Case | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [actions, setActions] = useState<WorkflowActionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [, setTicketTick] = useState(0);

  const [actionType, setActionType] = useState<
    "request_docs" | "internal_remark" | "complete_review"
  >("internal_remark");
  const [message, setMessage] = useState("");
  const [department, setDepartment] = useState("Cyber Crime Investigation Cell");
  const [escalateNote, setEscalateNote] = useState(
    "Evidence package compiled and reviewed; escalating to Investigating Officer."
  );
  const [escalating, setEscalating] = useState(false);
  const [submittingAction, setSubmittingAction] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [bankCsvFile, setBankCsvFile] = useState<File | null>(null);
  const [amountUnit, setAmountUnit] = useState<"paise" | "rupees">("rupees");
  const [uploadingBankStmt, setUploadingBankStmt] = useState(false);

  async function refreshAll(caseId: string) {
    const loaded = await getCase(caseId);
    setCaseData(loaded);
    setActiveCaseId(loaded.id);
    const wf = await getWorkflowActions(caseId);
    setActions(wf);
    if (loaded.has_analysis) {
      setAnalysis(await getAnalysis(caseId));
    } else {
      const ran = await analyzeCase(caseId);
      setAnalysis(ran);
    }
  }

  useEffect(() => {
    if (!id) return;
    let active = true;
    setLoading(true);
    setError(null);
    refreshAll(id)
      .catch((err: Error) => {
        if (active) setError(err.message || "Could not load case for bank review.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  async function handleBankAction(e: React.FormEvent) {
    e.preventDefault();
    if (!id || !message.trim()) {
      setActionError("Enter a clear message or remark before submitting.");
      return;
    }
    setSubmittingAction(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await bankReviewAction(id, {
        action: actionType,
        message: message.trim(),
      });
      setMessage("");
      await refreshAll(id);
      setActionSuccess("Bank review action recorded and audited.");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not record action.");
    } finally {
      setSubmittingAction(false);
    }
  }

  async function handleEscalateToOfficer(e: React.FormEvent) {
    e.preventDefault();
    if (!id) return;
    setEscalating(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await bankReviewAction(id, {
        action: "forward_to_officer",
        message:
          escalateNote.trim() ||
          "Evidence package compiled and reviewed; escalating to Investigating Officer.",
        department: department.trim() || "Cyber Crime Investigation Cell",
      });
      await refreshAll(id);
      setActionSuccess(
        "Submitted to Further Officer. Case is now visible in the Investigating Officer queue."
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not escalate case.");
    } finally {
      setEscalating(false);
    }
  }

  async function handleUploadBankStatement(e: React.FormEvent) {
    e.preventDefault();
    if (!id || !bankCsvFile) return;
    setUploadingBankStmt(true);
    setActionError(null);
    try {
      await uploadBankStatement(
        id,
        bankCsvFile,
        caseData?.assigned_bank || "",
        amountUnit
      );
      setBankCsvFile(null);
      await refreshAll(id);
      setActionSuccess("Bank-verified statement uploaded and checks updated.");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Bank statement upload failed.");
    } finally {
      setUploadingBankStmt(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-sm">
        Loading bank review workspace...
      </div>
    );
  }

  if (error || !caseData) {
    return (
      <div className="space-y-4">
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          {error ?? "Case unavailable."}
        </div>
        <Link to="/bank" className="inline-block rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800">
          Back to Bank Queue
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-6 py-4 shadow-sm">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
            <span className="text-indigo-700">Bank Reviewer Workspace</span>
            <span>·</span>
            <span className="font-mono">{caseData.id}</span>
            <span>·</span>
            <span
              className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold normal-case ${workflowStatusBadgeClasses(caseData.status)}`}
            >
              {formatWorkflowStatus(caseData.status)}
            </span>
          </div>
          <h1 className="mt-1 text-xl font-bold text-[#0F2942]">
            {cleanDisplayLabel(caseData.title)}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/report/${caseData.id}`}
            className="lg-btn-secondary px-4 py-2 text-xs"
          >
            Export Package &amp; Letters
          </Link>
          <button
            type="button"
            onClick={() =>
              downloadPdf(
                `/cases/${encodeURIComponent(caseData.id)}/report.pdf`,
                `lienguard_report_${caseData.id}.pdf`
              )
            }
            className="lg-btn-primary px-4 py-2 text-xs"
          >
            Download Report PDF
          </button>
          <Link
            to="/bank"
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            Back to Queue
          </Link>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-8">
          <AiQuickSummaryCard
            caseData={caseData}
            supportTicket={getOpenSupportTicketForCase(caseData.id)}
            onResolveTicket={(ticketId) => {
              resolveSupportTicket(ticketId);
              setTicketTick((n) => n + 1);
              setActionSuccess(`Support Ticket #${ticketId} marked as addressed.`);
            }}
          />

          <section className="lg-card p-5">
            <h2 className="text-base font-bold text-slate-900">
              Customer Uploads &amp; Bank-Side Transaction Record
            </h2>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Notice Summary
                </div>
                {caseData.notice ? (
                  <dl className="mt-2 space-y-1 text-slate-700">
                    <div>
                      <strong className="text-slate-900">Type:</strong>{" "}
                      {formatNoticeType(caseData.notice.type)}
                    </div>
                    <div>
                      <strong className="text-slate-900">Ref:</strong> {caseData.notice.reference_no}
                    </div>
                    <div>
                      <strong className="text-slate-900">Authority:</strong>{" "}
                      {cleanDisplayLabel(caseData.notice.authority)}
                    </div>
                    <div>
                      <strong className="text-slate-900">Held vs Disputed:</strong>{" "}
                      {formatInr(caseData.notice.held_amount)} vs{" "}
                      {formatInr(caseData.notice.disputed_amount)}
                    </div>
                  </dl>
                ) : (
                  <p className="mt-2 text-slate-600">No notice recorded.</p>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Statement &amp; Customer Supporting Docs
                </div>
                <div className="mt-2 space-y-1.5 text-slate-700">
                  <div>
                    <strong className="text-slate-900">Statement:</strong>{" "}
                    {caseData.statement
                      ? `${formatSourceTrust(caseData.statement.source_trust)} (${caseData.statement.rows.length} rows)`
                      : "None supplied"}
                  </div>
                  <div>
                    <strong className="text-slate-900">Supporting bills:</strong>{" "}
                    {caseData.supporting_docs.length}
                  </div>
                  {caseData.supporting_docs.map((doc) => (
                    <div
                      key={doc.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <span className="truncate font-medium text-slate-800">
                        {doc.filename || doc.id} ({formatInr(doc.amount)})
                      </span>
                      <StatusChip status="CLAIMED" />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <form
              onSubmit={handleUploadBankStatement}
              className="mt-4 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5"
            >
              <div className="flex-1 min-w-[200px]">
                <label htmlFor="bank-stmt-file" className="block text-xs font-semibold text-slate-800">
                  Upload Bank-Verified Statement CSV (marks source_trust = BANK_SIGNED_PDF_VALID)
                </label>
                <input
                  id="bank-stmt-file"
                  type="file"
                  accept=".csv"
                  onChange={(e) => setBankCsvFile(e.target.files?.[0] ?? null)}
                  className="mt-1 block w-full text-xs text-slate-700"
                />
              </div>
              <select
                aria-label="Bank CSV amount unit"
                value={amountUnit}
                onChange={(e) => setAmountUnit(e.target.value as "paise" | "rupees")}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="rupees">Rupees</option>
                <option value="paise">Paise</option>
              </select>
              <button
                type="submit"
                disabled={!bankCsvFile || uploadingBankStmt}
                className="cursor-pointer rounded-lg border border-slate-900 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-40"
              >
                {uploadingBankStmt ? "Uploading..." : "Attach Bank Record"}
              </button>
            </form>
          </section>

          {analysis && (
            <ResultsStep
              caseData={caseData}
              analysis={analysis}
              onBack={() => {}}
              onProceedToReport={() => {}}
              hideFooterNavigation
            />
          )}
        </div>

        <aside className="space-y-6 lg:col-span-4">
          <section className="rounded-2xl border border-blue-200 bg-gradient-to-b from-blue-50/60 to-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[#0F2942]">
                <SendIcon className="h-4 w-4 text-blue-600" />
                <h2 className="text-base font-bold">
                  Escalate to Investigating Officer
                </h2>
              </div>
              {(caseData.status === "FORWARDED_TO_OFFICER" ||
                caseData.status === "OFFICER_INFO_REQUESTED" ||
                caseData.status === "OFFICER_REVIEW_RECORDED") && (
                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                  Escalated
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Send this reviewed evidence package directly to the Investigating Officer queue.
            </p>

            <form onSubmit={handleEscalateToOfficer} className="mt-3.5 space-y-3">
              <div>
                <label htmlFor="forward-dept" className="block text-xs font-semibold text-slate-800">
                  Authority / Officer Unit
                </label>
                <input
                  id="forward-dept"
                  type="text"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="lg-input mt-1 text-sm"
                />
              </div>
              <div>
                <label htmlFor="escalate-note" className="block text-xs font-semibold text-slate-800">
                  Forwarding Summary
                </label>
                <textarea
                  id="escalate-note"
                  rows={2}
                  value={escalateNote}
                  onChange={(e) => setEscalateNote(e.target.value)}
                  className="lg-input mt-1 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={escalating}
                className="lg-btn-primary w-full py-2.5 text-sm"
              >
                <SendIcon className="h-4 w-4" />
                <span>
                  {escalating
                    ? "Submitting to Further Officer..."
                    : caseData.status === "FORWARDED_TO_OFFICER" ||
                        caseData.status === "OFFICER_REVIEW_RECORDED"
                      ? "Re-submit Update to Further Officer"
                      : "Submit to Further Officer"}
                </span>
              </button>
            </form>
          </section>

          <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm">
            <h2 className="text-base font-bold text-[#0F2942]">Bank Reviewer Actions</h2>
            <p className="mt-1 text-xs text-slate-600">
              All actions are logged in the tamper-evident SHA-256 audit chain. Internal remarks
              are never shown to the merchant.
            </p>

            <form onSubmit={handleBankAction} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="bank-action-select" className="block text-xs font-semibold text-slate-800">
                  Action
                </label>
                <select
                  id="bank-action-select"
                  value={actionType}
                  onChange={(e) =>
                    setActionType(
                      e.target.value as
                        | "request_docs"
                        | "internal_remark"
                        | "complete_review"
                    )
                  }
                  className="lg-input mt-1 text-sm"
                >
                  <option value="internal_remark">Add Internal Bank Remark (Bank/Officer only)</option>
                  <option value="request_docs">Request Additional Docs from Customer</option>
                  <option value="complete_review">Complete Evidence Review</option>
                </select>
              </div>

              <div>
                <label htmlFor="bank-action-msg" className="block text-xs font-semibold text-slate-800">
                  Remark / Request Details
                </label>
                <textarea
                  id="bank-action-msg"
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Enter review findings, missing document request, or summary..."
                  className="lg-input mt-1 text-sm"
                />
              </div>

              {actionError && (
                <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                  {actionError}
                </div>
              )}
              {actionSuccess && (
                <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-700">
                  {actionSuccess}
                </div>
              )}

              <button
                type="submit"
                disabled={submittingAction}
                className="lg-btn-secondary w-full border-blue-200 py-2.5 text-sm text-blue-700 hover:bg-blue-50"
              >
                {submittingAction ? "Saving..." : "Record Bank Action"}
              </button>
            </form>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-bold text-slate-900">Review Log &amp; Remarks</h2>
            {actions.length === 0 ? (
              <p className="mt-2 text-xs text-slate-600">No review actions recorded yet.</p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {actions.map((act) => (
                  <li
                    key={act.id}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">{act.actor_name}</span>
                      <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                        {act.visibility === "BANK_INTERNAL" ? "INTERNAL" : act.action_type}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-700">{act.message}</p>
                    <div className="mt-1 text-[11px] text-slate-500">{act.created_at}</div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
