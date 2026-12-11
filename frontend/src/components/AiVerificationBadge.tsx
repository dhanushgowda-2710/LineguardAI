import type { Case } from "../types";
import {
  computeCaseAiSummary,
  type DocVerificationResult,
  type DocVerificationStage,
  type SupportTicket,
} from "../utils/aiDocVerifier";
import { cleanDisplayLabel, formatNoticeType } from "../utils/display";
import { formatInr } from "../utils/money";
import { SparklesIcon } from "./Icons";

export function stageBadgeMeta(stage: DocVerificationStage): {
  label: string;
  classes: string;
} {
  if (stage === "AI_VERIFIED") {
    return {
      label: "AI Verified",
      classes: "border-emerald-200 bg-emerald-50 text-emerald-700",
    };
  }
  if (stage === "PARTIAL") {
    return {
      label: "Needs Clarification / Partial",
      classes: "border-amber-200 bg-amber-50 text-amber-700",
    };
  }
  return {
    label: "Not Verified / Unclear",
    classes: "border-rose-200 bg-rose-50 text-rose-700",
  };
}

export function AiVerificationBadge({ stage }: { stage: DocVerificationStage }) {
  const meta = stageBadgeMeta(stage);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold ${meta.classes}`}
    >
      <SparklesIcon className="h-3.5 w-3.5 shrink-0" />
      <span>{meta.label}</span>
    </span>
  );
}

export function AiVerificationCallout({ result }: { result: DocVerificationResult }) {
  const boxClasses =
    result.stage === "AI_VERIFIED"
      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
      : result.stage === "PARTIAL"
        ? "border-amber-200 bg-amber-50 text-amber-900"
        : "border-rose-200 bg-rose-50 text-rose-900";

  return (
    <div role="status" className={`rounded-xl border-[1.5px] p-4 ${boxClasses}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AiVerificationBadge stage={result.stage} />
          <span className="text-[15px] font-bold">{result.headline}</span>
        </div>
        <span className="text-xs font-semibold">
          {result.readableCount}/{result.totalKeyFields} key fields readable
        </span>
      </div>
      <p className="mt-1.5 text-sm leading-relaxed">{result.detail}</p>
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
              AI Quick-Summary Card (Pre-Check)
            </h2>
            <p className="text-xs text-slate-600">
              Document clarity &amp; extracted details summary for fast review
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-blue-200 bg-white px-2.5 py-0.5 text-xs font-bold text-[#0F2942]">
            Document Readability: {summary.readabilityPct}% ({summary.readableFields}/
            {summary.totalFields} fields)
          </span>
          <AiVerificationBadge stage={summary.overallStage} />
        </div>
      </div>

      <div className="space-y-4 p-5">
        {supportTicket && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-[1.5px] border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950">
            <div>
              <div className="font-bold">
                Needs Manual Assistance — Support Ticket #{supportTicket.ticketId}
              </div>
              <p className="mt-0.5 text-slate-800">{supportTicket.note}</p>
            </div>
            {onResolveTicket && (
              <button
                type="button"
                onClick={() => onResolveTicket(supportTicket.ticketId)}
                className="lg-btn-secondary border-amber-400 px-3 py-1.5 text-xs font-bold text-amber-900"
              >
                Mark Ticket Addressed
              </button>
            )}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-4 text-sm">
          <div className="rounded-xl border border-slate-200 bg-[#F4F6F9]/70 p-3">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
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

          <div className="rounded-xl border border-slate-200 bg-[#F4F6F9]/70 p-3">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Payment UTR
            </div>
            <div className="mt-1 font-mono text-xs font-bold text-[#0F2942]">
              {caseData.notice?.complaints?.[0]?.utr || caseData.disputed_utr || "Not supplied"}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-[#F4F6F9]/70 p-3">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Police Authority / Ref
            </div>
            <div className="mt-1 font-semibold text-[#0F2942]">
              {cleanDisplayLabel(caseData.notice?.authority) || "—"}
            </div>
            <div className="font-mono text-xs text-slate-600">
              {caseData.notice?.reference_no || "No complaint no."}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-[#F4F6F9]/70 p-3">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Per-Document Check
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
              {summary.noticeResult && (
                <span className="font-medium text-slate-700">
                  Notice: <AiVerificationBadge stage={summary.noticeResult.stage} />
                </span>
              )}
              {summary.statementResult && (
                <span className="font-medium text-slate-700">
                  CSV: <AiVerificationBadge stage={summary.statementResult.stage} />
                </span>
              )}
              {summary.docResults.map(({ doc, result }) => (
                <span key={doc.id} className="font-medium text-slate-700">
                  Bill: <AiVerificationBadge stage={result.stage} />
                </span>
              ))}
            </div>
          </div>
        </div>

        {summary.overallStage === "NOT_VERIFIED" && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-800"
          >
            Warning: One or more customer files failed clarity/completeness pre-check. Review
            missing details or request a clearer upload before escalating.
          </div>
        )}
      </div>
    </section>
  );
}
