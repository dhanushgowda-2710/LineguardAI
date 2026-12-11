import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  analyzeCase,
  downloadPdf,
  getAnalysis,
  getCase,
  getWorkflowActions,
  officerAction,
  uploadOfficerDoc,
} from "../api";
import { AiQuickSummaryCard } from "../components/AiVerificationBadge";
import { ResultsStep } from "../components/ResultsStep";
import { StatusChip } from "../components/StatusChip";
import type { AnalysisResult, Case, WorkflowActionItem } from "../types";
import {
  getOpenSupportTicketForCase,
  resolveSupportTicket,
} from "../utils/aiDocVerifier";
import {
  cleanDisplayLabel,
  formatAuthorityName,
  formatNoticeType,
  formatReadableDateTime,
  formatRoleName,
  formatWorkflowStatus,
} from "../utils/display";
import { formatInr } from "../utils/money";

export function OfficerCaseView() {
  const { id } = useParams();
  const [caseData, setCaseData] = useState<Case | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [actions, setActions] = useState<WorkflowActionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [, setTicketTick] = useState(0);

  const [actionType, setActionType] = useState<"official_remark" | "request_info">("official_remark");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [docFile, setDocFile] = useState<File | null>(null);
  const [docNote, setDocNote] = useState("Official investigating officer instruction");
  const [uploadingDoc, setUploadingDoc] = useState(false);

  async function refreshAll(caseId: string) {
    const loaded = await getCase(caseId);
    setCaseData(loaded);
    setActions(await getWorkflowActions(caseId));
    if (loaded.has_analysis) {
      setAnalysis(await getAnalysis(caseId));
    } else {
      setAnalysis(await analyzeCase(caseId));
    }
  }

  useEffect(() => {
    if (!id) return;
    let active = true;
    setLoading(true);
    setError(null);
    refreshAll(id)
      .catch((err: Error) => {
        if (active) setError(err.message || "Could not open forwarded evidence package.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  async function handleOfficerSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!id || !message.trim()) {
      setActionError("Enter an official remark or information request.");
      return;
    }
    setSubmitting(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await officerAction(id, { action: actionType, message: message.trim() });
      setMessage("");
      await refreshAll(id);
      setActionSuccess("Official officer update recorded.");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not record update.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOfficerDocUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!id || !docFile) return;
    setUploadingDoc(true);
    setActionError(null);
    try {
      await uploadOfficerDoc(id, docFile, docNote.trim() || "Official instruction");
      setDocFile(null);
      await refreshAll(id);
      setActionSuccess("Official document attached to the case package.");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploadingDoc(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600 shadow-sm">
        Loading forwarded evidence package...
      </div>
    );
  }

  if (error || !caseData) {
    return (
      <div className="space-y-4">
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          {error ?? "Evidence package unavailable."}
        </div>
        <Link to="/officer" className="inline-block rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800">
          Back to Forwarded Cases
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-6 py-4 shadow-sm">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
            <span>Investigating Authority Package</span>
            <span>·</span>
            <span className="font-mono">{caseData.id}</span>
            <span>·</span>
            <span className="text-slate-800">{formatWorkflowStatus(caseData.status)}</span>
          </div>
          <h1 className="mt-0.5 text-xl font-bold text-slate-900">
            {cleanDisplayLabel(caseData.title)}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/report/${caseData.id}`}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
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
            Download Reconciliation Report PDF
          </button>
          <Link
            to="/officer"
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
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

          <section className="lg-card p-5">
            <h2 className="text-base font-bold text-slate-900">
              Forwarded Package Summary &amp; Bank Findings
            </h2>
            <div className="mt-3 grid gap-4 sm:grid-cols-2 text-sm">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Notice &amp; Hold Details
                </div>
                {caseData.notice ? (
                  <dl className="mt-2 space-y-1 text-slate-700">
                    <div>
                      <strong className="text-slate-900">Forwarding Bank:</strong>{" "}
                      {cleanDisplayLabel(caseData.assigned_bank || caseData.notice.bank)}
                    </div>
                    <div>
                      <strong className="text-slate-900">Authority:</strong>{" "}
                      {formatAuthorityName(caseData.notice.authority) || "—"}
                    </div>
                    <div>
                      <strong className="text-slate-900">Hold Type:</strong>{" "}
                      {formatNoticeType(caseData.notice.type)}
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

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Attached Documents ({caseData.supporting_docs.length})
                </div>
                <div className="mt-2 space-y-1.5">
                  {caseData.supporting_docs.length === 0 ? (
                    <p className="text-slate-600">No supporting documents attached.</p>
                  ) : (
                    caseData.supporting_docs.map((doc) => (
                      <div
                        key={doc.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <span className="truncate font-medium text-slate-800">
                          {doc.filename || doc.id}
                        </span>
                        <StatusChip
                          status={doc.source_trust === "USER_UPLOAD" ? "CLAIMED" : "VERIFIED"}
                        />
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </section>

          {analysis && (
            <ResultsStep
              caseData={caseData}
              analysis={analysis}
              onBack={() => {}}
              onProceedToReport={() => {}}
              hideFooterNavigation
              defaultTab="summary"
              workflowActions={actions}
            />
          )}
        </div>

        <aside className="space-y-4 lg:col-span-4">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-bold text-slate-900">Official Officer Actions</h2>
            <form onSubmit={handleOfficerSubmit} className="mt-4 space-y-3">
              <div>
                <label htmlFor="off-action" className="block text-xs font-semibold text-slate-800">
                  Action
                </label>
                <select
                  id="off-action"
                  value={actionType}
                  onChange={(e) =>
                    setActionType(e.target.value as "official_remark" | "request_info")
                  }
                  className="lg-input mt-1 text-sm"
                >
                  <option value="official_remark">Add Official Remark / Update</option>
                  <option value="request_info">Request Additional Information</option>
                </select>
              </div>
              <div>
                <label htmlFor="off-msg" className="block text-xs font-semibold text-slate-800">
                  Official Message
                </label>
                <textarea
                  id="off-msg"
                  rows={3}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Enter official remark, hold modification guidance, or info request..."
                  className="lg-input mt-1 text-sm"
                />
              </div>

              {actionError && (
                <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                  {actionError}
                </div>
              )}
              {actionSuccess && (
                <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                  {actionSuccess}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="lg-btn-primary w-full py-2.5 text-sm"
              >
                {submitting ? "Recording..." : "Submit Official Update"}
              </button>
            </form>

            <form
              onSubmit={handleOfficerDocUpload}
              className="mt-5 space-y-2.5 border-t border-slate-100 pt-4"
            >
              <label htmlFor="off-doc-file" className="block text-xs font-semibold text-slate-800">
                Upload Official Instruction / Document (PDF/PNG/JPG/CSV)
              </label>
              <input
                id="off-doc-file"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.csv"
                onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
                className="block w-full text-xs text-slate-700"
              />
              <input
                aria-label="Instruction note"
                type="text"
                value={docNote}
                onChange={(e) => setDocNote(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              />
              <button
                type="submit"
                disabled={!docFile || uploadingDoc}
                className="w-full cursor-pointer rounded-lg border border-slate-900 bg-white px-3 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-40"
              >
                {uploadingDoc ? "Uploading..." : "Attach Official Document"}
              </button>
            </form>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-bold text-slate-900">
              Bank Findings &amp; Official Timeline
            </h2>
            {actions.length === 0 ? (
              <p className="mt-2 text-xs text-slate-600">No workflow updates recorded yet.</p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {actions.map((act) => (
                  <li key={act.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">{cleanDisplayLabel(act.actor_name)}</span>
                      <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                        {formatRoleName(act.actor_role)}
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
