import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { Case } from "../types";
import { formatInr } from "../utils/money";

interface BalanceTimelineProps {
  caseData: Case;
  disputedTotalPaise: number;
}

interface TimelinePoint {
  ts: number;
  date: string;
  balanceRupees: number;
  balancePaise: number;
  amountPaise: number;
  amountKind: "Credit" | "Debit" | "Balance";
  ref: string;
}

function parseTimestamp(dateStr: string, timeStr: string | null): number {
  const safeTime = timeStr && /^\d{2}:\d{2}(:\d{2})?$/.test(timeStr) ? timeStr : "12:00:00";
  return Date.parse(`${dateStr}T${safeTime}Z`);
}

function formatAxisDate(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(5, 10);
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: TimelinePoint }>;
}

function BalanceTooltip({ active, payload }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0].payload;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-md">
      <div className="font-semibold text-slate-900">Date: {pt.date}</div>
      <div className="mt-1 text-slate-700">
        Balance: <span className="font-semibold text-slate-900">{formatInr(pt.balancePaise)}</span>
      </div>
      <div className="text-slate-700">
        {pt.amountKind}: <span className="font-semibold">{formatInr(pt.amountPaise)}</span>
      </div>
      <div className="mt-1 font-mono text-[11px] text-slate-600">Ref: {pt.ref}</div>
    </div>
  );
}

export function BalanceTimeline({ caseData, disputedTotalPaise }: BalanceTimelineProps) {
  const rows = caseData.statement?.rows ?? [];
  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
        No bank statement rows are available to draw a balance timeline.
      </div>
    );
  }

  const points: TimelinePoint[] = rows.map((row) => ({
    ts: parseTimestamp(row.date, row.time),
    date: row.date,
    balanceRupees: row.balance / 100,
    balancePaise: row.balance,
    amountPaise: row.credit > 0 ? row.credit : row.debit,
    amountKind: row.credit > 0 ? "Credit" : row.debit > 0 ? "Debit" : "Balance",
    ref: row.ref,
  }));

  const disputedUtrs = new Set<string>(
    caseData.notice?.complaints?.map((c) => c.utr) ?? []
  );
  if (caseData.disputed_utr) disputedUtrs.add(caseData.disputed_utr);

  const creditRow = rows.find((r) => r.credit > 0 && disputedUtrs.has(r.ref)) ?? null;
  const creditTs = creditRow ? parseTimestamp(creditRow.date, creditRow.time) : null;

  const holdDateStr = caseData.notice?.placed_on ?? null;
  const holdTs = holdDateStr ? parseTimestamp(holdDateStr, "12:00:00") : null;

  const minTs = points[0].ts;
  const maxDataTs = points[points.length - 1].ts;
  const maxTs = holdTs !== null && holdTs > maxDataTs ? holdTs : maxDataTs;
  const disputedRupees = disputedTotalPaise / 100;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 text-xs text-slate-700">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-900" />
          <span>Running Balance</span>
        </span>
        {creditRow && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-sky-900">
            <span className="h-3 w-0.5 bg-sky-700" />
            <span>Disputed Credit ({creditRow.date})</span>
          </span>
        )}
        {holdDateStr && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-rose-900">
            <span className="h-3 w-0.5 bg-rose-700" />
            <span>Hold Placed ({holdDateStr})</span>
          </span>
        )}
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-amber-900">
          <span className="w-3 border-t-2 border-dashed border-amber-700" />
          <span>Disputed Total ({formatInr(disputedTotalPaise)})</span>
        </span>
      </div>

      <div className="h-84 w-full rounded-xl border border-slate-200 bg-white p-4">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 28, right: 44, left: 16, bottom: 8 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis
              dataKey="ts"
              type="number"
              domain={[minTs, maxTs]}
              tickFormatter={formatAxisDate}
              tick={{ fontSize: 12, fill: "#475569" }}
            />
            <YAxis
              tickFormatter={(val: number) => formatInr(Math.round(val * 100))}
              tick={{ fontSize: 12, fill: "#475569" }}
              width={90}
            />
            <Tooltip content={<BalanceTooltip />} />
            <Line
              type="monotone"
              dataKey="balanceRupees"
              stroke="#0f172a"
              strokeWidth={2}
              dot={{ r: 2 }}
              activeDot={{ r: 5 }}
              isAnimationActive={false}
            />
            <ReferenceLine
              y={disputedRupees}
              stroke="#b45309"
              strokeDasharray="6 4"
              label={{
                value: `Disputed ${formatInr(disputedTotalPaise)}`,
                position: "insideBottomLeft",
                fill: "#92400e",
                fontSize: 11,
              }}
            />
            {creditTs !== null && (
              <ReferenceLine
                x={creditTs}
                stroke="#0369a1"
                strokeWidth={2}
                label={{
                  value: "Disputed Credit",
                  position: "top",
                  fill: "#0369a1",
                  fontSize: 11,
                }}
              />
            )}
            {holdTs !== null && (
              <ReferenceLine
                x={holdTs}
                stroke="#be123c"
                strokeWidth={2}
                label={{
                  value: "Hold Date",
                  position: "top",
                  fill: "#be123c",
                  fontSize: 11,
                }}
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>

      <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-medium text-slate-800">
        The line shows the account balance. It does not show which rupees are which.
      </p>
    </div>
  );
}
