import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { getCase, getWorkflowActions, setActiveCaseId, submitCase } from "../api";
import { DocsStep } from "../components/DocsStep";
import { NoticeStep } from "../components/NoticeStep";
import { StatementStep } from "../components/StatementStep";
import { StepProgressBar } from "../components/StepProgressBar";
import { useLanguage, type TranslationKey } from "../i18n/translations";
import type { Case, WorkflowActionItem } from "../types";
import {
  cleanDisplayLabel,
  formatNoticeType,
  formatReadableDateTime,
  formatWorkflowActionLabel,
  formatWorkflowStatus,
  workflowStatusBadgeClasses,
} from "../utils/display";
import { formatInr } from "../utils/money";

export function Case() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t } = useLanguage();

  const [caseData, setCaseData] = useState<Case | null>(null);
  const [workflowActions, setWorkflowActions] = useState<WorkflowActionItem[]>([]);
  const [loading, setLoading] = useState(Boolean(id));
  const [error, setError] = useState<string | null>(null);

  const [step, setStep] = useState<number>(() => {
    const param = Number(searchParams.get("step"));
    return param >= 2 && param <= 5 ? param : 2;
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([getCase(id), getWorkflowActions(id).catch(() => [] as WorkflowActionItem[])])
      .then(([loadedCase, actions]) => {
        if (!active) return;
        setCaseData(loadedCase);
        setActiveCaseId(loadedCase.id);
        setWorkflowActions(actions);
      })
      .catch((err: Error) => {
        if (active) setError(err.message || "Could not load case.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  function goToStep(nextStep: number) {
    if (nextStep === 1) {
      navigate("/merchant/new");
      return;
    }
    if (nextStep === 6 && id) {
      navigate(`/report/${id}`);
      return;
    }
    setStep(nextStep);
    setSearchParams({ step: String(nextStep) });
  }

  async function handleSubmitToBank() {
    if (!caseData) return;
    setSubmitting(true);
    setSubmitError(null);
    setSubmitSuccess(null);
    try {
      const updated = await submitCase(caseData.id);
      setCaseData(updated);
      const refreshedActions = await getWorkflowActions(caseData.id).catch(() => workflowActions);
      setWorkflowActions(refreshedActions);
      setSubmitSuccess("Case folder submitted to the bank reviewer queue.");
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Could not submit case.");
    } finally {
      setSubmitting(false);
    }
  }

  if (!id) {
    return (
      <div className="space-y-4">
        <StepProgressBar currentStep={2} maxReachableStep={2} />
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-xl font-bold text-slate-900">{t("case.noActiveTitle")}</h1>
          <p className="mt-2 text-base text-slate-600">
            {t("case.noActiveDesc")}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              to="/merchant"
              className="inline-block rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
            >
              {t("case.goToMyCases")}
            </Link>
            <Link
              to="/merchant/new"
              className="inline-block rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              {t("case.createNew")}
            </Link>
          </div>
        </section>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-base text-slate-600 shadow-sm">
        Loading case workspace {id}...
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
          {error ?? "Case not found or you do not have access to this case."}
        </div>
        <Link
          to="/merchant"
          className="inline-block rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800"
        >
          Back to My Cases
        </Link>
      </div>
    );
  }

  const maxStep = 6;
  const docRequests = workflowActions.filter(
    (a) =>
      a.action_type === "request_docs" ||
      a.action_type === "request_info" ||
      a.new_status === "DOC_REQUESTED" ||
      a.new_status === "OFFICER_INFO_REQUESTED"
  );
  const canSubmit =
    caseData.status === "DRAFT" ||
    caseData.status === "DOC_REQUESTED" ||
    caseData.status === "OFFICER_INFO_REQUESTED";

  return (
    <div className="space-y-4">
      <StepProgressBar
        currentStep={step}
        maxReachableStep={maxStep}
        onSelectStep={goToStep}
      />

      <section
        aria-label="Active case metadata"
        className="rounded-2xl border border-slate-200 bg-white px-6 py-4 shadow-sm"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/merchant"
                className="text-xs font-semibold text-slate-600 underline underline-offset-2 hover:text-slate-900"
              >
                ← Present Case Tracker
              </Link>
              <span className="text-slate-300">|</span>
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Customer Case Folder
              </span>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${workflowStatusBadgeClasses(caseData.status)}`}
              >
                {formatWorkflowStatus(caseData.status)}
              </span>
            </div>
            <h1 className="mt-1 text-xl font-bold tracking-tight text-[#0F2942]">
              {cleanDisplayLabel(caseData.title)}
            </h1>
          </div>

          <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <div>
              <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Reference
              </dt>
              <dd className="font-mono text-xs font-medium text-slate-800">{caseData.id}</dd>
            </div>
            {caseData.assigned_bank && (
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Bank
                </dt>
                <dd className="text-xs font-semibold text-slate-800">{caseData.assigned_bank}</dd>
              </div>
            )}
            {caseData.account_last4 && (
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Account
                </dt>
                <dd className="font-mono text-xs font-medium text-slate-800">
                  XXXX{caseData.account_last4}
                </dd>
              </div>
            )}
            {caseData.disputed_utr && (
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Disputed UTR
                </dt>
                <dd className="font-mono text-xs font-medium text-slate-800">
                  {caseData.disputed_utr}
                </dd>
              </div>
            )}
            {caseData.notice && (
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Notice Hold
                </dt>
                <dd className="text-xs font-semibold text-slate-900">
                  {formatNoticeType(caseData.notice.type)} · {formatInr(caseData.notice.held_amount)}
                </dd>
              </div>
            )}
          </dl>
        </div>
      </section>

      {docRequests.length > 0 && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-amber-900">
                {t("case.addlDocsReq")}
              </div>
              <ul className="mt-2 space-y-2 text-sm text-amber-950">
                {docRequests.map((req) => (
                  <li key={req.id} className="rounded-xl border border-amber-200 bg-white/80 p-3">
                    <div className="font-semibold">
                      {cleanDisplayLabel(req.actor_name)} ·{" "}
                      <span className="font-normal text-xs text-slate-600">
                        {formatReadableDateTime(req.created_at)}
                      </span>
                    </div>
                    <p className="mt-1">{req.message}</p>
                  </li>
                ))}
              </ul>
            </div>
            {step !== 4 && (
              <button
                type="button"
                onClick={() => goToStep(4)}
                className="cursor-pointer rounded-xl bg-amber-900 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800"
              >
                {t("case.uploadReqDoc")}
              </button>
            )}
          </div>
        </section>
      )}

      {step === 2 && (
        <NoticeStep
          caseData={caseData}
          onCaseUpdated={setCaseData}
          onNext={() => goToStep(3)}
        />
      )}

      {step === 3 && (
        <StatementStep
          caseData={caseData}
          onCaseUpdated={setCaseData}
          onBack={() => goToStep(2)}
          onNext={() => goToStep(4)}
        />
      )}

      {step === 4 && (
        <DocsStep
          caseData={caseData}
          analyzing={false}
          analyzeError={null}
          onCaseUpdated={setCaseData}
          onBack={() => goToStep(3)}
          onRunAnalyze={() => goToStep(5)}
          nextButtonLabel={t("docs.continueSend")}
        />
      )}

      {step === 5 && (
        <div className="space-y-4">
          <section className="lg-card p-6">
            <h2 className="text-xl font-bold text-[#0F2942]">
              {t("case.step5Title")}
            </h2>
            <p className="mt-1 text-base text-slate-700">
              {t("case.step5Desc")}
            </p>

            <div className="mt-5 grid gap-4 md:grid-cols-3">
              <div className="rounded-xl border-[1.5px] border-slate-200 bg-[#F4F6F9]/70 p-4">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  {t("case.cardNotice")}
                </div>
                <div className="mt-1 text-base font-bold text-[#0F2942]">
                  {caseData.notice ? t("case.added") : t("case.stillNeeded")}
                </div>
                <div className="mt-1 text-sm text-slate-700">
                  {caseData.notice
                    ? `${t("case.moneyLocked")} ${formatInr(caseData.notice.held_amount)}`
                    : t("case.fillNoticeStep2")}
                </div>
              </div>

              <div className="rounded-xl border-[1.5px] border-slate-200 bg-[#F4F6F9]/70 p-4">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  {t("case.cardStmt")}
                </div>
                <div className="mt-1 text-base font-bold text-[#0F2942]">
                  {caseData.statement
                    ? t("stmt.entries", { count: caseData.statement.rows.length })
                    : t("case.skipped")}
                </div>
                <div className="mt-1 text-sm text-slate-700">
                  {caseData.statement
                    ? cleanDisplayLabel(caseData.statement.account_label)
                    : t("case.attachCsvStep3")}
                </div>
              </div>

              <div className="rounded-xl border-[1.5px] border-slate-200 bg-[#F4F6F9]/70 p-4">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  {t("case.cardBills")}
                </div>
                <div className="mt-1 text-base font-bold text-[#0F2942]">
                  {t("case.filesAttached", { count: caseData.supporting_docs.length })}
                </div>
                <div className="mt-1 text-sm text-slate-700">
                  {t("case.billsDesc")}
                </div>
              </div>
            </div>

            {submitError && (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-base font-medium text-rose-700"
              >
                {submitError}
              </div>
            )}
            {submitSuccess && (
              <div
                role="status"
                className="mt-4 rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 text-base font-semibold text-emerald-800"
              >
                {submitSuccess}
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-3">
              {canSubmit ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSubmitToBank}
                  className="lg-btn-primary px-6 py-3 text-base"
                >
                  {submitting
                    ? t("case.sendingFolder")
                    : caseData.status === "DRAFT"
                      ? t("case.sendFolderTo", {
                          bank: cleanDisplayLabel(caseData.assigned_bank) || "Bank",
                        })
                      : t("case.sendUpdatedFolder")}
                </button>
              ) : (
                <div
                  className={`rounded-xl border px-4 py-2.5 text-sm font-semibold ${workflowStatusBadgeClasses(caseData.status)}`}
                >
                  {t("case.currentStatus")}{" "}
                  {t(`status.${caseData.status}` as TranslationKey) ||
                    formatWorkflowStatus(caseData.status)}
                </div>
              )}

              <button
                type="button"
                onClick={() => navigate(`/report/${caseData.id}`)}
                className="lg-btn-secondary px-5 py-3 text-base"
              >
                {t("case.getReportLetters")}
              </button>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h3 className="text-lg font-bold text-slate-900">{t("case.officialUpdates")}</h3>
            <p className="mt-1 text-sm text-slate-600">
              {t("case.officialUpdatesDesc")}
            </p>

            {workflowActions.length === 0 ? (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                {t("case.noUpdates")}
              </div>
            ) : (
              <ul className="mt-4 space-y-3">
                {workflowActions.map((act) => (
                  <li
                    key={act.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-sm"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {act.actor_name} · {formatWorkflowActionLabel(act.action_type)}
                      </span>
                      <span className="text-xs text-slate-500">
                        {formatReadableDateTime(act.created_at)}
                      </span>
                    </div>
                    <p className="mt-1.5 text-slate-800">{act.message}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => goToStep(4)}
              className="cursor-pointer rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100"
            >
              {t("case.backToDocs")}
            </button>
            <Link
              to="/merchant"
              className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100"
            >
              {t("case.returnMyCases")}
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
