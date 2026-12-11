import { useState } from "react";
import { extractInvoice, uploadSupportingDoc } from "../api";
import { useLanguage } from "../i18n/translations";
import type { Case, DocKind, ExtractedInvoice } from "../types";
import {
  evaluateDocVerification,
  getCaseAiVerification,
  saveDocVerification,
  type DocVerificationResult,
} from "../utils/aiDocVerifier";
import { cleanDisplayLabel } from "../utils/display";
import { formatInr, paiseToRupeesText, parseRupeesToPaise } from "../utils/money";
import { AiVerificationBadge, AiVerificationCallout } from "./AiVerificationBadge";
import { DocumentIntakeDropzone } from "./DocumentIntakeDropzone";
import {
  FieldCueBadge,
  FieldRequirementBadge,
  HelpExampleDrawer,
} from "./FieldBadge";
import { SparklesIcon, UploadCloudIcon } from "./Icons";
import { StatusChip } from "./StatusChip";

interface DocsStepProps {
  caseData: Case;
  analyzing: boolean;
  analyzeError: string | null;
  onCaseUpdated: (updated: Case) => void;
  onBack: () => void;
  onRunAnalyze: () => void;
  nextButtonLabel?: string;
}

type DocFieldKey = "doc_kind" | "invoice_no" | "date" | "customer_name" | "utr" | "amount";

const EXAMPLE_BILL_TEXT =
  "Tax Invoice\nInvoice No: INV-2026-884\nDate: 2026-03-12\n" +
  "Customer Name: Meera Traders\nPayment UTR: 604512349876\nGrand Total: ₹2,500";

export function DocsStep({
  caseData,
  analyzing,
  analyzeError,
  onCaseUpdated,
  onBack,
  onRunAnalyze,
  nextButtonLabel,
}: DocsStepProps) {
  const { t } = useLanguage();
  const resolvedNextLabel = nextButtonLabel ?? t("docs.continueSend");
  const [pasteText, setPasteText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [extractInfo, setExtractInfo] = useState<string | null>(null);
  const [proposal, setProposal] = useState<ExtractedInvoice | null>(null);

  const [docKind, setDocKind] = useState<DocKind>("INVOICE");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [docDate, setDocDate] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [docUtr, setDocUtr] = useState("");
  const [amountRupees, setAmountRupees] = useState("");

  const [uploading, setUploading] = useState(false);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [aiDraftResult, setAiDraftResult] = useState<DocVerificationResult | null>(null);

  async function runBillExtraction(input: { text?: string; file?: File }) {
    setExtracting(true);
    setExtractError(null);
    setExtractInfo(null);
    try {
      const res = await extractInvoice(input);
      setProposal(res);
      if (res.status_flag) setExtractError(res.status_flag);

      if (
        res.doc_kind.value === "INVOICE" ||
        res.doc_kind.value === "POS" ||
        res.doc_kind.value === "DELIVERY" ||
        res.doc_kind.value === "OTHER"
      ) {
        setDocKind(res.doc_kind.value);
      }
      if (res.invoice_no.value !== null) setInvoiceNo(res.invoice_no.value);
      if (res.date.value !== null) setDocDate(res.date.value);
      if (res.customer_name.value !== null) {
        setCustomerName(cleanDisplayLabel(res.customer_name.value));
      }
      if (res.utr.value !== null) setDocUtr(res.utr.value);
      if (res.amount_paise.value !== null) {
        setAmountRupees(paiseToRupeesText(res.amount_paise.value));
      }
      if (!res.status_flag) {
        setExtractInfo(t("docs.extractDone"));
      }

      const evalRes = evaluateDocVerification({
        fileSize: input.file?.size,
        filename: input.file?.name,
        rawText: input.text,
        extracted: res,
        values: {
          invoiceNo: res.invoice_no.value ?? invoiceNo,
          date: res.date.value ?? docDate,
          amountPaise: res.amount_paise.value ?? parseRupeesToPaise(amountRupees),
          customerName: res.customer_name.value ?? customerName,
          utr: res.utr.value ?? docUtr,
        },
      });
      setAiDraftResult(evalRes);
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : "Could not extract bill fields.");
    } finally {
      setExtracting(false);
    }
  }

  async function handleExtractBill() {
    if (!file && !pasteText.trim()) {
      setExtractError("Choose a bill file or paste bill text above first.");
      return;
    }
    await runBillExtraction(file ? { file } : { text: pasteText.trim() });
  }

  async function handleTryExampleBill() {
    setPasteText(EXAMPLE_BILL_TEXT);
    await runBillExtraction({ text: EXAMPLE_BILL_TEXT });
  }

  async function handleAttachDoc(e: React.FormEvent) {
    e.preventDefault();
    if (!file) {
      setUploadError("Please choose a photo or PDF file from your phone/computer to attach.");
      return;
    }
    const paise = amountRupees.trim() ? parseRupeesToPaise(amountRupees) : null;
    if (amountRupees.trim() && paise === null) {
      setUploadError("Please enter a valid amount in rupees (e.g. 450) or leave it blank.");
      return;
    }

    setUploading(true);
    setUploadError(null);
    setUploadSuccess(null);
    try {
      const uploadedSize = file.size;
      const uploadedName = file.name;
      const updated = await uploadSupportingDoc(caseData.id, {
        file,
        kind: docKind,
        invoiceNo: invoiceNo.trim() || undefined,
        date: docDate.trim() || undefined,
        amountPaise: paise,
        customerName: customerName.trim() || undefined,
        utr: docUtr.trim() || undefined,
        proposedJson: proposal ? (proposal as unknown as Record<string, unknown>) : null,
        extractionMode: proposal?.ai_mode ?? null,
      });
      const latestDoc = updated.supporting_docs[updated.supporting_docs.length - 1];
      const evalRes = evaluateDocVerification({
        fileSize: uploadedSize,
        filename: uploadedName,
        rawText: pasteText || undefined,
        extracted: proposal,
        values: {
          invoiceNo: invoiceNo.trim(),
          date: docDate.trim(),
          amountPaise: paise,
          customerName: customerName.trim(),
          utr: docUtr.trim(),
        },
      });
      if (latestDoc) {
        saveDocVerification(caseData.id, latestDoc.id, evalRes);
      }
      setAiDraftResult(evalRes);
      onCaseUpdated(updated);
      setFile(null);
      setPasteText("");
      setProposal(null);
      setInvoiceNo("");
      setDocDate("");
      setCustomerName("");
      setDocUtr("");
      setAmountRupees("");
      setExtractInfo(null);
      setUploadSuccess("Document attached cleanly to your case folder!");
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  function renderAutoCue(key: DocFieldKey) {
    if (!proposal) return null;
    const fieldMap = {
      doc_kind: proposal.doc_kind,
      invoice_no: proposal.invoice_no,
      date: proposal.date,
      customer_name: proposal.customer_name,
      utr: proposal.utr,
      amount: proposal.amount_paise,
    };
    const f = fieldMap[key];
    return f.value !== null ? <FieldCueBadge cue="auto" /> : null;
  }

  return (
    <div className="space-y-4">
      <section className="lg-card p-6">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
            <UploadCloudIcon className="h-5 w-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold text-[#0F2942]">
                {t("docs.title")}
              </h2>
              <FieldRequirementBadge />
            </div>
          </div>
        </div>

        <div className="mt-4">
          <HelpExampleDrawer buttonLabel={t("docs.helpBtn")}>
            <p className="font-medium text-slate-900">
              {t("docs.helpIntro")}
            </p>
            <pre className="mt-2 whitespace-pre-wrap rounded-lg border border-slate-300 bg-white p-3 font-sans text-sm text-slate-800">
              {EXAMPLE_BILL_TEXT}
            </pre>
            <button
              type="button"
              disabled={extracting}
              onClick={handleTryExampleBill}
              className="lg-btn-secondary mt-3 px-4 py-2 text-sm text-blue-700"
            >
              <SparklesIcon className="h-4 w-4" />
              <span>{t("docs.tryExampleBtn")}</span>
            </button>
          </HelpExampleDrawer>
        </div>

        {caseData.supporting_docs.length > 0 ? (
          <div className="mt-5 space-y-3">
            <h3 className="text-base font-bold text-[#0F2942]">
              {t("docs.existingHeading", { count: caseData.supporting_docs.length })}
            </h3>
            <div className="grid gap-3 md:grid-cols-2">
              {caseData.supporting_docs.map((doc) => {
                const storedDocEval =
                  getCaseAiVerification(caseData.id).docs?.[doc.id] ??
                  evaluateDocVerification({
                    filename: doc.filename ?? undefined,
                    values: {
                      invoiceNo: doc.invoice_no ?? "",
                      date: doc.date ?? "",
                      amountPaise: doc.amount,
                      customerName: doc.customer_name ?? "",
                      utr: doc.utr ?? "",
                    },
                  });
                return (
                <div
                  key={doc.id}
                  className="rounded-xl border-[1.5px] border-slate-200 bg-[#F4F6F9]/70 p-4 text-[15px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[#0F2942]">
                      {doc.filename ?? doc.id}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <AiVerificationBadge stage={storedDocEval.stage} />
                      <StatusChip status="CLAIMED" />
                    </div>
                  </div>
                  <p className="mt-1.5 text-xs font-medium text-slate-600">
                    {storedDocEval.detail}
                  </p>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-slate-700">
                    <dt className="font-semibold">{t("docs.paperType")}</dt>
                    <dd>{doc.kind}</dd>
                    <dt className="font-semibold">{t("docs.billNo")}</dt>
                    <dd>{doc.invoice_no ?? "—"}</dd>
                    <dt className="font-semibold">{t("docs.date")}</dt>
                    <dd>{doc.date ?? "—"}</dd>
                    <dt className="font-semibold">{t("docs.amount")}</dt>
                    <dd>{formatInr(doc.amount)}</dd>
                    <dt className="font-semibold">{t("docs.buyer")}</dt>
                    <dd>{cleanDisplayLabel(doc.customer_name) || "—"}</dd>
                    <dt className="font-semibold">{t("docs.payRef")}</dt>
                    <dd>{doc.utr ?? "—"}</dd>
                  </dl>
                </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="mt-5 rounded-xl border-[1.5px] border-blue-200 bg-blue-50/50 p-4 text-[15px] text-[#0F2942]">
            {t("docs.noneBanner", { nextLabel: resolvedNextLabel })}
          </div>
        )}

        <form
          onSubmit={handleAttachDoc}
          className="mt-4 space-y-4 rounded-xl border-[1.5px] border-slate-200 bg-[#F4F6F9]/80 p-5"
        >
          <h3 className="text-base font-bold text-[#0F2942]">
            {t("docs.attachHeading")}
          </h3>

          <DocumentIntakeDropzone
            title={t("docs.chooseFile")}
            accept=".pdf,.png,.jpg,.jpeg,.csv,.txt"
            selectedFile={file}
            onFileSelected={(f) => {
              setFile(f);
              void runBillExtraction({ file: f });
            }}
            pasteText={pasteText}
            onPasteTextChange={setPasteText}
            onSubmitPasteText={() => void handleExtractBill()}
            pastePlaceholder={t("docs.pastePlaceholder")}
            submitPasteLabel={t("docs.autoFillBtn")}
            busy={extracting}
            busyLabel={t("docs.readingBill")}
            exampleLabel={t("docs.tryExampleBtn")}
            onTryExample={() => void handleTryExampleBill()}
            pasteTextareaId="doc-paste"
          />

          {extractInfo && (
            <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
              {extractInfo}
            </p>
          )}
          {extractError && <p className="text-sm font-medium text-amber-800">{extractError}</p>}
          {aiDraftResult && <AiVerificationCallout result={aiDraftResult} />}

          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="doc-kind" className="text-[15px] font-semibold text-slate-900">
                  {t("docs.kindLabel")}
                </label>
                <div className="flex items-center gap-1.5">
                  {renderAutoCue("doc_kind")}
                  <FieldRequirementBadge />
                </div>
              </div>
              <select
                id="doc-kind"
                value={docKind}
                onChange={(e) => setDocKind(e.target.value as DocKind)}
                className="lg-input mt-2"
              >
                <option value="INVOICE">{t("docs.kindInvoice")}</option>
                <option value="POS">{t("docs.kindPos")}</option>
                <option value="DELIVERY">{t("docs.kindDelivery")}</option>
                <option value="OTHER">{t("docs.kindOther")}</option>
              </select>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="doc-invoice-no" className="text-[15px] font-semibold text-slate-900">
                  {t("docs.invoiceNoLabel")}
                </label>
                <div className="flex items-center gap-1.5">
                  {renderAutoCue("invoice_no")}
                  <FieldRequirementBadge />
                </div>
              </div>
              <input
                id="doc-invoice-no"
                type="text"
                value={invoiceNo}
                onChange={(e) => setInvoiceNo(e.target.value)}
                placeholder={t("docs.invoiceNoPlaceholder")}
                className="lg-input mt-2"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="doc-date" className="text-[15px] font-semibold text-slate-900">
                  {t("docs.dateLabel")}
                </label>
                <div className="flex items-center gap-1.5">
                  {renderAutoCue("date")}
                  <FieldRequirementBadge />
                </div>
              </div>
              <input
                id="doc-date"
                type="date"
                value={docDate}
                onChange={(e) => setDocDate(e.target.value)}
                className="lg-input mt-2"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="doc-customer-name" className="text-[15px] font-semibold text-slate-900">
                  {t("docs.customerLabel")}
                </label>
                <div className="flex items-center gap-1.5">
                  {renderAutoCue("customer_name")}
                  <FieldRequirementBadge />
                </div>
              </div>
              <input
                id="doc-customer-name"
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder={t("docs.customerPlaceholder")}
                className="lg-input mt-2"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="doc-utr" className="text-[15px] font-semibold text-slate-900">
                  {t("docs.utrLabel")}
                </label>
                <div className="flex items-center gap-1.5">
                  {renderAutoCue("utr")}
                  <FieldRequirementBadge />
                </div>
              </div>
              <input
                id="doc-utr"
                type="text"
                value={docUtr}
                onChange={(e) => setDocUtr(e.target.value)}
                placeholder={t("docs.utrPlaceholder")}
                className="lg-input mt-2"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="doc-amount" className="text-[15px] font-semibold text-slate-900">
                  {t("docs.amountLabel")}
                </label>
                <div className="flex items-center gap-1.5">
                  {renderAutoCue("amount")}
                  <FieldRequirementBadge />
                </div>
              </div>
              <input
                id="doc-amount"
                type="text"
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
                placeholder={t("docs.amountPlaceholder")}
                className="lg-input mt-2"
              />
            </div>
          </div>

          {uploadSuccess && (
            <div
              role="status"
              className="rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 text-[15px] font-semibold text-emerald-800"
            >
              {uploadSuccess}
            </div>
          )}
          {uploadError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-[15px] font-medium text-rose-700"
            >
              {uploadError}
            </div>
          )}

          <button
            type="submit"
            disabled={!file || uploading}
            className="lg-btn-secondary border-blue-300 text-blue-700 hover:bg-blue-50"
          >
            {uploading ? t("docs.attaching") : t("docs.attachBtn")}
          </button>
        </form>
      </section>

      {analyzeError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-[15px] font-medium text-rose-700"
        >
          {analyzeError}
        </div>
      )}

      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="lg-btn-secondary px-5 py-3 text-base"
        >
          {t("docs.back")}
        </button>
        <button
          type="button"
          disabled={analyzing}
          onClick={onRunAnalyze}
          className="lg-btn-primary px-7 py-3.5 text-base"
        >
          {analyzing
            ? t("docs.working")
            : `${
                caseData.supporting_docs.length > 0
                  ? resolvedNextLabel
                  : t("docs.skipContinue")
              } →`}
        </button>
      </div>
    </div>
  );
}
