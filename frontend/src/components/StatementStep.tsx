import { useState } from "react";
import { uploadStatement } from "../api";
import { useLanguage } from "../i18n/translations";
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
import { DocumentIntakeDropzone } from "./DocumentIntakeDropzone";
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
  const { t } = useLanguage();
  const [file, setFile] = useState<File | null>(null);
  const [pasteCsvText, setPasteCsvText] = useState("");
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

  async function uploadCsvFile(selected: File) {
    setUploading(true);
    setError(null);
    setUploadSuccess(null);
    try {
      const uploadedSize = selected.size;
      const updated = await uploadStatement(
        caseData.id,
        selected,
        accountLabel.trim(),
        amountUnit
      );
      const evalRes = evaluateStatementVerification(updated.statement, uploadedSize);
      setAiResult(evalRes);
      saveStatementVerification(caseData.id, evalRes);
      onCaseUpdated(updated);
      setFile(null);
      setPasteCsvText("");
      setUploadSuccess(t("stmt.uploadSuccess"));
    } catch (err) {
      const failedEval = evaluateStatementVerification(null, selected.size);
      setAiResult(failedEval);
      saveStatementVerification(caseData.id, failedEval);
      setError(err instanceof Error ? err.message : "Statement upload failed.");
    } finally {
      setUploading(false);
    }
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!file) {
      setError("Please select a CSV statement file first.");
      return;
    }
    await uploadCsvFile(file);
  }

  async function handleUploadPastedCsv() {
    if (!pasteCsvText.trim()) return;
    const csvFile = new File([pasteCsvText.trim()], "pasted_statement.csv", {
      type: "text/csv",
    });
    await uploadCsvFile(csvFile);
  }

  const stmt = caseData.statement;
  const previewRows = stmt ? stmt.rows.slice(0, 10) : [];
  const trustInfo = stmt ? explainSourceTrust(stmt.source_trust) : null;

  return (
    <div className="space-y-4">
      <section className="lg-card p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
              <UploadCloudIcon className="h-5 w-5" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold text-[#0F2942]">
                  {t("stmt.title")}
                </h2>
                <FieldRequirementBadge />
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4">
          <HelpExampleDrawer buttonLabel={t("stmt.helpBtn")}>
            <ol className="list-decimal space-y-1.5 pl-5 text-slate-800">
              <li>{t("stmt.help1")}</li>
              <li>{t("stmt.help2")}</li>
              <li>{t("stmt.help3")}</li>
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
                    {t("stmt.attached")} {formatSourceTrust(stmt.source_trust)}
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
                <div className="font-bold text-[#0F2942]">
                  {t("stmt.entries", { count: stmt.rows.length })}
                </div>
                {stmt.filename && <div className="font-mono text-xs">{stmt.filename}</div>}
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-[15px] font-bold text-[#0F2942]">
                {t("stmt.previewHeading", { shown: previewRows.length, total: stmt.rows.length })}
              </h3>
              <div className="overflow-x-auto rounded-xl border-[1.5px] border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                  <thead className="bg-[#EEF2F6] text-xs font-bold uppercase text-slate-700">
                    <tr>
                      <th className="px-3 py-2.5">{t("stmt.colDate")}</th>
                      <th className="px-3 py-2.5">{t("stmt.colRef")}</th>
                      <th className="px-3 py-2.5">{t("stmt.colParty")}</th>
                      <th className="px-3 py-2.5 text-right">{t("stmt.colOut")}</th>
                      <th className="px-3 py-2.5 text-right">{t("stmt.colIn")}</th>
                      <th className="px-3 py-2.5 text-right">{t("stmt.colBalance")}</th>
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
            {t("stmt.noneBanner")}
          </div>
        )}

        <form
          onSubmit={handleUpload}
          className="mt-4 space-y-4 rounded-xl border-[1.5px] border-slate-200 bg-[#F4F6F9]/80 p-5"
        >
          <h3 className="text-base font-bold text-[#0F2942]">
            {stmt ? t("stmt.replaceHeading") : t("stmt.attachHeading")}
          </h3>

          <DocumentIntakeDropzone
            accept=".csv,.txt"
            selectedFile={file}
            onFileSelected={(picked) => {
              setFile(picked);
              void uploadCsvFile(picked);
            }}
            pasteText={pasteCsvText}
            onPasteTextChange={setPasteCsvText}
            onSubmitPasteText={() => void handleUploadPastedCsv()}
            pastePlaceholder="date,ref,counterparty,debit,credit,balance"
            submitPasteLabel={t("intake.csvUploadText")}
            busy={uploading}
            busyLabel={t("stmt.uploading")}
            pasteTextareaId="stmt-paste"
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="stmt-unit" className="text-[15px] font-semibold text-slate-900">
                  {t("stmt.amountsShown")}
                </label>
                <FieldRequirementBadge />
              </div>
              <select
                id="stmt-unit"
                value={amountUnit}
                onChange={(e) => setAmountUnit(e.target.value as "paise" | "rupees")}
                className="lg-input mt-2"
              >
                <option value="rupees">{t("stmt.unitRupees")}</option>
                <option value="paise">{t("stmt.unitPaise")}</option>
              </select>
            </div>
            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="stmt-label" className="text-[15px] font-semibold text-slate-900">
                  {t("stmt.nickname")}
                </label>
                <FieldRequirementBadge />
              </div>
              <input
                id="stmt-label"
                type="text"
                value={accountLabel}
                onChange={(e) => setAccountLabel(e.target.value)}
                placeholder={t("stmt.nicknamePlaceholder")}
                className="lg-input mt-2"
              />
            </div>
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
          {file && (
            <button
              type="submit"
              disabled={uploading}
              className="lg-btn-secondary border-blue-300 text-blue-700 hover:bg-blue-50"
            >
              {uploading ? t("stmt.uploading") : t("stmt.uploadBtn")}
            </button>
          )}
        </form>
      </section>

      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="lg-btn-secondary px-5 py-3 text-base"
        >
          {t("stmt.back")}
        </button>
        <button
          type="button"
          onClick={onNext}
          className="lg-btn-primary px-7 py-3.5 text-base"
        >
          {stmt ? t("stmt.saveNext") : t("stmt.skipNext")}
        </button>
      </div>
    </div>
  );
}
