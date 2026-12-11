import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { analyzeCase, getAnalysis, getCase, loadDemoScenario } from "../api";
import { StatusChip } from "../components/StatusChip";
import type { AnalysisResult, Case } from "../types";
import { cleanDisplayLabel } from "../utils/display";
import { formatInr } from "../utils/money";

interface DemoStop {
  scenarioId: "S1" | "S3" | "S4";
  headline: string;
  caption: string;
}

const DEMO_TOUR: DemoStop[] = [
  {
    scenarioId: "S1",
    headline: "S1 — Genuine Merchant vs. Oversized Freeze",
    caption:
      "₹1,20,000 frozen over a ₹450 disputed UPI credit with a consistent uploaded bill (CLAIMED) and ₹1,19,550 excess hold.",
  },
  {
    scenarioId: "S3",
    headline: "S3 — Conflicting Bill Caught Deterministically",
    caption:
      "Same ₹15,000 amount, but the bill date is after the payment and names a different customer — flagged CONFLICTING.",
  },
  {
    scenarioId: "S4",
    headline: "S4 — Large Dispute (₹75,000) Threshold Check",
    caption:
      "Dispute is at or above ₹50,000, so deadline notes state that no automatic 90-day timeline was found.",
  },
];

export function Demo() {
  const [index, setIndex] = useState(0);
  const [caseData, setCaseData] = useState<Case | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const current = DEMO_TOUR[index];

  useEffect(() => {
    let active = true;
    const seededId = `demo-${current.scenarioId.toLowerCase()}`;

    async function loadStop() {
      setLoading(true);
      setError(null);
      try {
        let loadedCase: Case;
        try {
          loadedCase = await getCase(seededId);
        } catch {
          loadedCase = await loadDemoScenario(current.scenarioId);
        }
        let loadedAnalysis: AnalysisResult;
        if (loadedCase.has_analysis) {
          loadedAnalysis = await getAnalysis(loadedCase.id);
        } else {
          loadedAnalysis = await analyzeCase(loadedCase.id);
        }
        if (!active) return;
        setCaseData(loadedCase);
        setAnalysis(loadedAnalysis);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "Could not load demo scenario.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadStop();
    return () => {
      active = false;
    };
  }, [current.scenarioId]);

  const isLast = index === DEMO_TOUR.length - 1;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Guided Walkthrough · {index + 1} of {DEMO_TOUR.length}
              </span>
              <StatusChip status="SAMPLE" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {current.headline}
            </h1>
            <p className="text-base text-slate-700">{current.caption}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={index === 0 || loading}
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
              className="cursor-pointer rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => setIndex((i) => (i + 1) % DEMO_TOUR.length)}
              className="cursor-pointer rounded-xl bg-slate-900 px-5 py-2 text-sm font-semibold text-white shadow-xs hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:opacity-50"
            >
              {isLast ? "Restart tour (S1)" : "Next scenario"}
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2">
          {DEMO_TOUR.map((stop, idx) => (
            <button
              key={stop.scenarioId}
              type="button"
              onClick={() => setIndex(idx)}
              className={`cursor-pointer rounded-xl border px-3 py-2 text-left text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 ${
                idx === index
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              {stop.scenarioId}: {stop.headline.split("—")[1]?.trim()}
            </button>
          ))}
        </div>
      </section>

      {loading && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-base text-slate-600 shadow-sm">
          Loading {current.scenarioId}...
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          {error}
        </div>
      )}

      {!loading && caseData && analysis && (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Hold Check
              </div>
              <div className="mt-1.5 text-lg font-bold text-slate-900">
                {formatInr(analysis.hold_check.held_amount)} held vs.{" "}
                {formatInr(analysis.hold_check.disputed_total)} disputed
              </div>
              <p className="mt-1.5 text-sm text-slate-700">{analysis.hold_check.summary}</p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Coverage Check
              </div>
              <div className="mt-1.5 text-lg font-bold text-slate-900">
                Lowest: {formatInr(analysis.coverage.lowest_balance)}
              </div>
              <p className="mt-1.5 text-sm text-slate-700">{analysis.coverage.summary}</p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Deadlines
                </span>
                <StatusChip status="UNVERIFIED" />
              </div>
              <ul className="mt-2 space-y-1.5 text-sm text-slate-700">
                {analysis.deadline_notes.map((n) => (
                  <li key={n.id || n.text}>
                    {n.date ? <strong>{n.date}: </strong> : null}
                    {n.text}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-bold text-slate-900">
                Evidence Ledger ({cleanDisplayLabel(caseData.title)})
              </h2>
              <div className="flex flex-wrap gap-2">
                <Link
                  to={`/case/${caseData.id}?step=5`}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
                >
                  Open in Workspace
                </Link>
                <Link
                  to={`/report/${caseData.id}`}
                  className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
                >
                  Open Report &amp; PDFs
                </Link>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5">Subject</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">What is verified</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {analysis.ledger.map((item) => (
                    <tr key={item.id}>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{item.subject}</td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <StatusChip status={item.status} />
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">
                        {cleanDisplayLabel(item.verified_what)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
