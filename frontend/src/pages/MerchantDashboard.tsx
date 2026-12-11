import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  downloadPdf,
  getActiveCaseId,
  getCase,
  getDemoScenarios,
  getWorkflowActions,
  listCases,
  loadDemoScenario,
  setActiveCaseId,
  submitCase,
} from "../api";
import type {
  Case,
  CaseSummaryItem,
  CaseWorkflowStatus,
  ScenarioSummary,
  UserAccount,
  WorkflowActionItem,
} from "../types";
import { BuildingBankIcon, CheckCircleIcon, DocumentTextIcon, UploadCloudIcon } from "../components/Icons";
import {
  cleanDisplayLabel,
  formatNoticeType,
  formatWorkflowStatus,
  workflowStatusBadgeClasses,
} from "../utils/display";
import { formatInr } from "../utils/money";

interface MerchantDashboardProps {
  user: UserAccount;
}

const TRACKER_STAGES = [
  { key: "draft", label: "1. Folder Ready", desc: "Notice & shop papers added" },
  { key: "submitted", label: "2. Sent to Bank", desc: "Received by your bank team" },
  { key: "bank_review", label: "3. Bank Checking", desc: "Bank checking notice & bills" },
  { key: "outcome", label: "4. Officer / Report", desc: "Official reply & letters ready" },
] as const;

function currentStageIndex(status: CaseWorkflowStatus): number {
  switch (status) {
    case "DRAFT":
      return 0;
    case "SUBMITTED":
      return 1;
    case "BANK_REVIEW":
    case "DOC_REQUESTED":
      return 2;
    case "BANK_REVIEW_COMPLETED":
    case "FORWARDED_TO_OFFICER":
    case "OFFICER_INFO_REQUESTED":
    case "OFFICER_REVIEW_RECORDED":
      return 3;
    default:
      return 0;
  }
}

export function MerchantDashboard({ user }: MerchantDashboardProps) {
  const [cases, setCases] = useState<CaseSummaryItem[]>([]);
  const [scenarios, setScenarios] = useState<ScenarioSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeCase, setActiveCase] = useState<Case | null>(null);
  const [actions, setActions] = useState<WorkflowActionItem[]>([]);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingCase, setLoadingCase] = useState(false);
  const [switchingScenario, setSwitchingScenario] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [downloadingReport, setDownloadingReport] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  async function refreshList(preferredId?: string | null) {
    setLoadingList(true);
    try {
      const [caseList, scenarioList] = await Promise.all([
        listCases(),
        getDemoScenarios().catch(() => [] as ScenarioSummary[]),
      ]);
      setCases(caseList);
      setScenarios(scenarioList);

      const stored = preferredId ?? getActiveCaseId();
      const match =
        (stored ? caseList.find((c) => c.id === stored) : undefined) ??
        caseList.find((c) => c.id === "demo-s1") ??
        caseList[0];

      if (match) {
        setSelectedId(match.id);
        setActiveCaseId(match.id);
      } else {
        setSelectedId(null);
        setActiveCaseId(null);
        setActiveCase(null);
        setActions([]);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your active case.");
    } finally {
      setLoadingList(false);
    }
  }

  useEffect(() => {
    refreshList();
  }, [user.id]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    setLoadingCase(true);
    Promise.all([getCase(selectedId), getWorkflowActions(selectedId).catch(() => [] as WorkflowActionItem[])])
      .then(([loaded, wf]) => {
        if (!active) return;
        setActiveCase(loaded);
        setActions(wf);
        setActiveCaseId(loaded.id);
      })
      .catch((err: Error) => {
        if (active) setError(err.message || "Could not load selected case.");
      })
      .finally(() => {
        if (active) setLoadingCase(false);
      });
    return () => {
      active = false;
    };
  }, [selectedId]);

  async function handleSelectExistingCase(caseId: string) {
    if (!caseId) return;
    setBannerMsg(null);
    setError(null);
    setSelectedId(caseId);
    setActiveCaseId(caseId);
  }

  async function handleSwitchScenario(scenarioId: string) {
    if (!scenarioId) return;
    setSwitchingScenario(true);
    setError(null);
    setBannerMsg(null);
    try {
      const existing =
        cases.find((c) => c.id === `demo-${scenarioId.toLowerCase()}`) ??
        cases.find((c) => c.scenario_id?.toUpperCase() === scenarioId.toUpperCase());

      if (existing) {
        setSelectedId(existing.id);
        setActiveCaseId(existing.id);
        setBannerMsg(`Switched active view to test case ${scenarioId}.`);
      } else {
        const created = await loadDemoScenario(scenarioId, true);
        await refreshList(created.id);
        setBannerMsg(`Switched active view to case profile ${scenarioId}.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not switch test scenario.");
    } finally {
      setSwitchingScenario(false);
    }
  }

  async function handleSubmitToBank() {
    if (!activeCase) return;
    setSubmitting(true);
    setError(null);
    setBannerMsg(null);
    try {
      const updated = await submitCase(activeCase.id);
      setActiveCase(updated);
      const [refreshedList, refreshedWf] = await Promise.all([
        listCases(),
        getWorkflowActions(updated.id).catch(() => actions),
      ]);
      setCases(refreshedList);
      setActions(refreshedWf);
      setBannerMsg(
        `Submitted ${updated.id} to ${cleanDisplayLabel(updated.assigned_bank) || "the bank"} for review.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit active case.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDownloadReport() {
    if (!activeCase) return;
    setDownloadingReport(true);
    setError(null);
    try {
      await downloadPdf(
        `/cases/${encodeURIComponent(activeCase.id)}/report.pdf`,
        `lienguard_report_${activeCase.id}.pdf`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not download review report.");
    } finally {
      setDownloadingReport(false);
    }
  }

  const activeScenarioKey = activeCase?.scenario_id ?? "";
  const stageIdx = activeCase ? currentStageIndex(activeCase.status) : 0;
  const docRequests = actions.filter(
    (a) =>
      a.action_type === "request_docs" ||
      a.action_type === "request_info" ||
      a.new_status === "DOC_REQUESTED" ||
      a.new_status === "OFFICER_INFO_REQUESTED"
  );
  const canSubmit =
    Boolean(activeCase?.notice) &&
    (activeCase?.status === "DRAFT" ||
      activeCase?.status === "DOC_REQUESTED" ||
      activeCase?.status === "OFFICER_INFO_REQUESTED");

  return (
    <div className="space-y-6">
      <section className="lg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-blue-700">
              My Account · {cleanDisplayLabel(user.display_name)}
            </div>
            <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-[#0F2942]">
              Present Case Tracker
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {cases.length > 0 && (
              <div>
                <label htmlFor="active-case-select" className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                  Switch Saved Case
                </label>
                <select
                  id="active-case-select"
                  value={selectedId ?? ""}
                  onChange={(e) => handleSelectExistingCase(e.target.value)}
                  className="lg-input mt-1 max-w-[240px] py-2 text-sm font-semibold"
                >
                  {cases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.scenario_id ? `[${c.scenario_id}] ` : ""}
                      {cleanDisplayLabel(c.title)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {scenarios.length > 0 && (
              <div>
                <label htmlFor="switch-scenario-select" className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                  Switch Case Profile (S1–S8)
                </label>
                <select
                  id="switch-scenario-select"
                  disabled={switchingScenario}
                  value={activeScenarioKey}
                  onChange={(e) => handleSwitchScenario(e.target.value)}
                  className="lg-input mt-1 max-w-[260px] bg-slate-50 py-2 text-sm font-semibold disabled:opacity-50"
                >
                  <option value="" disabled>
                    Choose S1–S8 case profile...
                  </option>
                  {scenarios.map((sc) => (
                    <option key={sc.id} value={sc.id}>
                      {sc.id}: {cleanDisplayLabel(sc.title)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="pt-5">
              <Link
                to="/merchant/new"
                className="lg-btn-primary px-5 py-2.5 text-sm"
              >
                + New Case
              </Link>
            </div>
          </div>
        </div>
      </section>

      {error && (
        <div role="alert" className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-base text-rose-800">
          {error}
        </div>
      )}

      {bannerMsg && (
        <div role="status" className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-base font-semibold text-emerald-800">
          {bannerMsg}
        </div>
      )}

      {loadingList || loadingCase || switchingScenario ? (
        <div className="lg-card p-6 text-base text-slate-700">
          Loading your active case details...
        </div>
      ) : !activeCase ? (
        <section className="lg-card p-6">
          <h2 className="text-lg font-bold text-[#0F2942]">No Active Case Selected</h2>
          <p className="mt-1 text-base text-slate-700">
            Create a new case folder or select any case profile above to track your progress.
          </p>
          <Link
            to="/merchant/new"
            className="mt-4 inline-block rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            + Create New Case
          </Link>
        </section>
      ) : (
        <>
          <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  {activeCase.scenario_id && (
                    <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-bold text-blue-700">
                      Case Profile {activeCase.scenario_id}
                    </span>
                  )}
                  <span
                    className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${workflowStatusBadgeClasses(activeCase.status)}`}
                  >
                    {formatWorkflowStatus(activeCase.status)}
                  </span>
                </div>
                <h2 className="mt-1.5 text-2xl font-bold tracking-tight text-[#0F2942]">
                  {cleanDisplayLabel(activeCase.title)}
                </h2>
              </div>

              <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Case Ref
                  </dt>
                  <dd className="font-mono text-xs font-medium text-slate-800">{activeCase.id}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Assigned Bank
                  </dt>
                  <dd className="text-xs font-semibold text-slate-800">
                    {cleanDisplayLabel(activeCase.assigned_bank) || "Not assigned"}
                  </dd>
                </div>
                {activeCase.account_last4 && (
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Account
                    </dt>
                    <dd className="font-mono text-xs font-medium text-slate-800">
                      XXXX{activeCase.account_last4}
                    </dd>
                  </div>
                )}
                {activeCase.disputed_utr && (
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Disputed UTR
                    </dt>
                    <dd className="font-mono text-xs font-medium text-slate-800">
                      {activeCase.disputed_utr}
                    </dd>
                  </div>
                )}
                {activeCase.notice && (
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Held vs Disputed
                    </dt>
                    <dd className="text-xs font-semibold text-slate-900">
                      {formatInr(activeCase.notice.held_amount)} /{" "}
                      {formatInr(activeCase.notice.disputed_amount)}
                    </dd>
                  </div>
                )}
              </dl>
            </div>

            <div className="mt-5">
              <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
                Case Lifecycle Progress
              </div>
              <ol className="grid gap-3 sm:grid-cols-4">
                {TRACKER_STAGES.map((stage, idx) => {
                  const isDone = idx < stageIdx;
                  const isCurrent = idx === stageIdx;
                  return (
                    <li
                      key={stage.key}
                      className={`rounded-xl border p-3.5 transition ${
                        isCurrent
                          ? "border-blue-300 bg-blue-50 text-[#0F2942] ring-2 ring-blue-500/20 shadow-xs"
                          : isDone
                            ? "border-emerald-200 bg-emerald-50/70 text-emerald-900"
                            : "border-slate-200 bg-slate-50/70 text-slate-500"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-bold">
                        {isDone && <CheckCircleIcon className="h-4 w-4 shrink-0 text-emerald-600" />}
                        <span>{stage.label}</span>
                      </div>
                      <div
                        className={`mt-1 text-xs ${
                          isCurrent
                            ? "text-blue-700"
                            : isDone
                              ? "text-emerald-700"
                              : "text-slate-500"
                        }`}
                      >
                        {stage.desc}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-5">
              {canSubmit && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSubmitToBank}
                  className="lg-btn-primary px-5 py-2.5 text-sm"
                >
                  {submitting
                    ? "Submitting..."
                    : activeCase.status === "DRAFT"
                      ? `Submit Present Case to ${cleanDisplayLabel(activeCase.assigned_bank) || "Bank"}`
                      : "Re-submit Updated Case"}
                </button>
              )}

              <Link
                to={`/case/${activeCase.id}?step=2`}
                className="lg-btn-secondary px-4 py-2.5 text-sm"
              >
                Edit Notice &amp; Uploads
              </Link>

              <Link
                to={`/report/${activeCase.id}`}
                className="lg-btn-secondary px-4 py-2.5 text-sm"
              >
                Open Draft Letters &amp; Report
              </Link>

              <button
                type="button"
                disabled={downloadingReport}
                onClick={handleDownloadReport}
                className="lg-btn-secondary px-4 py-2.5 text-sm"
              >
                {downloadingReport ? "Generating PDF..." : "Download Review Report PDF"}
              </button>
            </div>
          </section>

          {(activeCase.status === "DOC_REQUESTED" ||
            activeCase.status === "OFFICER_INFO_REQUESTED") && (
            <section
              aria-label="Additional document request"
              className="rounded-2xl border border-amber-300 bg-amber-50 p-5 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-amber-900">
                    Action Requested on This Case
                  </div>
                  <p className="mt-1 text-sm font-medium text-amber-950">
                    {docRequests[docRequests.length - 1]?.message ||
                      "Additional clarification or supporting documents have been requested."}
                  </p>
                </div>
                <Link
                  to={`/case/${activeCase.id}?step=4`}
                  className="rounded-xl bg-amber-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-amber-800"
                >
                  Upload Requested Document
                </Link>
              </div>
            </section>
          )}

          <div className="grid gap-4 md:grid-cols-3">
            <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700">
                <DocumentTextIcon className="h-4 w-4" />
                <span>1. Freeze / Lien Notice</span>
              </div>
              {activeCase.notice ? (
                <div className="mt-2.5 space-y-1 text-sm text-slate-700">
                  <div className="font-bold text-[#0F2942]">
                    {formatNoticeType(activeCase.notice.type)} · {activeCase.notice.reference_no}
                  </div>
                  <div>Authority: {cleanDisplayLabel(activeCase.notice.authority)}</div>
                  <div>Held Amount: {formatInr(activeCase.notice.held_amount)}</div>
                </div>
              ) : (
                <p className="mt-2.5 text-sm text-amber-800">Notice details not yet confirmed.</p>
              )}
              <Link
                to={`/case/${activeCase.id}?step=2`}
                className="mt-4 inline-block text-xs font-semibold text-blue-600 hover:text-blue-800 hover:underline underline-offset-2"
              >
                {activeCase.notice ? "Review / Update Notice →" : "Enter Notice Details →"}
              </Link>
            </section>

            <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700">
                <BuildingBankIcon className="h-4 w-4" />
                <span>2. Your Statement CSV</span>
              </div>
              {activeCase.statement ? (
                <div className="mt-2.5 space-y-1 text-sm text-slate-700">
                  <div className="font-bold text-[#0F2942]">
                    {activeCase.statement.rows.length} transaction rows uploaded
                  </div>
                  <div>File: {activeCase.statement.filename || "Uploaded CSV"}</div>
                </div>
              ) : (
                <p className="mt-2.5 text-sm text-slate-600">
                  No personal CSV uploaded yet. Upload your statement CSV or let your bank reviewer
                  verify against bank records.
                </p>
              )}
              <Link
                to={`/case/${activeCase.id}?step=3`}
                className="mt-4 inline-block text-xs font-semibold text-blue-600 hover:text-blue-800 hover:underline underline-offset-2"
              >
                {activeCase.statement ? "View / Replace Statement CSV →" : "Upload Statement CSV →"}
              </Link>
            </section>

            <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700">
                <UploadCloudIcon className="h-4 w-4" />
                <span>3. Supporting Bills &amp; Proof</span>
              </div>
              <div className="mt-2.5 text-sm font-bold text-[#0F2942]">
                {activeCase.supporting_docs.length} document(s) attached
              </div>
              {activeCase.supporting_docs.length > 0 ? (
                <ul className="mt-2 space-y-1 text-xs text-slate-700">
                  {activeCase.supporting_docs.map((d) => (
                    <li key={d.id} className="truncate rounded-lg bg-slate-50 px-2.5 py-1.5">
                      {d.filename || d.invoice_no || d.id} ({formatInr(d.amount)})
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-slate-600">No invoices or bills uploaded yet.</p>
              )}
              <Link
                to={`/case/${activeCase.id}?step=4`}
                className="mt-4 inline-block text-xs font-semibold text-blue-600 hover:text-blue-800 hover:underline underline-offset-2"
              >
                Manage Supporting Documents →
              </Link>
            </section>
          </div>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h3 className="text-base font-bold text-slate-900">
              Official Updates &amp; Document Requests
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              Timeline of external updates for this case only. Internal bank review notes remain
              restricted to bank reviewers and investigating officers.
            </p>
            {actions.length === 0 ? (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                No external updates recorded yet on this case.
              </div>
            ) : (
              <ul className="mt-4 space-y-2.5">
                {actions.map((act) => (
                  <li
                    key={act.id}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {act.actor_name} · {act.action_type.replaceAll("_", " ")}
                      </span>
                      <span className="text-xs text-slate-500">{act.created_at}</span>
                    </div>
                    <p className="mt-1 text-slate-700">{act.message}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
