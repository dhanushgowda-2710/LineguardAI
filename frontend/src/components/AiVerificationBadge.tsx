import { useLanguage } from "../i18n/translations";
import type { Case } from "../types";
import {
  computeCaseAiSummary,
  type DocVerificationResult,
  type DocVerificationStage,
  type ManualVerificationRecord,
  type SupportTicket,
} from "../utils/aiDocVerifier";
import { cleanDisplayLabel, formatAuthorityName, formatNoticeType } from "../utils/display";
import { formatInr } from "../utils/money";
import { CheckCircleIcon, SparklesIcon } from "./Icons";

export function stageBadgeMeta(
  stage: DocVerificationStage,
  confidence?: number
): {
  label: string;
  classes: string;
} {
  if (stage === "AI_VERIFIED") {
    const pct = confidence ?? 98;
    return {
      label: `AI Verified · ${pct}%`,
      classes: "border-emerald-200 bg-emerald-50 text-emerald-700",
    };
  }
  if (stage === "PARTIAL") {
    const pct = confidence ?? 70;
    return {
      label: `${pct}% Verified · Partial Clarity`,
      classes: "border-amber-200 bg-amber-50 text-amber-700",
    };
  }
  return {
    label: "Not Verified · Manual Check Required",
    classes: "border-rose-200 bg-rose-50 text-rose-700",
  };
}

export function AiVerificationBadge({
  stage,
  confidence,
  compact = false,
}: {
  stage: DocVerificationStage;
  confidence?: number;
  compact?: boolean;
}) {
  const { lang, t } = useLanguage();
  const meta = stageBadgeMeta(stage, confidence);
  const label = compact && lang === "en"
    ? stage === "AI_VERIFIED"
      ? `AI Verified · ${confidence ?? 98}%`
      : stage === "PARTIAL"
        ? `${confidence ?? 70}% Verified`
        : "Not Verified"
    : stage === "AI_VERIFIED"
      ? t("ai.stage.AI_VERIFIED", { confidence: confidence ?? 98 })
      : stage === "PARTIAL"
        ? t("ai.stage.PARTIAL", { confidence: confidence ?? 70 })
        : t("ai.stage.NOT_VERIFIED");
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border font-bold ${
        compact ? "px-2 py-0.5 text-[11px]" : "gap-1.5 px-2.5 py-0.5 text-xs"
      } ${meta.classes}`}
    >
      {stage === "AI_VERIFIED" ? (
        <CheckCircleIcon className="h-3.5 w-3.5 shrink-0" />
      ) : (
        <SparklesIcon className="h-3.5 w-3.5 shrink-0" />
      )}
      <span>{label}</span>
    </span>
  );
}

export function ManualVerificationStatusBadge({
  record,
  compact = false,
}: {
  record?: ManualVerificationRecord;
  compact?: boolean;
}) {
  const { t } = useLanguage();
  if (!record) {
    if (compact) return null;
    return (
      <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
        {t("ai.manualStatusPending")}
      </span>
    );
  }
  if (record.status === "MANUALLY_VERIFIED") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-100/80 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
        {compact ? t("ai.subBadgeVerified") : t("ai.manualStatusVerified")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-100/80 px-2.5 py-0.5 text-[11px] font-bold text-rose-800">
      {compact ? t("ai.subBadgeFlagged") : t("ai.manualStatusFlagged")}
    </span>
  );
}

export function AiVerificationCallout({ result }: { result: DocVerificationResult }) {
  const { lang, t } = useLanguage();
  const boxClasses =
    result.stage === "AI_VERIFIED"
      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
      : result.stage === "PARTIAL"
        ? "border-amber-200 bg-amber-50 text-amber-900"
        : "border-rose-200 bg-rose-50 text-rose-900";

  const headline =
    lang === "en"
      ? result.headline
      : result.stage === "AI_VERIFIED"
        ? t("ai.headline.AI_VERIFIED", { confidence: result.confidence })
        : result.stage === "PARTIAL"
          ? t("ai.headline.PARTIAL", { confidence: result.confidence })
          : t("ai.headline.NOT_VERIFIED");

  const detail =
    lang === "en"
      ? result.detail
      : result.stage === "AI_VERIFIED"
        ? t("ai.detail.AI_VERIFIED")
        : result.stage === "PARTIAL"
          ? t("ai.detail.PARTIAL", {
              missing: result.missingFields.join(", ") || "details",
            })
          : t("ai.detail.NOT_VERIFIED");

  return (
    <div role="status" className={`rounded-xl border-[1.5px] p-4 ${boxClasses}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AiVerificationBadge stage={result.stage} confidence={result.confidence} />
          <span className="text-[15px] font-bold">{headline}</span>
        </div>
        <span className="text-xs font-semibold">
          {t("ai.fieldsReadable", {
            readable: result.readableCount,
            total: result.totalKeyFields,
          })}
        </span>
      </div>
      <p className="mt-1.5 text-sm leading-relaxed">{detail}</p>
    </div>
  );
}

export function AiQuickSummaryCard({
  caseData,
  supportTicket,
  onResolveTicket,
}: {
  caseData: Case;
  supportTicket?: SupportTicket;
  onResolveTicket?: (ticketId: string) => void;
}) {
  const { t } = useLanguage();
  const summary = computeCaseAiSummary(caseData);

  return (
    <section
      aria-label="AI Quick-Summary Card"
      className="lg-card overflow-hidden border-blue-200"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-[1.5px] border-blue-200 bg-gradient-to-r from-blue-50 to-[#EEF2F6] px-5 py-3.5">
        <div className="flex items-center gap-2">
          <SparklesIcon className="h-5 w-5 text-blue-600" />
          <div>
            <h2 className="text-base font-bold text-[#0F2942]">
              {t("ai.summaryTitle")}
            </h2>
            <p className="text-xs text-slate-600">
              {t("ai.summarySubtitle")}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-blue-200 bg-white px-2.5 py-0.5 text-xs font-bold text-[#0F2942]">
            {t("ai.docReadability", {
              pct: summary.readabilityPct,
              readable: summary.readableFields,
              total: summary.totalFields,
            })}
          </span>
          <AiVerificationBadge
            stage={summary.overallStage}
            confidence={summary.overallConfidence}
          />
          <ManualVerificationStatusBadge record={summary.manualVerification} />
        </div>
      </div>

      <div className="space-y-4 p-5">
        {supportTicket && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-[1.5px] border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950">
            <div>
              <div className="font-bold">
                {t("ai.needsManualHelp", { ticketId: supportTicket.ticketId })}
              </div>
              <p className="mt-0.5 text-slate-800">{supportTicket.note}</p>
            </div>
            {onResolveTicket && (
              <button
                type="button"
                onClick={() => onResolveTicket(supportTicket.ticketId)}
                className="lg-btn-secondary border-amber-400 px-3 py-1.5 text-xs font-bold text-amber-900"
              >
                {t("ai.markAddressed")}
              </button>
            )}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-4 text-sm">
          <div className="rounded-xl border border-amber-200 border-l-4 border-l-amber-500 bg-amber-50/60 p-3">
            <div className="text-xs font-bold uppercase tracking-wider text-amber-900">
              Held / Questioned
            </div>
            <div className="mt-1 font-bold text-[#0F2942]">
              {caseData.notice
                ? `${formatInr(caseData.notice.held_amount)} / ${formatInr(caseData.notice.disputed_amount)}`
                : "Pending"}
            </div>
            <div className="text-xs text-slate-600">
              {caseData.notice ? formatNoticeType(caseData.notice.type) : "No notice"}
            </div>
          </div>

          <div className="rounded-xl border border-blue-200 border-l-4 border-l-blue-600 bg-blue-50/60 p-3">
            <div className="text-xs font-bold uppercase tracking-wider text-blue-900">
              Payment UTR &amp; Bank
            </div>
            <div className="mt-1 font-mono text-xs font-bold text-[#0F2942]">
              {caseData.notice?.complaints?.[0]?.utr || caseData.disputed_utr || "Not supplied"}
            </div>
            <div className="text-xs text-slate-600">
              {cleanDisplayLabel(caseData.assigned_bank) || "Bank pending"}
            </div>
          </div>

          <div className="rounded-xl border border-indigo-200 border-l-4 border-l-indigo-600 bg-indigo-50/50 p-3">
            <div className="text-xs font-bold uppercase tracking-wider text-indigo-900">
              Police Authority / Ref
            </div>
            <div className="mt-1 font-semibold text-[#0F2942]">
              {formatAuthorityName(caseData.notice?.authority) || "—"}
            </div>
            <div className="font-mono text-xs text-slate-600">
              {caseData.notice?.reference_no || "No complaint no."}
            </div>
          </div>

          <div className="min-w-0 rounded-xl border border-emerald-200 border-l-4 border-l-emerald-600 bg-emerald-50/60 p-3">
            <div className="text-xs font-bold uppercase tracking-wider text-emerald-900">
              Per-Document Check
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
              {summary.noticeResult && (
                <div className="flex flex-wrap items-center gap-1 font-medium text-slate-700">
                  <span>Notice:</span>
                  <AiVerificationBadge
                    compact
                    stage={summary.noticeResult.stage}
                    confidence={summary.noticeResult.confidence}
                  />
                </div>
              )}
              {summary.statementResult && (
                <div className="flex flex-wrap items-center gap-1 font-medium text-slate-700">
                  <span>CSV:</span>
                  <AiVerificationBadge
                    compact
                    stage={summary.statementResult.stage}
                    confidence={summary.statementResult.confidence}
                  />
                </div>
              )}
              {summary.docResults.map(({ doc, result }) => (
                <div key={doc.id} className="flex flex-wrap items-center gap-1 font-medium text-slate-700">
                  <span>Bill:</span>
                  <AiVerificationBadge compact stage={result.stage} confidence={result.confidence} />
                </div>
              ))}
            </div>
          </div>
        </div>

        {summary.overallStage === "NOT_VERIFIED" && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-800"
          >
            Warning: Missing proof or unclear uploaded document detected. Review details carefully,
            verify manually below if genuine, or request a clearer upload.
          </div>
        )}
      </div>
    </section>
  );
}
