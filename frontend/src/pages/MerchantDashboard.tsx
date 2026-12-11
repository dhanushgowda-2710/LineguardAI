import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  downloadPdf,
  getActiveCaseId,
  getCase,
  getWorkflowActions,
  listCases,
  setActiveCaseId,
  submitCase,
} from "../api";
import type {
  Case,
  CaseSummaryItem,
  CaseWorkflowStatus,
  UserAccount,
  WorkflowActionItem,
} from "../types";
import { AiVerificationBadge } from "../components/AiVerificationBadge";
import { BuildingBankIcon, CheckCircleIcon, DocumentTextIcon, UploadCloudIcon } from "../components/Icons";
import { useLanguage, type TranslationKey } from "../i18n/translations";
import { computeCaseAiSummary } from "../utils/aiDocVerifier";
import {
  cleanDisplayLabel,
  formatAuthorityName,
  formatNoticeType,
  formatReadableDateTime,
  formatWorkflowActionLabel,
  formatWorkflowStatus,
  workflowStatusBadgeClasses,
} from "../utils/display";
import { formatInr } from "../utils/money";

interface MerchantDashboardProps {
  user: UserAccount;
}

const TRACKER_STAGES: ReadonlyArray<{
  key: string;
  labelKey: TranslationKey;
  descKey: TranslationKey;
}> = [
  { key: "draft", labelKey: "merchant.stage1.label", descKey: "merchant.stage1.desc" },
  { key: "submitted", labelKey: "merchant.stage2.label", descKey: "merchant.stage2.desc" },
  { key: "bank_review", labelKey: "merchant.stage3.label", descKey: "merchant.stage3.desc" },
  { key: "outcome", labelKey: "merchant.stage4.label", descKey: "merchant.stage4.desc" },
];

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
  const { t } = useLanguage();
  const [cases, setCases] = useState<CaseSummaryItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeCase, setActiveCase] = useState<Case | null>(null);
  const [actions, setActions] = useState<WorkflowActionItem[]>([]);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingCase, setLoadingCase] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [downloadingReport, setDownloadingReport] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  async function refreshList(preferredId?: string | null) {
    setLoadingList(true);
    try {
      const caseList = await listCases();
      setCases(caseList);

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

  const dedupedCases = useMemo(() => {
    const byTitle = new Map<string, CaseSummaryItem>();
    for (const c of cases) {
      const key = cleanDisplayLabel(c.title).toLowerCase() || c.id;
      const existing = byTitle.get(key);
      if (!existing || c.id === selectedId) {
        byTitle.set(key, c);
      }
    }
    return Array.from(byTitle.values());
  }, [cases, selectedId]);

  const aiSummary = useMemo(
    () => (activeCase ? computeCaseAiSummary(activeCase) : null),
    [activeCase]
  );

  const readiness = useMemo(() => {
    if (!activeCase || !aiSummary) {
      return { score: 0, nextHint: "" };
    }
    const noticeVerified = aiSummary.noticeResult?.stage === "AI_VERIFIED";
    const noticePts = noticeVerified ? 50 : activeCase.notice ? 25 : 0;

    const billVerified = aiSummary.docResults.some((d) => d.result.stage === "AI_VERIFIED");
    const billPts = billVerified ? 35 : activeCase.supporting_docs.length > 0 ? 20 : 0;

    const csvPts = activeCase.statement ? 15 : 0;
    const score = Math.min(100, noticePts + billPts + csvPts);

    let nextHint = t("merchant.readinessComplete");
    if (!noticeVerified) {
      nextHint = t("merchant.readinessNextNotice");
    } else if (!billVerified) {
      nextHint = t("merchant.readinessNextBill", { target: Math.min(100, 50 + 35 + csvPts) });
    } else if (!activeCase.statement) {
      nextHint = t("merchant.readinessNextCsv");
    }
    return { score, nextHint };
  }, [activeCase, aiSummary, t]);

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
  const missingBills = Boolean(activeCase && activeCase.supporting_docs.length === 0);

  return (
    <div className="space-y-4 pb-24">
      <section className="lg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-blue-700">
              {t("merchant.eyebrow")} · {cleanDisplayLabel(user.display_name)}
            </div>
            <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-[#0F2942]">
              {t("merchant.title")}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {dedupedCases.length > 0 && (
              <div>
                <label htmlFor="active-case-select" className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                  {t("merchant.switchSaved")}
                </label>
                <select
                  id="active-case-select"
                  value={selectedId ?? ""}
                  onChange={(e) => handleSelectExistingCase(e.target.value)}
                  className="lg-input mt-1 min-w-[280px] max-w-[440px] py-2 text-sm font-semibold sm:min-w-[340px]"
                >
                  {dedupedCases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {cleanDisplayLabel(c.title)}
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
                {t("merchant.newCaseBtn")}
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

      {loadingList || loadingCase ? (
        <div className="lg-card p-6 text-base text-slate-700">
          {t("merchant.loadingDetails")}
        </div>
      ) : !activeCase ? (
        <section className="lg-card p-6">
          <h2 className="text-lg font-bold text-[#0F2942]">{t("merchant.noActiveTitle")}</h2>
          <p className="mt-1 text-base text-slate-700">
            {t("merchant.noActiveDesc")}
          </p>
          <Link
            to="/merchant/new"
            className="mt-4 inline-block rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            {t("merchant.newCaseBtn")}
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
                      {t("merchant.caseProfile")} {activeCase.scenario_id}
                    </span>
                  )}
                  <span
                    className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${workflowStatusBadgeClasses(activeCase.status)}`}
                  >
                    {t(`status.${activeCase.status}` as TranslationKey) ||
                      formatWorkflowStatus(activeCase.status)}
                  </span>
                </div>
                <h2 className="mt-1.5 text-2xl font-bold tracking-tight text-[#0F2942]">
                  {cleanDisplayLabel(activeCase.title)}
                </h2>
              </div>

              <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    {t("merchant.caseRef")}
                  </dt>
                  <dd className="font-mono text-xs font-medium text-slate-800">{activeCase.id}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    {t("merchant.assignedBank")}
                  </dt>
                  <dd className="text-xs font-semibold text-slate-800">
                    {cleanDisplayLabel(activeCase.assigned_bank) || t("merchant.notAssigned")}
                  </dd>
                </div>
                {activeCase.account_last4 && (
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      {t("merchant.account")}
                    </dt>
                    <dd className="font-mono text-xs font-medium text-slate-800">
                      XXXX{activeCase.account_last4}
                    </dd>
                  </div>
                )}
                {activeCase.disputed_utr && (
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      {t("merchant.disputedUtr")}
                    </dt>
                    <dd className="font-mono text-xs font-medium text-slate-800">
                      {activeCase.disputed_utr}
                    </dd>
                  </div>
                )}
                {activeCase.notice && (
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      {t("merchant.heldVsDisputed")}
                    </dt>
                    <dd className="text-xs font-semibold text-slate-900">
                      {formatInr(activeCase.notice.held_amount)} /{" "}
                      {formatInr(activeCase.notice.disputed_amount)}
                    </dd>
                  </div>
                )}

                <div className="min-w-[220px]">
                  <dt className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <span>{t("merchant.readinessTitle")}</span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-bold normal-case ${
                        readiness.score >= 85
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : readiness.score >= 50
                            ? "border-blue-200 bg-blue-50 text-blue-700"
                            : "border-amber-200 bg-amber-50 text-amber-800"
                      }`}
                    >
                      {readiness.score}%
                    </span>
                  </dt>
                  <dd className="mt-1.5 space-y-1">
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          readiness.score >= 85
                            ? "bg-emerald-600"
                            : readiness.score >= 50
                              ? "bg-blue-600"
                              : "bg-amber-500"
                        }`}
                        style={{ width: `${Math.max(8, readiness.score)}%` }}
                      />
                    </div>
                    <p className="text-[11px] font-medium text-slate-600">{readiness.nextHint}</p>
                  </dd>
                </div>
              </dl>
            </div>

            <div className="mt-5">
              <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
                {t("merchant.lifecycleTitle")}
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
                        <span>{t(stage.labelKey)}</span>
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
                        {t(stage.descKey)}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-5">
              {missingBills ? (
                <Link
                  to={`/case/${activeCase.id}?step=4`}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-blue-700"
                >
                  {t("merchant.uploadBillsCta")}
                </Link>
              ) : canSubmit ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSubmitToBank}
                  className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
                >
                  {submitting
                    ? t("merchant.submitting")
                    : activeCase.status === "DRAFT"
                      ? t("merchant.submitTo", {
                          bank: cleanDisplayLabel(activeCase.assigned_bank) || "Bank",
                        })
                      : t("merchant.resubmit")}
                </button>
              ) : (
                <Link
                  to={`/case/${activeCase.id}?step=2`}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-blue-700"
                >
                  {t("merchant.editNoticeUploads")}
                </Link>
              )}

              {missingBills && canSubmit && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSubmitToBank}
                  className="lg-btn-secondary px-4 py-2.5 text-sm"
                >
                  {submitting
                    ? t("merchant.submitting")
                    : activeCase.status === "DRAFT"
                      ? t("merchant.submitTo", {
                          bank: cleanDisplayLabel(activeCase.assigned_bank) || "Bank",
                        })
                      : t("merchant.resubmit")}
                </button>
              )}

              {(missingBills || canSubmit) && (
                <Link
                  to={`/case/${activeCase.id}?step=2`}
                  className="lg-btn-secondary px-4 py-2.5 text-sm"
                >
                  {t("merchant.editNoticeUploads")}
                </Link>
              )}

              <Link
                to={`/report/${activeCase.id}`}
                className="lg-btn-secondary px-4 py-2.5 text-sm"
              >
                {t("merchant.openLettersReport")}
              </Link>

              <button
                type="button"
                disabled={downloadingReport}
                onClick={handleDownloadReport}
                className="lg-btn-secondary px-4 py-2.5 text-sm"
              >
                {downloadingReport ? t("report.generatingPdf") : t("merchant.dlReportPdf")}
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
                    {t("merchant.actionRequested")}
                  </div>
                  <p className="mt-1 text-sm font-medium text-amber-950">
                    {docRequests[docRequests.length - 1]?.message ||
                      t("merchant.actionDefault")}
                  </p>
                </div>
                <Link
                  to={`/case/${activeCase.id}?step=4`}
                  className="rounded-xl bg-amber-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-amber-800"
                >
                  {t("case.uploadReqDoc")}
                </Link>
              </div>
            </section>
          )}

          <div className="grid gap-4 md:grid-cols-3">
            <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-blue-700">
                  <DocumentTextIcon className="h-4 w-4 shrink-0" />
                  <span>{t("merchant.card1")}</span>
                </div>
                <AiVerificationBadge
                  compact
                  stage={aiSummary?.noticeResult?.stage ?? "NOT_VERIFIED"}
                  confidence={aiSummary?.noticeResult?.confidence ?? 25}
                />
              </div>
              {activeCase.notice ? (
                <div className="mt-2.5 space-y-1 text-sm text-slate-700">
                  <div className="font-bold text-[#0F2942]">
                    {formatNoticeType(activeCase.notice.type)} · {activeCase.notice.reference_no}
                  </div>
                  <div>{t("merchant.authority")} {formatAuthorityName(activeCase.notice.authority) || "—"}</div>
                  <div>{t("merchant.heldAmount")} {formatInr(activeCase.notice.held_amount)}</div>
                </div>
              ) : (
                <p className="mt-2.5 text-sm text-amber-800">{t("merchant.noticePending")}</p>
              )}
              <Link
                to={`/case/${activeCase.id}?step=2`}
                className="mt-4 inline-block text-xs font-semibold text-blue-600 hover:text-blue-800 hover:underline underline-offset-2"
              >
                {activeCase.notice ? t("merchant.reviewNotice") : t("merchant.enterNotice")}
              </Link>
            </section>

            <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-blue-700">
                  <BuildingBankIcon className="h-4 w-4 shrink-0" />
                  <span>{t("merchant.card2")}</span>
                </div>
                <AiVerificationBadge
                  compact
                  stage={aiSummary?.statementResult?.stage ?? "NOT_VERIFIED"}
                  confidence={aiSummary?.statementResult?.confidence ?? 20}
                />
              </div>
              {activeCase.statement ? (
                <div className="mt-2.5 space-y-1 text-sm text-slate-700">
                  <div className="font-bold text-[#0F2942]">
                    {t("merchant.rowsUploaded", { count: activeCase.statement.rows.length })}
                  </div>
                  <div>{t("merchant.file")} {activeCase.statement.filename || "Uploaded CSV"}</div>
                </div>
              ) : (
                <p className="mt-2.5 text-sm text-slate-600">
                  {t("merchant.noCsvDesc")}
                </p>
              )}
              <Link
                to={`/case/${activeCase.id}?step=3`}
                className="mt-4 inline-block text-xs font-semibold text-blue-600 hover:text-blue-800 hover:underline underline-offset-2"
              >
                {activeCase.statement ? t("merchant.viewCsv") : t("merchant.uploadCsv")}
              </Link>
            </section>

            <section
              className={`rounded-2xl border p-5 shadow-sm ${
                missingBills
                  ? "border-[1.5px] border-amber-300 bg-amber-50/30"
                  : "border-slate-200/90 bg-white"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-blue-700">
                  <UploadCloudIcon className="h-4 w-4 shrink-0" />
                  <span>{t("merchant.card3")}</span>
                </div>
                <AiVerificationBadge
                  compact
                  stage={
                    aiSummary && aiSummary.docResults.length > 0
                      ? aiSummary.docResults.some((d) => d.result.stage === "AI_VERIFIED")
                        ? "AI_VERIFIED"
                        : aiSummary.docResults.some((d) => d.result.stage === "PARTIAL")
                          ? "PARTIAL"
                          : "NOT_VERIFIED"
                      : "NOT_VERIFIED"
                  }
                  confidence={
                    aiSummary && aiSummary.docResults.length > 0
                      ? Math.max(...aiSummary.docResults.map((d) => d.result.confidence))
                      : 20
                  }
                />
              </div>
              <div className="mt-2.5 text-sm font-bold text-[#0F2942]">
                {t("merchant.docsAttached", { count: activeCase.supporting_docs.length })}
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
                <p className="mt-1 text-sm text-amber-900">{t("merchant.noBills")}</p>
              )}
              <Link
                to={`/case/${activeCase.id}?step=4`}
                className="mt-4 inline-block text-xs font-semibold text-blue-600 hover:text-blue-800 hover:underline underline-offset-2"
              >
                {t("merchant.manageDocs")}
              </Link>
            </section>
          </div>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h3 className="text-base font-bold text-slate-900">
              {t("merchant.timelineTitle")}
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              {t("merchant.timelineSub")}
            </p>
            {actions.length === 0 ? (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                {t("merchant.noExternalUpdates")}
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
                        {cleanDisplayLabel(act.actor_name)} ·{" "}
                        {formatWorkflowActionLabel(act.action_type)}
                      </span>
                      <span className="text-xs font-medium text-slate-500">
                        {formatReadableDateTime(act.created_at)}
                      </span>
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
