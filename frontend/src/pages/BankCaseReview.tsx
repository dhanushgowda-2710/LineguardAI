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
import {
  AiQuickSummaryCard,
  AiVerificationBadge,
  ManualVerificationStatusBadge,
} from "../components/AiVerificationBadge";
import { ResultsStep } from "../components/ResultsStep";
import { SendIcon, ShieldCheckIcon } from "../components/Icons";
import { useLanguage } from "../i18n/translations";
import type { AnalysisResult, Case, UserAccount, WorkflowActionItem } from "../types";
import {
  computeCaseAiSummary,
  getManualVerification,
  getOpenSupportTicketForCase,
  resolveSupportTicket,
  saveManualVerification,
} from "../utils/aiDocVerifier";
import {
  cleanDisplayLabel,
  formatReadableDateTime,
  formatRoleName,
  formatWorkflowActionLabel,
  formatWorkflowStatus,
  workflowStatusBadgeClasses,
} from "../utils/display";

export function BankCaseReview({ user }: { user?: UserAccount }) {
  const { id } = useParams();
  const { t } = useLanguage();
  const [caseData, setCaseData] = useState<Case | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [actions, setActions] = useState<WorkflowActionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [, setTicketTick] = useState(0);
  const [manualNote, setManualNote] = useState("");
  const [manualBusy, setManualBusy] = useState(false);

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

  async function handleManualVerification(decision: "MANUALLY_VERIFIED" | "MANUAL_FLAGGED") {
    if (!id) return;
    setManualBusy(true);
    setActionError(null);
    setActionSuccess(null);
    const reviewerName = cleanDisplayLabel(user?.display_name) || "Bank Officer";
    const now = new Date().toISOString();
    const noteText = manualNote.trim();
    try {
      saveManualVerification(id, {
        status: decision,
        reviewerName,
        reviewedAt: now,
        note: noteText || undefined,
      });
      setTicketTick((n) => n + 1);

      if (decision === "MANUALLY_VERIFIED") {
        await bankReviewAction(id, {
          action: "internal_remark",
          message: `Manually Verified by Bank Officer (${reviewerName})${noteText ? `: ${noteText}` : "."}`,
        });
        setActionSuccess(`Manually Verified by Bank Officer (${reviewerName}) and logged.`);
      } else {
        await bankReviewAction(id, {
          action: "request_docs",
          message: `Manual Check Failed — Re-upload Requested by ${reviewerName}${
            noteText
              ? `: ${noteText}`
              : ": Please upload a clearer photo or PDF copy of your notice and supporting bill."
          }`,
        });
        setActionSuccess(`Flagged as unclear; re-upload requested from customer.`);
      }
      setManualNote("");
      await refreshAll(id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not save manual verification.");
    } finally {
      setManualBusy(false);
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
    <div className="space-y-4">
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
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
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
            className="cursor-pointer rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            Download Report PDF
          </button>
          <Link
            to="/bank"
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            Back to Queue
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          <AiQuickSummaryCard
            caseData={caseData}
            supportTicket={getOpenSupportTicketForCase(caseData.id)}
            onResolveTicket={(ticketId) => {
              resolveSupportTicket(ticketId);
              setTicketTick((n) => n + 1);
              setActionSuccess(`Support Ticket #${ticketId} marked as addressed.`);
            }}
          />

          {(() => {
            const aiSummary = computeCaseAiSummary(caseData);
            const manualRec = getManualVerification(caseData.id);
            return (
              <section
                aria-label="Manual Document Verification"
                className="lg-card border-slate-300 p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
                  <div className="flex items-center gap-2">
                    <ShieldCheckIcon className="h-5 w-5 text-[#0F2942]" />
                    <h2 className="text-base font-bold text-[#0F2942]">
                      {t("ai.manualSectionTitle")}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                      <span>AI:</span>
                      <AiVerificationBadge
                        stage={aiSummary.overallStage}
                        confidence={aiSummary.overallConfidence}
                      />
                    </span>
                    <ManualVerificationStatusBadge record={manualRec} />
                  </div>
                </div>

                {manualRec && (
                  <div className="mt-3 rounded-xl border border-slate-200 bg-[#F4F6F9] px-3.5 py-2.5 text-xs text-slate-700">
                    <span className="font-bold text-[#0F2942]">{manualRec.reviewerName}</span> ·{" "}
                    <span>{new Date(manualRec.reviewedAt).toLocaleString()}</span>
                    {manualRec.note && <span className="ml-2 text-slate-800">— {manualRec.note}</span>}
                  </div>
                )}

                <div className="mt-3.5 flex flex-wrap items-center gap-3">
                  <input
                    type="text"
                    value={manualNote}
                    onChange={(e) => setManualNote(e.target.value)}
                    placeholder="Optional manual check note (e.g. Verified original invoice PDF)..."
                    className="lg-input min-h-[42px] flex-1 py-2 text-sm"
                  />
                  <button
                    type="button"
                    disabled={manualBusy}
                    onClick={() => void handleManualVerification("MANUALLY_VERIFIED")}
                    className="min-h-[42px] cursor-pointer rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {t("ai.manualVerifyBtn")}
                  </button>
                  <button
                    type="button"
                    disabled={manualBusy}
                    onClick={() => void handleManualVerification("MANUAL_FLAGGED")}
                    className="min-h-[42px] cursor-pointer rounded-xl border-[1.5px] border-rose-300 bg-rose-50 px-4 py-2 text-sm font-bold text-rose-800 transition hover:bg-rose-100 disabled:opacity-50"
                  >
                    {t("ai.manualFlagBtn")}
                  </button>
                </div>
              </section>
            );
          })()}

          {analysis && (
            <ResultsStep
              caseData={caseData}
              analysis={analysis}
              onBack={() => {}}
              onProceedToReport={() => {}}
              hideFooterNavigation
              defaultTab="summary"
              verificationSlot={
                <div className="space-y-5">
                  <form
                    onSubmit={handleUploadBankStatement}
                    className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
                  >
                    <div className="flex-1 min-w-[220px]">
                      <label htmlFor="bank-stmt-file" className="block text-xs font-semibold text-slate-800">
                        Upload Bank Statement CSV (Marks statement as Bank-Verified Official Record)
                      </label>
                      <input
                        id="bank-stmt-file"
                        type="file"
                        accept=".csv"
                        onChange={(e) => setBankCsvFile(e.target.files?.[0] ?? null)}
                        className="mt-1.5 block w-full text-xs text-slate-700"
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
                      className="cursor-pointer rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-40"
                    >
                      {uploadingBankStmt ? "Uploading..." : "Attach Bank Record"}
                    </button>
                  </form>

                  <div>
                    <h3 className="mb-2 text-sm font-bold text-[#0F2942]">
                      Review Log &amp; Remarks ({actions.length})
                    </h3>
                    {actions.length === 0 ? (
                      <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                        No review actions recorded yet.
                      </p>
                    ) : (
                      <ul className="space-y-2.5">
                        {actions.map((act) => (
                          <li
                            key={act.id}
                            className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-bold text-slate-900">
                                {cleanDisplayLabel(act.actor_name)} · {formatRoleName(act.actor_role)}
                              </span>
                              <span className="rounded bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                {act.visibility === "BANK_INTERNAL"
                                  ? "Internal Bank Note"
                                  : formatWorkflowActionLabel(act.action_type)}
                              </span>
                            </div>
                            <p className="mt-1 text-slate-700">{act.message}</p>
                            <div className="mt-1 text-[11px] text-slate-500">
                              {formatReadableDateTime(act.created_at)}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              }
            />
          )}
        </div>

        <aside className="space-y-4 lg:col-span-4">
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
                      <span className="font-bold text-slate-900">{cleanDisplayLabel(act.actor_name)}</span>
                      <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                        {act.visibility === "BANK_INTERNAL"
                          ? "Internal Bank Note"
                          : formatWorkflowActionLabel(act.action_type)}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-700">{act.message}</p>
                    <div className="mt-1 text-[11px] text-slate-500">
                      {formatReadableDateTime(act.created_at)}
                    </div>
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
