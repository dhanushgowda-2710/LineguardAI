import { useState } from "react";
import { extractInvoice, uploadSupportingDoc } from "../api";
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
  nextButtonLabel = "Continue to Send Folder",
}: DocsStepProps) {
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
        setExtractInfo("Done! Bill details filled automatically below. Review or adjust anything before attaching.");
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
    <div className="space-y-6">
      <section className="lg-card p-6">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
            <UploadCloudIcon className="h-5 w-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold text-[#0F2942]">
                Step 4: Add Shop Bills, Invoices, or Receipts
              </h2>
              <FieldRequirementBadge />
            </div>
            <p className="mt-1 text-base text-slate-700">
              If you sold goods or services for this payment, upload a photo or PDF of the bill
              here. If you have no bill (or only a small cash sale), you can skip directly to the
              next step.
            </p>
          </div>
        </div>

        <div className="mt-4">
          <HelpExampleDrawer buttonLabel="Need Help? Click for an Example Shop Bill">
            <p className="font-medium text-slate-900">
              Any GST invoice, shop bill book photo, POS receipt, or delivery slip works:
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
              <span>Try Filling Example Bill Fields</span>
            </button>
          </HelpExampleDrawer>
        </div>

        {caseData.supporting_docs.length > 0 ? (
          <div className="mt-5 space-y-3">
            <h3 className="text-base font-bold text-[#0F2942]">
              Bills already in your folder ({caseData.supporting_docs.length})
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
                    <dt className="font-semibold">Paper type:</dt>
                    <dd>{doc.kind}</dd>
                    <dt className="font-semibold">Bill / Order No:</dt>
                    <dd>{doc.invoice_no ?? "—"}</dd>
                    <dt className="font-semibold">Date:</dt>
                    <dd>{doc.date ?? "—"}</dd>
                    <dt className="font-semibold">Amount:</dt>
                    <dd>{formatInr(doc.amount)}</dd>
                    <dt className="font-semibold">Buyer Name:</dt>
                    <dd>{cleanDisplayLabel(doc.customer_name) || "—"}</dd>
                    <dt className="font-semibold">Payment Ref:</dt>
                    <dd>{doc.utr ?? "—"}</dd>
                  </dl>
                </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="mt-5 rounded-xl border-[1.5px] border-blue-200 bg-blue-50/50 p-4 text-[15px] text-[#0F2942]">
            No bills uploaded yet. Attach a photo/PDF below, or click{" "}
            <strong>{nextButtonLabel} →</strong> if you do not have one.
          </div>
        )}

        <form
          onSubmit={handleAttachDoc}
          className="mt-6 space-y-4 rounded-xl border-[1.5px] border-slate-200 bg-[#F4F6F9]/80 p-5"
        >
          <h3 className="text-base font-bold text-[#0F2942]">
            Attach a New Bill, Receipt, or Delivery Proof
          </h3>

          <div className="space-y-3 rounded-xl border-[1.5px] border-blue-200 bg-white p-4">
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-[15px] font-semibold text-slate-900">
                  1. Choose Photo or PDF of Your Bill
                </span>
                <FieldRequirementBadge required />
              </div>
              <input
                type="file"
                accept=".csv,.png,.jpg,.jpeg,.pdf"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setFile(f);
                  if (
                    f &&
                    (f.name.toLowerCase().endsWith(".pdf") ||
                      f.name.toLowerCase().endsWith(".csv") ||
                      f.name.toLowerCase().endsWith(".txt"))
                  ) {
                    void runBillExtraction({ file: f });
                  }
                }}
                className="block w-full text-sm font-medium text-slate-700 file:mr-3 file:cursor-pointer file:rounded-lg file:border-[1.5px] file:border-blue-300 file:bg-blue-50/60 file:px-3.5 file:py-2 file:text-sm file:font-semibold file:text-blue-700 hover:file:bg-blue-100/70"
              />
            </div>

            <div className="border-t border-slate-200 pt-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-[15px] font-semibold text-slate-900">
                  Or paste bill text to auto-fill boxes
                </span>
                <FieldRequirementBadge />
              </div>
              <textarea
                rows={2}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder="Optional: paste invoice, order receipt, or bill text..."
                className="lg-input text-sm"
              />
              <div className="mt-2.5 flex justify-end">
                <button
                  type="button"
                  disabled={extracting}
                  onClick={handleExtractBill}
                  className="lg-btn-secondary border-blue-300 text-sm text-blue-700 hover:bg-blue-50"
                >
                  <SparklesIcon className="h-4 w-4" />
                  <span>{extracting ? "Reading bill..." : "Read & Auto-Fill Boxes"}</span>
                </button>
              </div>
            </div>
            {extractInfo && (
              <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
                {extractInfo}
              </p>
            )}
            {extractError && <p className="text-sm font-medium text-amber-800">{extractError}</p>}
            {aiDraftResult && <AiVerificationCallout result={aiDraftResult} />}
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="doc-kind" className="text-[15px] font-semibold text-slate-900">
                  Type of Paper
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
                <option value="INVOICE">Shop Bill / GST Invoice</option>
                <option value="POS">Card / UPI POS Slip</option>
                <option value="DELIVERY">Delivery Slip / Transport Receipt</option>
                <option value="OTHER">Other Supporting Paper</option>
              </select>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="doc-invoice-no" className="text-[15px] font-semibold text-slate-900">
                  Bill / Invoice / Order Number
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
                placeholder="e.g. INV-2026-104"
                className="lg-input mt-2"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="doc-date" className="text-[15px] font-semibold text-slate-900">
                  Bill Date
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
                  Customer / Buyer Name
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
                placeholder="Name printed on bill"
                className="lg-input mt-2"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="doc-utr" className="text-[15px] font-semibold text-slate-900">
                  Payment Reference Number (UTR / UPI ID)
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
                placeholder="12-digit number if shown"
                className="lg-input mt-2"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="doc-amount" className="text-[15px] font-semibold text-slate-900">
                  Bill Amount in ₹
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
                placeholder="e.g. 450"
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
            {uploading ? "Attaching..." : "Attach Bill to Folder"}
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
          ← Back
        </button>
        <button
          type="button"
          disabled={analyzing}
          onClick={onRunAnalyze}
          className="lg-btn-primary px-7 py-3.5 text-base"
        >
          {analyzing
            ? "Working..."
            : `${
                caseData.supporting_docs.length > 0
                  ? nextButtonLabel
                  : "Skip Bills & Continue"
              } →`}
        </button>
      </div>
    </div>
  );
}
