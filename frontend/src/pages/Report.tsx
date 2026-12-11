import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { downloadPdf, getAnalysis, getAudit, getCase, getWorkflowActions } from "../api";
import { StepProgressBar } from "../components/StepProgressBar";
import type { AnalysisResult, AuditEvent, Case, UserRole, WorkflowActionItem } from "../types";
import { cleanDisplayLabel, formatWorkflowStatus } from "../utils/display";
import { formatInr } from "../utils/money";

export function Report({ userRole }: { userRole?: UserRole }) {
  const { id } = useParams();
  const navigate = useNavigate();

  const isMerchant = userRole === "MERCHANT";
  const [caseData, setCaseData] = useState<Case | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [auditHead, setAuditHead] = useState<AuditEvent | null>(null);
  const [workflowActions, setWorkflowActions] = useState<WorkflowActionItem[]>([]);
  const [loading, setLoading] = useState(Boolean(id));
  const [error, setError] = useState<string | null>(null);

  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([
      getCase(id),
      isMerchant ? Promise.resolve(null) : getAnalysis(id).catch(() => null),
      isMerchant ? Promise.resolve([] as AuditEvent[]) : getAudit(id).catch(() => [] as AuditEvent[]),
      getWorkflowActions(id).catch(() => [] as WorkflowActionItem[]),
    ])
      .then(([loadedCase, loadedAnalysis, auditEvents, actions]) => {
        if (!active) return;
        setCaseData(loadedCase);
        setAnalysis(loadedAnalysis);
        setAuditHead(auditEvents.length > 0 ? auditEvents[auditEvents.length - 1] : null);
        setWorkflowActions(actions);
      })
      .catch((err: Error) => {
        if (active) setError(err.message || "Could not load report data.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, isMerchant]);

  async function handleDownload(key: string, path: string, filename: string) {
    setDownloadingKey(key);
    setDownloadError(null);
    try {
      await downloadPdf(path, filename);
      if (id && !isMerchant) {
        const updatedAudit = await getAudit(id).catch(() => null);
        if (updatedAudit && updatedAudit.length > 0) {
          setAuditHead(updatedAudit[updatedAudit.length - 1]);
        }
      }
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : "Could not download PDF.");
    } finally {
      setDownloadingKey(null);
    }
  }

  if (!id) {
    return (
      <div className="space-y-6">
        <StepProgressBar currentStep={6} maxReachableStep={1} />
        <section className="lg-card p-6">
          <h1 className="text-xl font-bold text-[#0F2942]">Case Review Package &amp; Letters</h1>
          <p className="mt-2 text-base text-slate-700">
            Create or select a case folder first to download your organized report and draft request
            letters.
          </p>
          <Link
            to="/"
            className="lg-btn-primary mt-4 px-5 py-2.5 text-base"
          >
            Go to Create Folder
          </Link>
        </section>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-base text-slate-600 shadow-sm">
        Loading review package for {id}...
      </div>
    );
  }

  if (error || !caseData) {
    return (
      <div className="space-y-4">
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-base text-rose-900"
        >
          {error ?? "Case not found."}
        </div>
        <Link
          to="/"
          className="inline-block rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800"
        >
          Back to Case Intake
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {isMerchant && (
        <StepProgressBar
          currentStep={6}
          maxReachableStep={6}
          onSelectStep={(step) => {
            if (step === 1) navigate("/merchant/new");
            else if (step <= 5) navigate(`/case/${id}?step=${step}`);
          }}
        />
      )}

      <section className="lg-card p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-blue-700">
              Step 6 · Ready-to-Download Package &amp; Letters
            </div>
            <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-[#0F2942]">
              {cleanDisplayLabel(caseData.title)}
            </h1>
          </div>
          <div className="text-right font-mono text-xs text-slate-500">
            <div>{caseData.id}</div>
            {caseData.account_last4 && <div>Account XXXX{caseData.account_last4}</div>}
          </div>
        </div>

        {isMerchant ? (
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Case Workflow Status
              </div>
              <div className="mt-1.5 text-base font-semibold text-slate-900">
                {formatWorkflowStatus(caseData.status)}
              </div>
              <div className="mt-1 text-xs text-slate-600">
                Assigned Bank: {caseData.assigned_bank || "Pending assignment"}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Official Updates Shared
              </div>
              <div className="mt-1.5 text-base font-semibold text-slate-900">
                {workflowActions.length} update(s) recorded
              </div>
              <div className="mt-1 text-xs text-slate-600">
                {workflowActions.length > 0
                  ? workflowActions[workflowActions.length - 1].message
                  : "Review status and official notices appear here."}
              </div>
            </div>
          </div>
        ) : analysis ? (
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Hold Check Summary
              </div>
              <div className="mt-1.5 text-base font-semibold text-slate-900">
                {analysis.hold_check.summary}
              </div>
              <div className="mt-2 text-sm text-slate-700">
                Held: {formatInr(analysis.hold_check.held_amount)} · Disputed:{" "}
                {formatInr(analysis.hold_check.disputed_total)}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Cryptographic Integrity Seal
              </div>
              <div className="mt-1.5 text-xs text-slate-700">
                Analysis SHA-256:{" "}
                <span className="font-mono text-slate-900">
                  {analysis.analysis_sha256.slice(0, 24)}...
                </span>
              </div>
              <div className="mt-1 text-xs text-slate-700">
                Audit Head Hash:{" "}
                <span className="font-mono text-slate-900">
                  {auditHead ? `${auditHead.hash.slice(0, 24)}...` : "None"}
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            Deterministic checks have not been run yet. Downloading a PDF will automatically run
            checks first.
          </div>
        )}

        <div className="mt-6 space-y-3">
          <h2 className="text-lg font-bold text-slate-900">Exportable Documents (PDF)</h2>
          <p className="text-sm text-slate-600">
            Each download generates a SHA-256 sealed PDF and records a{" "}
            <span className="font-mono text-xs">REPORT_GENERATED</span> event in the case audit
            chain. Both letters are marked <span className="font-semibold">DRAFT</span> and use
            request wording only.
          </p>

          {downloadError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
            >
              {downloadError}
            </div>
          )}

          <div className="grid gap-3 md:grid-cols-3">
            <button
              type="button"
              disabled={downloadingKey !== null}
              onClick={() =>
                handleDownload(
                  "report",
                  `/cases/${encodeURIComponent(id)}/report.pdf`,
                  `lienguard_report_${id}.pdf`
                )
              }
              className="cursor-pointer rounded-xl border border-blue-600 bg-blue-600 px-4 py-3.5 text-left text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <div>
                {downloadingKey === "report" ? "Generating PDF..." : "Download Review Report PDF"}
              </div>
              <div className="mt-1 text-xs font-normal text-blue-100">
                12-section evidence summary &amp; integrity hashes
              </div>
            </button>

            <button
              type="button"
              disabled={downloadingKey !== null}
              onClick={() =>
                handleDownload(
                  "hold_details",
                  `/cases/${encodeURIComponent(id)}/letters/hold_details.pdf`,
                  `lienguard_letter_hold_details_${id}.pdf`
                )
              }
              className="cursor-pointer rounded-xl border border-slate-300 bg-white px-4 py-3.5 text-left text-sm font-semibold text-slate-900 shadow-xs transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <div>
                {downloadingKey === "hold_details"
                  ? "Generating PDF..."
                  : "Draft Letter A: Request Hold Details"}
              </div>
              <div className="mt-1 text-xs font-normal text-slate-500">
                DRAFT — To Bank Nodal Officer
              </div>
            </button>

            <button
              type="button"
              disabled={downloadingKey !== null}
              onClick={() =>
                handleDownload(
                  "hold_review",
                  `/cases/${encodeURIComponent(id)}/letters/hold_review.pdf`,
                  `lienguard_letter_hold_review_${id}.pdf`
                )
              }
              className="cursor-pointer rounded-xl border border-slate-300 bg-white px-4 py-3.5 text-left text-sm font-semibold text-slate-900 shadow-xs transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <div>
                {downloadingKey === "hold_review"
                  ? "Generating PDF..."
                  : "Draft Letter B: Request Hold Review"}
              </div>
              <div className="mt-1 text-xs font-normal text-slate-500">
                DRAFT — Includes verified, conflicting &amp; unverified facts
              </div>
            </button>
          </div>
        </div>
      </section>

      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => {
            if (userRole === "BANK_REVIEWER") navigate(`/bank/cases/${id}`);
            else if (userRole === "INVESTIGATING_OFFICER") navigate(`/officer/cases/${id}`);
            else navigate(`/case/${id}?step=5`);
          }}
          className="lg-btn-secondary px-5 py-2.5 text-sm"
        >
          {userRole === "BANK_REVIEWER"
            ? "Back to Bank Review"
            : userRole === "INVESTIGATING_OFFICER"
              ? "Back to Officer Case View"
              : "Back to Case Status"}
        </button>
        <Link
          to={
            userRole === "BANK_REVIEWER"
              ? "/bank"
              : userRole === "INVESTIGATING_OFFICER"
                ? "/officer"
                : "/merchant"
          }
          className="lg-btn-primary px-5 py-2.5 text-sm"
        >
          {userRole === "BANK_REVIEWER"
            ? "Bank Review Queue"
            : userRole === "INVESTIGATING_OFFICER"
              ? "Forwarded Cases"
              : "Return to Present Case"}
        </Link>
      </div>
    </div>
  );
}
