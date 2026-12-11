import { useEffect, useState, type ReactNode } from "react";
import { getAudit, verifyAudit } from "../api";
import type { AnalysisResult, AuditEvent, AuditVerifyResult, Case, WorkflowActionItem } from "../types";
import {
  cleanDisplayLabel,
  formatAuditActor,
  formatAuditEventType,
  formatAuthorityName,
  formatLedgerBasis,
  formatNoticeType,
  formatObservationName,
  formatReadableDateTime,
  formatRecordTypeLabel,
  formatRoleName,
  formatSourceTrust,
  formatWorkflowActionLabel,
} from "../utils/display";
import { formatInr } from "../utils/money";
import { BalanceTimeline } from "./BalanceTimeline";
import { FundFlowView } from "./FundFlowView";
import { StatusChip } from "./StatusChip";

export type ResultTab = "summary" | "documents" | "verification" | "audit";

interface ResultsStepProps {
  caseData: Case;
  analysis: AnalysisResult;
  onBack: () => void;
  onProceedToReport: () => void;
  hideFooterNavigation?: boolean;
  defaultTab?: ResultTab;
  verificationSlot?: ReactNode;
  workflowActions?: WorkflowActionItem[];
}

const TABS: { id: ResultTab; label: string; meaning: string }[] = [
  {
    id: "summary",
    label: "Summary & Fund Flow",
    meaning:
      "Hold size vs. disputed amount, post-credit balance coverage, running balance timeline, and recorded fund-flow transfers.",
  },
  {
    id: "documents",
    label: "Uploaded Documents",
    meaning:
      "Notice details, statement CSV preview/export, uploaded supporting bills, missing records, and deterministic ledger status.",
  },
  {
    id: "verification",
    label: "Bank Verification & Remarks",
    meaning:
      "Bank-verified statement attachment, source trust record, and official review remarks.",
  },
  {
    id: "audit",
    label: "Tamper-Proof Audit Log",
    meaning:
      "Every action recorded in chronological order with a SHA-256 hash chain so any tampering is immediately detected.",
  },
];

function downloadStatementCsvSnapshot(caseData: Case): void {
  const rows = caseData.statement?.rows ?? [];
  if (rows.length === 0) return;
  const header = "date,time,ref,counterparty,debit_paise,credit_paise,balance_paise,description\n";
  const body = rows
    .map((r) =>
      [
        r.date,
        r.time ?? "",
        r.ref,
        `"${(r.counterparty || "").replace(/"/g, '""')}"`,
        r.debit,
        r.credit,
        r.balance,
        `"${(r.description || "").replace(/"/g, '""')}"`,
      ].join(",")
    )
    .join("\n");
  const blob = new Blob([header + body], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = caseData.statement?.filename || `statement_${caseData.id}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function ResultsStep({
  caseData,
  analysis,
  onBack,
  onProceedToReport,
  hideFooterNavigation = false,
  defaultTab = "summary",
  verificationSlot,
  workflowActions = [],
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

  const currentTabMeta = TABS.find((t) => t.id === activeTab) ?? TABS[0];
  const stmtRows = caseData.statement?.rows ?? [];

  return (
    <div className="space-y-4">
      {analysis.incomplete && (
        <div
          role="status"
          className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-medium text-amber-900"
        >
          {analysis.incomplete_reason ?? "Analysis incomplete: no bank statement supplied."}
        </div>
      )}

      <div className="lg-card p-5">
        <div
          className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3.5"
          role="tablist"
          aria-label="Case review workspace tabs"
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
                className={`cursor-pointer whitespace-nowrap rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                  isSelected
                    ? "border-[#0F2942] bg-[#0F2942] text-white shadow-xs"
                    : "border-slate-200 bg-[#F4F6F9] text-slate-700 hover:border-blue-300 hover:bg-blue-50/70 hover:text-[#0F2942]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <p className="mt-3 rounded-xl border border-slate-200 bg-[#F4F6F9]/80 px-4 py-2.5 text-sm text-slate-700">
          {currentTabMeta.meaning}
        </p>

        <div className="mt-5">
          {activeTab === "summary" && (
            <div className="space-y-6">
              <section className="space-y-3">
                <h3 className="text-base font-bold text-[#0F2942]">Hold Size Check</h3>
                <p className="text-[15px] font-medium text-slate-800">
                  {analysis.hold_check.summary}
                </p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4">
                    <div className="text-xs font-semibold uppercase tracking-wider text-amber-900">
                      Held / Frozen Amount
                    </div>
                    <div className="mt-1 text-2xl font-bold text-[#0F2942]">
                      {formatInr(analysis.hold_check.held_amount)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4">
                    <div className="text-xs font-semibold uppercase tracking-wider text-blue-900">
                      Disputed Total in Notice
                    </div>
                    <div className="mt-1 text-2xl font-bold text-[#0F2942]">
                      {formatInr(analysis.hold_check.disputed_total)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-[#F4F6F9] p-4">
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      Difference (Held − Disputed)
                    </div>
                    <div className="mt-1 text-2xl font-bold text-[#0F2942]">
                      {analysis.hold_check.difference === 0
                        ? "Exact Match (₹0)"
                        : formatInr(analysis.hold_check.difference)}
                    </div>
                  </div>
                </div>
                {analysis.hold_check.questions_for_reviewer.length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <h4 className="text-sm font-semibold text-[#0F2942]">
                      Questions a reviewer may wish to ask:
                    </h4>
                    <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-slate-700">
                      {analysis.hold_check.questions_for_reviewer.map((q, i) => (
                        <li key={i}>{q}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>

              <section className="space-y-3 border-t border-slate-200 pt-5">
                <h3 className="text-base font-bold text-[#0F2942]">Post-Credit Balance Coverage</h3>
                <p className="text-[15px] font-medium text-slate-800">
                  {analysis.coverage.summary}
                </p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-slate-200 bg-[#F4F6F9] p-4">
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      Lowest Balance Since Credit
                    </div>
                    <div className="mt-1 text-xl font-bold text-[#0F2942]">
                      {formatInr(analysis.coverage.lowest_balance)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-[#F4F6F9] p-4">
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      Current Statement Balance
                    </div>
                    <div className="mt-1 text-xl font-bold text-[#0F2942]">
                      {formatInr(analysis.coverage.current_balance)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-[#F4F6F9] p-4">
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      Always Covered Disputed Total?
                    </div>
                    <div className="mt-1 text-xl font-bold text-[#0F2942]">
                      {analysis.coverage.covers_disputed === null
                        ? "Not measured"
                        : analysis.coverage.covers_disputed
                          ? "Yes"
                          : "No"}
                    </div>
                  </div>
                </div>
                <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-medium text-slate-700">
                  {analysis.coverage.fungibility_note}
                </p>
              </section>

              <section className="space-y-3 border-t border-slate-200 pt-5">
                <h3 className="text-base font-bold text-[#0F2942]">Balance Timeline</h3>
                <BalanceTimeline
                  caseData={caseData}
                  disputedTotalPaise={analysis.hold_check.disputed_total}
                />
              </section>

              <section className="space-y-3 border-t border-slate-200 pt-5">
                <h3 className="text-base font-bold text-[#0F2942]">Recorded Fund Flow</h3>
                <FundFlowView caseId={caseId} />
              </section>

              <section className="grid gap-4 border-t border-slate-200 pt-5 lg:grid-cols-2">
                <div className="space-y-2">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-[#0F2942]">
                    Statement Observations (Descriptive Only)
                  </h3>
                  {analysis.observations.length === 0 ? (
                    <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                      No statement observations available.
                    </p>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                      <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                        <thead className="bg-slate-50 font-semibold uppercase text-slate-700">
                          <tr>
                            <th className="px-3 py-2">Metric</th>
                            <th className="px-3 py-2">Value</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {analysis.observations.map((obs) => (
                            <tr key={obs.name}>
                              <td className="px-3 py-2 font-medium text-slate-900">
                                {formatObservationName(obs.name)}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-900">
                                {obs.formatted_value}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-[#0F2942]">
                    Published Deadline Notes
                  </h3>
                  <div className="space-y-2">
                    {analysis.deadline_notes.map((note) => (
                      <div
                        key={note.id || note.text}
                        className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {note.date ? `Calendar date: ${note.date}` : "No automatic calendar date"}
                          </span>
                          {!note.verified && <StatusChip status="UNVERIFIED" />}
                        </div>
                        <p className="mt-1.5 text-slate-800">{note.text}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            </div>
          )}

          {activeTab === "documents" && (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    Freeze / Lien Notice
                  </div>
                  {caseData.notice ? (
                    <dl className="mt-2 space-y-1 text-slate-700">
                      <div>
                        <strong className="text-slate-900">Type:</strong>{" "}
                        {formatNoticeType(caseData.notice.type)}
                      </div>
                      <div>
                        <strong className="text-slate-900">Reference No:</strong>{" "}
                        {caseData.notice.reference_no || "—"}
                      </div>
                      <div>
                        <strong className="text-slate-900">Authority:</strong>{" "}
                        {formatAuthorityName(caseData.notice.authority) || "—"}
                      </div>
                      <div>
                        <strong className="text-slate-900">Notice Date:</strong>{" "}
                        {caseData.notice.placed_on || "Not stated"}
                      </div>
                      <div>
                        <strong className="text-slate-900">Held vs Disputed:</strong>{" "}
                        {formatInr(caseData.notice.held_amount)} vs{" "}
                        {formatInr(caseData.notice.disputed_amount)}
                      </div>
                    </dl>
                  ) : (
                    <p className="mt-2 text-slate-600">No notice recorded yet.</p>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                      Bank Statement CSV
                    </span>
                    {caseData.statement && (
                      <button
                        type="button"
                        onClick={() => downloadStatementCsvSnapshot(caseData)}
                        className="cursor-pointer rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-[#0F2942] hover:bg-slate-100"
                      >
                        Download CSV ({stmtRows.length} rows)
                      </button>
                    )}
                  </div>
                  {caseData.statement ? (
                    <div className="mt-2 space-y-1 text-slate-700">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">
                          {formatSourceTrust(caseData.statement.source_trust)}
                        </span>
                        <StatusChip
                          status={
                            caseData.statement.source_trust === "USER_UPLOAD"
                              ? "CLAIMED"
                              : "VERIFIED"
                          }
                        />
                      </div>
                      <div className="text-xs text-slate-600">
                        File: {caseData.statement.filename || "statement.csv"} ·{" "}
                        {stmtRows.length} entries
                      </div>
                    </div>
                  ) : (
                    <p className="mt-2 text-slate-600">No statement CSV attached yet.</p>
                  )}
                </div>
              </div>

              {stmtRows.length > 0 && (
                <div>
                  <h3 className="mb-2 text-sm font-bold text-[#0F2942]">
                    Statement Preview (First {Math.min(8, stmtRows.length)} of {stmtRows.length} rows)
                  </h3>
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                      <thead className="bg-slate-50 font-semibold uppercase text-slate-600">
                        <tr>
                          <th className="px-3 py-2">Date</th>
                          <th className="px-3 py-2">Ref / UTR</th>
                          <th className="px-3 py-2">Counterparty</th>
                          <th className="px-3 py-2 text-right">Debit</th>
                          <th className="px-3 py-2 text-right">Credit</th>
                          <th className="px-3 py-2 text-right">Balance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 bg-white">
                        {stmtRows.slice(0, 8).map((r, i) => (
                          <tr key={`${r.ref}-${i}`}>
                            <td className="whitespace-nowrap px-3 py-2">{r.date}</td>
                            <td className="whitespace-nowrap px-3 py-2 font-mono">{r.ref}</td>
                            <td className="px-3 py-2">{cleanDisplayLabel(r.counterparty || r.description)}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-right">
                              {r.debit > 0 ? formatInr(r.debit) : "—"}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right">
                              {r.credit > 0 ? formatInr(r.credit) : "—"}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right font-semibold">
                              {formatInr(r.balance)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div>
                <h3 className="mb-2 text-sm font-bold text-[#0F2942]">
                  Supporting Shop Bills &amp; Receipts ({caseData.supporting_docs.length})
                </h3>
                {caseData.supporting_docs.length === 0 ? (
                  <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
                    No customer bills or invoices uploaded yet.
                  </p>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {caseData.supporting_docs.map((doc) => (
                      <div
                        key={doc.id}
                        className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-bold text-[#0F2942]">
                            {doc.filename || doc.invoice_no || doc.id}
                          </span>
                          <StatusChip
                            status={doc.source_trust === "USER_UPLOAD" ? "CLAIMED" : "VERIFIED"}
                          />
                        </div>
                        <div className="mt-1.5 text-slate-700">
                          Bill: {doc.invoice_no || "—"} · Date: {doc.date || "—"} · Amount:{" "}
                          <strong>{formatInr(doc.amount)}</strong>
                        </div>
                        <div className="mt-0.5 text-slate-600">
                          Buyer: {cleanDisplayLabel(doc.customer_name) || "—"} · UTR:{" "}
                          <span className="font-mono">{doc.utr || "—"}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {analysis.missing_records.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-sm font-bold text-[#0F2942]">Missing Records Note</h3>
                  {analysis.missing_records.map((rec) => (
                    <div
                      key={rec.id}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
                    >
                      <span className="font-bold uppercase text-slate-600">
                        {formatRecordTypeLabel(rec.record_type)}:{" "}
                      </span>
                      <span className="text-slate-900">{cleanDisplayLabel(rec.description)}</span>
                      <span className="ml-1 text-slate-600">— {rec.note}</span>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <h3 className="mb-2 text-sm font-bold text-[#0F2942]">
                  Deterministic Evidence Ledger
                </h3>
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
                            <td className="px-4 py-3 text-xs text-slate-600">
                              {formatLedgerBasis(item.basis)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === "verification" && (
            <div className="space-y-4">
              {verificationSlot ? (
                verificationSlot
              ) : (
                <div className="space-y-4">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                    <div className="font-bold text-[#0F2942]">Statement Verification Source</div>
                    <p className="mt-1 text-slate-700">
                      {caseData.statement
                        ? `${formatSourceTrust(caseData.statement.source_trust)} (${stmtRows.length} rows)`
                        : "No statement record attached yet."}
                    </p>
                  </div>
                  <div>
                    <h3 className="mb-2 text-sm font-bold text-[#0F2942]">
                      Bank Review &amp; Officer Remarks ({workflowActions.length})
                    </h3>
                    {workflowActions.length === 0 ? (
                      <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
                        No remarks recorded yet.
                      </p>
                    ) : (
                      <ul className="space-y-2.5">
                        {workflowActions.map((act) => (
                          <li
                            key={act.id}
                            className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-bold text-slate-900">
                                {cleanDisplayLabel(act.actor_name)} ·{" "}
                                {formatRoleName(act.actor_role)}
                              </span>
                              <span className="rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                {formatWorkflowActionLabel(act.action_type)}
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
                  className="cursor-pointer rounded-xl bg-[#0F2942] px-4 py-2 text-sm font-semibold text-white hover:bg-[#163A5F] disabled:opacity-50"
                >
                  {verifying ? "Verifying chain..." : "Verify SHA-256 Chain"}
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
                      ? `Chain Verified ✓ (${verifyResult.checked_events} events intact)`
                      : `Chain broken at step ${verifyResult.first_broken_seq}: ${verifyResult.reason}`}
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
                        <th className="px-3 py-2.5">#</th>
                        <th className="px-3 py-2.5">Activity</th>
                        <th className="px-3 py-2.5">Role</th>
                        <th className="px-3 py-2.5">Time</th>
                        <th className="px-3 py-2.5">SHA-256 Seal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {auditEvents.map((ev) => (
                        <tr key={ev.seq}>
                          <td className="px-3 py-2 font-mono text-xs">{ev.seq}</td>
                          <td className="px-3 py-2 font-semibold text-[#0F2942]">
                            {formatAuditEventType(ev.event_type)}
                          </td>
                          <td className="px-3 py-2 text-slate-700">{formatAuditActor(ev.actor)}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-xs text-slate-600">
                            {formatReadableDateTime(ev.timestamp)}
                          </td>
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
            className="cursor-pointer rounded-xl bg-blue-600 px-6 py-3 text-base font-semibold text-white shadow-xs hover:bg-blue-700"
          >
            Continue to Report &amp; Letters
          </button>
        </div>
      )}
    </div>
  );
}
