import { useEffect, useState } from "react";
import { getAudit, verifyAudit } from "../api";
import type { AnalysisResult, AuditEvent, AuditVerifyResult, Case } from "../types";
import { cleanDisplayLabel, formatObservationName } from "../utils/display";
import { formatInr } from "../utils/money";
import { BalanceTimeline } from "./BalanceTimeline";
import { FundFlowView } from "./FundFlowView";
import { StatusChip } from "./StatusChip";

interface ResultsStepProps {
  caseData: Case;
  analysis: AnalysisResult;
  onBack: () => void;
  onProceedToReport: () => void;
  hideFooterNavigation?: boolean;
  defaultTab?: ResultTab;
}

type ResultTab =
  | "ledger"
  | "hold"
  | "coverage"
  | "timeline"
  | "fundflow"
  | "observations"
  | "deadlines"
  | "missing"
  | "audit";

const TABS: { id: ResultTab; label: string; meaning: string }[] = [
  {
    id: "ledger",
    label: "Evidence Ledger",
    meaning:
      "What this means: This table shows each paper and bank line, whether the bank confirms it (VERIFIED), only one side says it (CLAIMED), or two papers disagree (CONFLICTING).",
  },
  {
    id: "hold",
    label: "Hold Check",
    meaning:
      "What this means: This compares how much money the bank froze or marked on hold against how much money is disputed in the notice.",
  },
  {
    id: "coverage",
    label: "Coverage",
    meaning:
      "What this means: This checks whether your account always held at least the disputed amount after the disputed payment arrived.",
  },
  {
    id: "timeline",
    label: "Balance Timeline",
    meaning:
      "What this means: This chart tracks your running account balance over time against the disputed credit date, the hold date, and the disputed amount.",
  },
  {
    id: "fundflow",
    label: "Fund Flow",
    meaning:
      "What this means: This diagram shows only the recorded transfers around the disputed credit (and upstream bank records where supplied), without guessing missing links.",
  },
  {
    id: "observations",
    label: "Observations",
    meaning:
      "What this means: These are plain facts counted from your bank statement; they are not a score and do not judge anyone.",
  },
  {
    id: "deadlines",
    label: "Deadlines",
    meaning:
      "What this means: These are calendar-day timelines mentioned in published summaries of the rules; they stay marked UNVERIFIED until checked against the official rulebook.",
  },
  {
    id: "missing",
    label: "Missing records",
    meaning:
      "What this means: These are papers or links that are not in the folder yet; missing a paper does not mean anyone did anything wrong.",
  },
  {
    id: "audit",
    label: "Audit trail",
    meaning:
      "What this means: Every action on this case is recorded in order with a SHA-256 hash so any later change can be spotted.",
  },
];

export function ResultsStep({
  caseData,
  analysis,
  onBack,
  onProceedToReport,
  hideFooterNavigation = false,
  defaultTab = "ledger",
}: ResultsStepProps) {
  const caseId = caseData.id;
  const [activeTab, setActiveTab] = useState<ResultTab>(defaultTab);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<AuditVerifyResult | null>(null);

  useEffect(() => {
    if (activeTab !== "audit") return;
    let active = true;
    setLoadingAudit(true);
    setAuditError(null);
    getAudit(caseId)
      .then((events) => {
        if (active) setAuditEvents(events);
      })
      .catch((err: Error) => {
        if (active) setAuditError(err.message || "Could not load audit events.");
      })
      .finally(() => {
        if (active) setLoadingAudit(false);
      });
    return () => {
      active = false;
    };
  }, [activeTab, caseId]);

  async function handleVerifyChain() {
    setVerifying(true);
    setAuditError(null);
    try {
      const res = await verifyAudit(caseId);
      setVerifyResult(res);
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : "Audit verification failed.");
    } finally {
      setVerifying(false);
    }
  }

  const currentTabMeta = TABS.find((t) => t.id === activeTab)!;

  return (
    <div className="space-y-6">
      {analysis.incomplete && (
        <div
          role="status"
          className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-medium text-amber-900"
        >
          {analysis.incomplete_reason ?? "Analysis incomplete: no bank statement supplied."}
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="tablist"
          aria-label="Analysis result tabs"
        >
          {TABS.map((tab) => {
            const isSelected = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveTab(tab.id)}
                className={`cursor-pointer whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  isSelected
                    ? "border-blue-600 bg-blue-600 text-white shadow-xs"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-blue-50/70"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <p className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
          {currentTabMeta.meaning}
        </p>

        <div className="mt-5">
          {activeTab === "ledger" && (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              {analysis.ledger.length === 0 ? (
                <p className="p-4 text-sm text-slate-700">
                  No ledger checks could be run yet (for example, when no bank statement is
                  supplied).
                </p>
              ) : (
                <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Subject</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">What exactly is verified</th>
                      <th className="px-4 py-3">Fields compared</th>
                      <th className="px-4 py-3">Sources</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {analysis.ledger.map((item) => (
                      <tr key={item.id}>
                        <td className="px-4 py-3 font-medium text-slate-900">{item.subject}</td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <StatusChip status={item.status} />
                        </td>
                        <td className="px-4 py-3 text-sm text-slate-800">
                          {cleanDisplayLabel(item.verified_what)}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">{item.basis}</td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {item.sources.join(", ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {activeTab === "hold" && (
            <div className="space-y-5">
              <p className="text-lg font-medium text-slate-900">{analysis.hold_check.summary}</p>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Held / Frozen Amount
                  </div>
                  <div className="mt-1 text-2xl font-bold text-slate-900">
                    {formatInr(analysis.hold_check.held_amount)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Disputed Total in Notice
                  </div>
                  <div className="mt-1 text-2xl font-bold text-slate-900">
                    {formatInr(analysis.hold_check.disputed_total)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Difference (Held − Disputed)
                  </div>
                  <div className="mt-1 text-2xl font-bold text-slate-900">
                    {formatInr(analysis.hold_check.difference)}
                  </div>
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                  Flag: <span className="font-mono text-slate-900">{analysis.hold_check.flag}</span>
                </div>
                {analysis.hold_check.questions_for_reviewer.length > 0 && (
                  <div className="mt-3">
                    <h3 className="text-sm font-semibold text-slate-800">
                      Questions a reviewer may wish to ask:
                    </h3>
                    <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-slate-700">
                      {analysis.hold_check.questions_for_reviewer.map((q, i) => (
                        <li key={i}>{q}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "coverage" && (
            <div className="space-y-4">
              <p className="text-lg font-medium text-slate-900">{analysis.coverage.summary}</p>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Lowest Balance Since Credit
                  </div>
                  <div className="mt-1 text-2xl font-bold text-slate-900">
                    {formatInr(analysis.coverage.lowest_balance)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Current Statement Balance
                  </div>
                  <div className="mt-1 text-2xl font-bold text-slate-900">
                    {formatInr(analysis.coverage.current_balance)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Always Covered Disputed Total?
                  </div>
                  <div className="mt-1 text-2xl font-bold text-slate-900">
                    {analysis.coverage.covers_disputed === null
                      ? "Not measured"
                      : analysis.coverage.covers_disputed
                        ? "Yes"
                        : "No"}
                  </div>
                </div>
              </div>
              <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-medium text-slate-700">
                {analysis.coverage.fungibility_note}
              </p>
            </div>
          )}

          {activeTab === "timeline" && (
            <BalanceTimeline
              caseData={caseData}
              disputedTotalPaise={analysis.hold_check.disputed_total}
            />
          )}

          {activeTab === "fundflow" && <FundFlowView caseId={caseId} />}

          {activeTab === "observations" && (
            <div className="overflow-x-auto rounded-xl border border-slate-300 bg-white">
              {analysis.observations.length === 0 ? (
                <p className="p-4 text-sm text-slate-800">
                  No statement observations available.
                </p>
              ) : (
                <table className="min-w-full divide-y divide-slate-300 text-left text-sm">
                  <thead className="border-b border-slate-300 bg-white text-xs font-semibold uppercase text-slate-800">
                    <tr>
                      <th className="px-4 py-3">Metric</th>
                      <th className="px-4 py-3">Value</th>
                      <th className="px-4 py-3">Plain meaning</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {analysis.observations.map((obs) => (
                      <tr key={obs.name}>
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {formatObservationName(obs.name)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-semibold text-slate-900">
                          {obs.formatted_value}
                        </td>
                        <td className="px-4 py-3 text-slate-800">{obs.plain_meaning}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {activeTab === "deadlines" && (
            <div className="space-y-3">
              {analysis.deadline_notes.map((note) => (
                <div
                  key={note.id || note.text}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-slate-900">
                      {note.date ? `Calendar date: ${note.date}` : "No automatic calendar date"}
                    </div>
                    {!note.verified && <StatusChip status="UNVERIFIED" />}
                  </div>
                  <p className="mt-2 text-sm text-slate-800">{note.text}</p>
                  <p className="mt-1 text-xs text-slate-500">Source: {note.source}</p>
                </div>
              ))}
            </div>
          )}

          {activeTab === "missing" && (
            <div className="space-y-3">
              {analysis.missing_records.length === 0 ? (
                <p className="text-sm text-slate-700">No missing records noted.</p>
              ) : (
                analysis.missing_records.map((rec) => (
                  <div
                    key={rec.id}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                  >
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      {rec.record_type}
                    </div>
                    <p className="mt-1 text-sm text-slate-900">
                      {cleanDisplayLabel(rec.description)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">{rec.note}</p>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === "audit" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={handleVerifyChain}
                  className="cursor-pointer rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {verifying ? "Verifying chain..." : "Verify chain"}
                </button>
                {verifyResult && (
                  <div
                    role="status"
                    className={`rounded-xl border px-4 py-2 text-sm font-semibold ${
                      verifyResult.valid
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-rose-200 bg-rose-50 text-rose-800"
                    }`}
                  >
                    {verifyResult.valid
                      ? `Chain verified (${verifyResult.checked_events} events intact)`
                      : `Chain broken at seq ${verifyResult.first_broken_seq} (${verifyResult.first_broken_event_type}): ${verifyResult.reason}`}
                  </div>
                )}
              </div>

              {auditError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
                >
                  {auditError}
                </div>
              )}

              {loadingAudit ? (
                <p className="text-sm text-slate-600">Loading audit events...</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                    <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                      <tr>
                        <th className="px-3 py-2.5">Seq</th>
                        <th className="px-3 py-2.5">Event</th>
                        <th className="px-3 py-2.5">Actor</th>
                        <th className="px-3 py-2.5">Timestamp</th>
                        <th className="px-3 py-2.5">SHA-256</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {auditEvents.map((ev) => (
                        <tr key={ev.seq}>
                          <td className="px-3 py-2 font-mono text-xs">{ev.seq}</td>
                          <td className="px-3 py-2 font-semibold text-slate-900">
                            {ev.event_type}
                          </td>
                          <td className="px-3 py-2 text-slate-700">{ev.actor}</td>
                          <td className="px-3 py-2 text-xs text-slate-500">{ev.timestamp}</td>
                          <td className="px-3 py-2 font-mono text-xs text-slate-600">
                            {ev.hash.slice(0, 16)}...
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {!hideFooterNavigation && (
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onBack}
            className="cursor-pointer rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-100"
          >
            Back to Supporting Docs
          </button>
          <button
            type="button"
            onClick={onProceedToReport}
            className="cursor-pointer rounded-xl bg-slate-900 px-6 py-3 text-base font-semibold text-white shadow-xs hover:bg-slate-800"
          >
            Proceed to Report
          </button>
        </div>
      )}
    </div>
  );
}
