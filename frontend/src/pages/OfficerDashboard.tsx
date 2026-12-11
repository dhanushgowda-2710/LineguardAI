import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getActiveCaseId, listCases, setActiveCaseId } from "../api";
import { ShieldCheckIcon } from "../components/Icons";
import { useLanguage, type TranslationKey } from "../i18n/translations";
import type { CaseSummaryItem, UserAccount } from "../types";
import { getOpenSupportTicketForCase } from "../utils/aiDocVerifier";
import {
  cleanDisplayLabel,
  formatNoticeType,
  formatWorkflowStatus,
  workflowStatusBadgeClasses,
} from "../utils/display";
import { formatInr } from "../utils/money";

interface OfficerDashboardProps {
  user: UserAccount;
}

export function OfficerDashboard({ user }: OfficerDashboardProps) {
  const { t } = useLanguage();
  const [cases, setCases] = useState<CaseSummaryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const activeCaseId = getActiveCaseId();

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
        if (active) setError(err.message || "Could not load forwarded cases.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user.id]);

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
            <ShieldCheckIcon className="h-5 w-5" />
          </span>
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-amber-800">
              {t("officer.portalEyebrow")} · {cleanDisplayLabel(user.department)}
            </div>
            <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-[#0F2942]">
              {t("officer.queueTitle")}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {t("officer.queueSub")}
            </p>
          </div>
        </div>
      </section>

      {activeCaseId && cases.find((c) => c.id === activeCaseId) && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-gradient-to-r from-[#0F2942] to-[#1E40AF] px-6 py-4 text-white shadow-sm">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-blue-200">
              {t("officer.queueTitle")}
            </div>
            <div className="mt-0.5 text-base font-bold">
              {cleanDisplayLabel(cases.find((c) => c.id === activeCaseId)!.title)}
            </div>
            <div className="mt-0.5 font-mono text-xs text-blue-100">
              {activeCaseId} ·{" "}
              {t(`status.${cases.find((c) => c.id === activeCaseId)!.status}` as TranslationKey) ||
                formatWorkflowStatus(cases.find((c) => c.id === activeCaseId)!.status)}
            </div>
          </div>
          <Link
            to={`/officer/cases/${activeCaseId}`}
            onClick={() => setActiveCaseId(activeCaseId)}
            className="rounded-xl bg-white px-4 py-2 text-xs font-bold text-[#0F2942] shadow-xs transition hover:bg-blue-50"
          >
            {t("officer.examineActive")}
          </Link>
        </section>
      )}

      {error && (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {error}
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-6 py-4">
          <h2 className="text-base font-bold text-slate-900">
            {t("nav.forwardedCases")} ({cases.length})
          </h2>
        </div>

        {loading ? (
          <div className="p-6 text-sm text-slate-600">Loading forwarded evidence packages...</div>
        ) : cases.length === 0 ? (
          <div className="p-6 text-sm text-slate-600">
            No cases have been forwarded to your department yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-6 py-3">Case &amp; UTR</th>
                  <th className="px-4 py-3">Forwarding Bank</th>
                  <th className="px-4 py-3">Hold Type</th>
                  <th className="px-4 py-3 text-right">Disputed / Held</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-6 py-3 text-right">Package</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {cases.map((c) => {
                  const ticket = getOpenSupportTicketForCase(c.id);
                  return (
                  <tr key={c.id}>
                    <td className="px-6 py-4">
                      <div className="font-semibold text-slate-900">
                        {cleanDisplayLabel(c.title)}
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-slate-500">
                        {c.id} · {c.disputed_utr ?? "—"}
                      </div>
                      {ticket && (
                        <span className="mt-1.5 inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                          Needs Manual Assistance · #{ticket.ticketId}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-4 text-slate-700">
                      {cleanDisplayLabel(c.assigned_bank) || "—"}
                    </td>
                    <td className="px-4 py-4 text-slate-700">
                      {c.notice_type ? formatNoticeType(c.notice_type) : "—"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 text-right text-slate-800">
                      {formatInr(c.disputed_amount)} / {formatInr(c.held_amount)}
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
                        to={`/officer/cases/${c.id}`}
                        onClick={() => setActiveCaseId(c.id)}
                        className="lg-btn-primary px-3.5 py-2 text-xs"
                      >
                        {t("officer.examinePackage")}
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
