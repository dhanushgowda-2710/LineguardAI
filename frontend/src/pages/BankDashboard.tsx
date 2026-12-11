import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getActiveCaseId, listCases, setActiveCaseId } from "../api";
import { AiVerificationBadge } from "../components/AiVerificationBadge";
import type { CaseSummaryItem, UserAccount } from "../types";
import { MAJOR_INDIAN_BANKS } from "../constants/banks";
import { BuildingBankIcon } from "../components/Icons";
import {
  getAllSupportTickets,
  getCaseAiVerification,
  getOpenSupportTicketForCase,
  type DocVerificationStage,
} from "../utils/aiDocVerifier";
import {
  cleanDisplayLabel,
  formatNoticeType,
  formatWorkflowStatus,
  workflowStatusBadgeClasses,
} from "../utils/display";
import { formatInr } from "../utils/money";

interface BankDashboardProps {
  user: UserAccount;
}

type QueueFilter = "ALL" | "NEW" | "PENDING" | "FORWARDED" | "COMPLETED";

export function BankDashboard({ user }: BankDashboardProps) {
  const [cases, setCases] = useState<CaseSummaryItem[]>([]);
  const [filter, setFilter] = useState<QueueFilter>("ALL");
  const [bankFilter, setBankFilter] = useState<string>("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [, setMetaTick] = useState(0);
  const activeCaseId = getActiveCaseId();

  useEffect(() => {
    const syncMeta = () => setMetaTick((n) => n + 1);
    window.addEventListener("lienguard:ai-meta", syncMeta);
    window.addEventListener("storage", syncMeta);
    return () => {
      window.removeEventListener("lienguard:ai-meta", syncMeta);
      window.removeEventListener("storage", syncMeta);
    };
  }, []);

  function inferRowAiStage(c: CaseSummaryItem): DocVerificationStage {
    const stored = getCaseAiVerification(c.id);
    const results = [
      ...(stored.notice ? [stored.notice] : []),
      ...(stored.statement ? [stored.statement] : []),
      ...Object.values(stored.docs ?? {}),
    ];
    if (results.length > 0) {
      if (results.some((r) => r.stage === "NOT_VERIFIED")) return "NOT_VERIFIED";
      if (results.some((r) => r.stage === "PARTIAL")) return "PARTIAL";
      return "AI_VERIFIED";
    }
    if (c.notice_type && c.disputed_amount && c.disputed_utr && c.assigned_bank) {
      return "AI_VERIFIED";
    }
    if (c.notice_type && c.disputed_amount) {
      return "PARTIAL";
    }
    return "NOT_VERIFIED";
  }

  const openTicketsCount = getAllSupportTickets().filter((t) => t.status === "OPEN").length;

  useEffect(() => {
    let active = true;
    setLoading(true);
    listCases()
      .then((list) => {
        if (active) {
          setCases(list);
          setError(null);
        }
      })
      .catch((err: Error) => {
        if (active) setError(err.message || "Could not load bank review queue.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user.id]);

  const filtered = cases.filter((c) => {
    if (bankFilter !== "ALL" && (c.assigned_bank || "") !== bankFilter) {
      return false;
    }
    if (filter === "NEW") return c.status === "SUBMITTED";
    if (filter === "PENDING") {
      return (
        c.status === "BANK_REVIEW" ||
        c.status === "DOC_REQUESTED" ||
        c.status === "OFFICER_INFO_REQUESTED"
      );
    }
    if (filter === "FORWARDED") {
      return c.status === "FORWARDED_TO_OFFICER" || c.status === "OFFICER_REVIEW_RECORDED";
    }
    if (filter === "COMPLETED") return c.status === "BANK_REVIEW_COMPLETED";
    return true;
  });

  const newCount = cases.filter((c) => c.status === "SUBMITTED").length;
  const pendingCount = cases.filter(
    (c) =>
      c.status === "BANK_REVIEW" ||
      c.status === "DOC_REQUESTED" ||
      c.status === "OFFICER_INFO_REQUESTED"
  ).length;
  const forwardedCount = cases.filter(
    (c) => c.status === "FORWARDED_TO_OFFICER" || c.status === "OFFICER_REVIEW_RECORDED"
  ).length;
  const activeMatch = activeCaseId ? cases.find((c) => c.id === activeCaseId) : undefined;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
            <BuildingBankIcon className="h-5 w-5" />
          </span>
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-indigo-700">
              Bank Reviewer Portal · {cleanDisplayLabel(user.bank_name)}
            </div>
            <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-[#0F2942]">
              Submitted Evidence Review Queue
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Examine customer uploads against bank-side statement records, compare UTRs and hold sizes,
              request clarifications, or escalate reviewed dossiers to the Investigating Officer.
            </p>
          </div>
        </div>
      </section>

      {activeMatch && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-gradient-to-r from-[#0F2942] to-[#1E40AF] px-6 py-4 text-white shadow-sm">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-blue-200">
              Present Active Case Ready for Bank Review
            </div>
            <div className="mt-0.5 text-base font-bold">
              {activeMatch.scenario_id ? `[${activeMatch.scenario_id}] ` : ""}
              {cleanDisplayLabel(activeMatch.title)}
            </div>
            <div className="mt-0.5 font-mono text-xs text-blue-100">
              {activeMatch.id} · {formatWorkflowStatus(activeMatch.status)}
            </div>
          </div>
          <Link
            to={`/bank/cases/${activeMatch.id}`}
            onClick={() => setActiveCaseId(activeMatch.id)}
            className="rounded-xl bg-white px-4 py-2 text-xs font-bold text-[#0F2942] shadow-xs transition hover:bg-blue-50"
          >
            Open Present Case Review →
          </Link>
        </section>
      )}

      <div className="grid gap-4 sm:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Authorized Bank Cases
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900">{cases.length}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            New Submissions
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900">{newCount}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Pending / Doc Requested
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900">{pendingCount}</div>
        </div>
        <div className="lg-card p-4">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Forwarded / Support Flags
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900">
            {forwardedCount} escalated · {openTicketsCount} help
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          {error}
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-6 py-4">
          <h2 className="text-base font-bold text-slate-900">Cases for Review</h2>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter queue by bank"
              value={bankFilter}
              onChange={(e) => setBankFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
            >
              <option value="ALL">All Banks</option>
              {MAJOR_INDIAN_BANKS.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["ALL", "All"],
                  ["NEW", "New Submissions"],
                  ["PENDING", "Pending Review"],
                  ["FORWARDED", "Escalated"],
                  ["COMPLETED", "Completed"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                    filter === key
                      ? "border-blue-600 bg-blue-600 text-white shadow-xs"
                      : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-blue-50/60"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading ? (
          <div className="p-6 text-sm text-slate-600">Loading bank queue...</div>
        ) : filtered.length === 0 ? (
          <div className="p-6 text-sm text-slate-600">
            No cases match this queue filter for {cleanDisplayLabel(user.bank_name)}.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-6 py-3">Case &amp; UTR</th>
                  <th className="px-4 py-3">Bank</th>
                  <th className="px-4 py-3">AI Pre-Check</th>
                  <th className="px-4 py-3 text-right">Held / Disputed</th>
                  <th className="px-4 py-3">Workflow Status</th>
                  <th className="px-6 py-3 text-right">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {filtered.map((c) => {
                  const ticket = getOpenSupportTicketForCase(c.id);
                  const aiStage = inferRowAiStage(c);
                  return (
                  <tr key={c.id}>
                    <td className="px-6 py-4">
                      <div className="font-semibold text-[#0F2942]">
                        {cleanDisplayLabel(c.title)}
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-slate-500">
                        {c.id} · {c.disputed_utr ?? "No UTR"} ·{" "}
                        {c.notice_type ? formatNoticeType(c.notice_type) : "No Notice"}
                      </div>
                      {ticket && (
                        <span className="mt-1.5 inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                          Needs Manual Assistance · #{ticket.ticketId}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-4 text-xs font-medium text-slate-800">
                      {cleanDisplayLabel(c.assigned_bank) || "—"}
                    </td>
                    <td className="px-4 py-4">
                      <AiVerificationBadge stage={aiStage} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-right font-semibold text-slate-900">
                      <div>{formatInr(c.held_amount)}</div>
                      <div className="text-xs font-normal text-slate-600">
                        of {formatInr(c.disputed_amount)}
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${workflowStatusBadgeClasses(c.status)}`}
                      >
                        {formatWorkflowStatus(c.status)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-6 py-4 text-right">
                      <Link
                        to={`/bank/cases/${c.id}`}
                        onClick={() => setActiveCaseId(c.id)}
                        className="lg-btn-primary px-3.5 py-2 text-xs"
                      >
                        Open Review
                      </Link>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
