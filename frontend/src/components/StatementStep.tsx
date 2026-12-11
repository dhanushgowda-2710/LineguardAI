import { useState } from "react";
import { uploadStatement } from "../api";
import type { Case, SourceTrust } from "../types";
import {
  evaluateStatementVerification,
  getCaseAiVerification,
  saveStatementVerification,
  type DocVerificationResult,
} from "../utils/aiDocVerifier";
import { cleanDisplayLabel, formatSourceTrust } from "../utils/display";
import { formatInr } from "../utils/money";
import { AiVerificationCallout } from "./AiVerificationBadge";
import { FieldRequirementBadge, HelpExampleDrawer } from "./FieldBadge";
import { UploadCloudIcon } from "./Icons";
import { StatusChip } from "./StatusChip";

interface StatementStepProps {
  caseData: Case;
  onCaseUpdated: (updated: Case) => void;
  onBack: () => void;
  onNext: () => void;
}

function explainSourceTrust(trust: SourceTrust): { label: string; explanation: string } {
  if (trust === "BANK_FEED_SIMULATED") {
    return {
      label: "Bank Feed Record",
      explanation: "Provided from bank records: matching payments count as VERIFIED.",
    };
  }
  if (trust === "BANK_SIGNED_PDF_VALID") {
    return {
      label: "Signed Bank Statement",
      explanation: "Official signed bank file: matching payments count as VERIFIED.",
    };
  }
  return {
    label: "Account Holder Upload",
    explanation:
      "Uploaded by you: helpful for organising your dates and bills, while your bank will double-check their own record.",
  };
}

export function StatementStep({
  caseData,
  onCaseUpdated,
  onBack,
  onNext,
}: StatementStepProps) {
  const [file, setFile] = useState<File | null>(null);
  const [accountLabel, setAccountLabel] = useState(
    cleanDisplayLabel(caseData.statement?.account_label)
  );
  const [amountUnit, setAmountUnit] = useState<"paise" | "rupees">("rupees");
  const [uploading, setUploading] = useState(false);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<DocVerificationResult | null>(() => {
    const stored = getCaseAiVerification(caseData.id).statement;
    if (stored) return stored;
    return caseData.statement ? evaluateStatementVerification(caseData.statement) : null;
  });

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!file) {
      setError("Please select a CSV statement file first.");
      return;
    }
    setUploading(true);
    setError(null);
    setUploadSuccess(null);
    try {
      const uploadedSize = file.size;
      const updated = await uploadStatement(
        caseData.id,
        file,
        accountLabel.trim(),
        amountUnit
      );
      const evalRes = evaluateStatementVerification(updated.statement, uploadedSize);
      setAiResult(evalRes);
      saveStatementVerification(caseData.id, evalRes);
      onCaseUpdated(updated);
      setFile(null);
      setUploadSuccess("Passbook / Statement CSV uploaded! Preview shown above.");
    } catch (err) {
      const failedEval = evaluateStatementVerification(null, file.size);
      setAiResult(failedEval);
      saveStatementVerification(caseData.id, failedEval);
      setError(err instanceof Error ? err.message : "Statement upload failed.");
    } finally {
      setUploading(false);
    }
  }

  const stmt = caseData.statement;
  const previewRows = stmt ? stmt.rows.slice(0, 10) : [];
  const trustInfo = stmt ? explainSourceTrust(stmt.source_trust) : null;

  return (
    <div className="space-y-6">
      <section className="lg-card p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
              <UploadCloudIcon className="h-5 w-5" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold text-[#0F2942]">
                  Step 3: Add Your Bank Passbook File (CSV)
                </h2>
                <FieldRequirementBadge />
              </div>
              <p className="mt-1 text-base text-slate-700">
                If you downloaded your statement CSV from netbanking, attach it here. Don&apos;t
                have a CSV file? No problem—you can skip this step and your bank reviewer will check
                their bank records directly.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-4">
          <HelpExampleDrawer buttonLabel="Need Help? Where do I get a CSV statement?">
            <ol className="list-decimal space-y-1.5 pl-5 text-slate-800">
              <li>Open your bank&apos;s app or website → Go to <strong>Account Statement</strong>.</li>
              <li>Pick the last <strong>90 days</strong> and choose <strong>Download as CSV</strong> (not PDF).</li>
              <li>If you only have a PDF or paper passbook, click <strong>Skip for Now &amp; Continue →</strong> below.</li>
            </ol>
          </HelpExampleDrawer>
        </div>

        {stmt && trustInfo ? (
          <div className="mt-5 space-y-4">
            {aiResult && <AiVerificationCallout result={aiResult} />}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[15px] font-bold text-[#0F2942]">
                    Attached: {formatSourceTrust(stmt.source_trust)}
                  </span>
                  {stmt.source_trust === "USER_UPLOAD" ? (
                    <StatusChip status="CLAIMED" />
                  ) : (
                    <StatusChip status="VERIFIED" />
                  )}
                </div>
                <p className="text-sm text-slate-700">{trustInfo.explanation}</p>
              </div>
              <div className="text-right text-sm text-slate-700">
                <div className="font-bold text-[#0F2942]">{stmt.rows.length} entries</div>
                {stmt.filename && <div className="font-mono text-xs">{stmt.filename}</div>}
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-[15px] font-bold text-[#0F2942]">
                First {previewRows.length} entries from your statement ({stmt.rows.length} total)
              </h3>
              <div className="overflow-x-auto rounded-xl border-[1.5px] border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                  <thead className="bg-[#EEF2F6] text-xs font-bold uppercase text-slate-700">
                    <tr>
                      <th className="px-3 py-2.5">Date</th>
                      <th className="px-3 py-2.5">Ref / UTR</th>
                      <th className="px-3 py-2.5">Paid By / Paid To</th>
                      <th className="px-3 py-2.5 text-right">Money Out</th>
                      <th className="px-3 py-2.5 text-right">Money In</th>
                      <th className="px-3 py-2.5 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {previewRows.map((row, idx) => (
                      <tr key={`${row.ref}-${idx}`}>
                        <td className="whitespace-nowrap px-3 py-2.5 font-medium text-slate-900">{row.date}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-slate-700">
                          {row.ref}
                        </td>
                        <td className="px-3 py-2.5 text-slate-800">
                          {cleanDisplayLabel(row.counterparty || row.description)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-slate-800">
                          {row.debit > 0 ? formatInr(row.debit) : "—"}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-slate-800">
                          {row.credit > 0 ? formatInr(row.credit) : "—"}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold text-[#0F2942]">
                          {formatInr(row.balance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-5 rounded-xl border-[1.5px] border-blue-200 bg-blue-50/50 p-4 text-[15px] text-[#0F2942]">
            No passbook CSV attached yet. You can upload one below, or click{" "}
            <strong>Skip for Now &amp; Continue →</strong> to move ahead directly.
          </div>
        )}

        <form
          onSubmit={handleUpload}
          className="mt-6 space-y-4 rounded-xl border-[1.5px] border-slate-200 bg-[#F4F6F9]/80 p-5"
        >
          <h3 className="text-base font-bold text-[#0F2942]">
            {stmt ? "Replace Passbook CSV File" : "Attach Passbook / Statement CSV File"}
          </h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="stmt-file" className="text-[15px] font-semibold text-slate-900">
                  Choose CSV file (max 5 MB)
                </label>
                <FieldRequirementBadge />
              </div>
              <input
                id="stmt-file"
                type="file"
                accept=".csv"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="mt-2 block w-full text-sm font-medium text-slate-700 file:mr-3 file:cursor-pointer file:rounded-lg file:border-[1.5px] file:border-blue-300 file:bg-white file:px-3.5 file:py-2 file:text-sm file:font-semibold file:text-blue-700 hover:file:bg-blue-50"
              />
            </div>
            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="stmt-unit" className="text-[15px] font-semibold text-slate-900">
                  Amounts shown in file
                </label>
                <FieldRequirementBadge />
              </div>
              <select
                id="stmt-unit"
                value={amountUnit}
                onChange={(e) => setAmountUnit(e.target.value as "paise" | "rupees")}
                className="lg-input mt-2"
              >
                <option value="rupees">Rupees (normal: e.g. 450 or 450.00)</option>
                <option value="paise">Paise (e.g. 45000)</option>
              </select>
            </div>
          </div>
          <div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="stmt-label" className="text-[15px] font-semibold text-slate-900">
                Account Nickname
              </label>
              <FieldRequirementBadge />
            </div>
            <input
              id="stmt-label"
              type="text"
              value={accountLabel}
              onChange={(e) => setAccountLabel(e.target.value)}
              placeholder="e.g. Shop Current Account"
              className="lg-input mt-2"
            />
          </div>
          {uploadSuccess && (
            <div
              role="status"
              className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-[15px] font-semibold text-emerald-800"
            >
              {uploadSuccess}
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-[15px] font-medium text-rose-700"
            >
              {error}
            </div>
          )}
          {!stmt && aiResult && <AiVerificationCallout result={aiResult} />}
          <button
            type="submit"
            disabled={uploading || !file}
            className="lg-btn-secondary border-blue-300 text-blue-700 hover:bg-blue-50"
          >
            {uploading ? "Uploading CSV..." : "Upload Statement CSV"}
          </button>
        </form>
      </section>

      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="lg-btn-secondary px-5 py-3 text-base"
        >
          ← Back
        </button>
        <button
          type="button"
          onClick={onNext}
          className="lg-btn-primary px-7 py-3.5 text-base"
        >
          {stmt ? "Save & Go to Next Step →" : "Skip for Now & Continue →"}
        </button>
      </div>
    </div>
  );
}
