import { useEffect, useState } from "react";
import { extractNotice, updateNotice } from "../api";
import { useLanguage } from "../i18n/translations";
import type { Case, ExtractedNotice, Notice, NoticeType } from "../types";
import {
  evaluateNoticeVerification,
  getCaseAiVerification,
  saveNoticeVerification,
  type DocVerificationResult,
} from "../utils/aiDocVerifier";
import { cleanDisplayLabel } from "../utils/display";
import { formatInr, paiseToRupeesText, parseRupeesToPaise } from "../utils/money";
import { AiVerificationCallout } from "./AiVerificationBadge";
import { DocumentIntakeDropzone } from "./DocumentIntakeDropzone";
import {
  FieldCueBadge,
  FieldRequirementBadge,
  HelpExampleDrawer,
  RequiredFieldsBanner,
} from "./FieldBadge";
import { DocumentTextIcon, SparklesIcon } from "./Icons";

interface NoticeStepProps {
  caseData: Case;
  onCaseUpdated: (updated: Case) => void;
  onNext: () => void;
}

type FieldKey =
  | "notice_type"
  | "authority"
  | "reference_no"
  | "bank"
  | "placed_on"
  | "disputed_utr"
  | "disputed_amount"
  | "held_amount";

interface FieldMeta {
  autoFilled: boolean;
  evidenceText: string | null;
}

const FIELD_KEYS: FieldKey[] = [
  "notice_type",
  "authority",
  "reference_no",
  "bank",
  "placed_on",
  "disputed_utr",
  "disputed_amount",
  "held_amount",
];

const EXAMPLE_NOTICE_SMS =
  "Dear Customer, a Debit Freeze of Rs. 50,000 has been placed on your HDFC Bank account " +
  "following Complaint No: NCCRP-2026-77441 dated 2026-03-15 from Bengaluru Cyber Crime Police Station. " +
  "Disputed transaction UTR: 604512349876 for Disputed Amount Rs. 2,500.";

function buildInitialMeta(): Record<FieldKey, FieldMeta> {
  const meta = {} as Record<FieldKey, FieldMeta>;
  for (const key of FIELD_KEYS) {
    meta[key] = { autoFilled: false, evidenceText: null };
  }
  return meta;
}

export function NoticeStep({ caseData, onCaseUpdated, onNext }: NoticeStepProps) {
  const { t } = useLanguage();
  const [rawText, setRawText] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [extractInfo, setExtractInfo] = useState<string | null>(null);
  const [proposal, setProposal] = useState<ExtractedNotice | null>(null);

  const [noticeType, setNoticeType] = useState<NoticeType>(
    caseData.notice?.type ?? "DEBIT_FREEZE"
  );
  const [authority, setAuthority] = useState(cleanDisplayLabel(caseData.notice?.authority));
  const [referenceNo, setReferenceNo] = useState(caseData.notice?.reference_no ?? "");
  const [bank, setBank] = useState(
    cleanDisplayLabel(caseData.notice?.bank || caseData.assigned_bank)
  );
  const [placedOn, setPlacedOn] = useState(caseData.notice?.placed_on ?? "");
  const [disputedUtr, setDisputedUtr] = useState(
    caseData.notice?.complaints?.[0]?.utr ?? caseData.disputed_utr ?? ""
  );
  const [disputedRupees, setDisputedRupees] = useState(
    paiseToRupeesText(caseData.notice?.disputed_amount)
  );
  const [heldRupees, setHeldRupees] = useState(
    paiseToRupeesText(caseData.notice?.held_amount)
  );

  const [meta, setMeta] = useState<Record<FieldKey, FieldMeta>>(buildInitialMeta);
  const [aiResult, setAiResult] = useState<DocVerificationResult | null>(
    () => getCaseAiVerification(caseData.id).notice ?? null
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (caseData.notice) {
      setNoticeType(caseData.notice.type);
      setAuthority(cleanDisplayLabel(caseData.notice.authority));
      setReferenceNo(caseData.notice.reference_no);
      setBank(cleanDisplayLabel(caseData.notice.bank || caseData.assigned_bank));
      setPlacedOn(caseData.notice.placed_on ?? "");
      setDisputedUtr(caseData.notice.complaints?.[0]?.utr ?? caseData.disputed_utr ?? "");
      setDisputedRupees(paiseToRupeesText(caseData.notice.disputed_amount));
      setHeldRupees(paiseToRupeesText(caseData.notice.held_amount));
    } else if (caseData.assigned_bank) {
      setBank(cleanDisplayLabel(caseData.assigned_bank));
    }
  }, [caseData]);

  async function runExtraction(input: { text?: string; file?: File }) {
    setExtracting(true);
    setExtractError(null);
    setExtractInfo(null);
    try {
      const res = await extractNotice(input);
      setProposal(res);

      if (res.status_flag) {
        setExtractError(res.status_flag);
      }

      if (
        res.notice_type.value === "LIEN" ||
        res.notice_type.value === "DEBIT_FREEZE" ||
        res.notice_type.value === "UNKNOWN"
      ) {
        setNoticeType(res.notice_type.value);
      }
      if (res.authority.value !== null) setAuthority(cleanDisplayLabel(res.authority.value));
      if (res.reference_no.value !== null) setReferenceNo(res.reference_no.value);
      if (res.bank.value !== null) setBank(cleanDisplayLabel(res.bank.value));
      if (res.placed_on.value !== null) setPlacedOn(res.placed_on.value);
      if (res.disputed_utr.value !== null) setDisputedUtr(res.disputed_utr.value);
      if (res.disputed_amount_paise.value !== null) {
        setDisputedRupees(paiseToRupeesText(res.disputed_amount_paise.value));
      }
      if (res.held_amount_paise.value !== null) {
        setHeldRupees(paiseToRupeesText(res.held_amount_paise.value));
      }

      setMeta({
        notice_type: {
          autoFilled: Boolean(res.notice_type.value),
          evidenceText: res.notice_type.evidence_text,
        },
        authority: {
          autoFilled: Boolean(res.authority.value),
          evidenceText: res.authority.evidence_text,
        },
        reference_no: {
          autoFilled: Boolean(res.reference_no.value),
          evidenceText: res.reference_no.evidence_text,
        },
        bank: {
          autoFilled: Boolean(res.bank.value),
          evidenceText: res.bank.evidence_text,
        },
        placed_on: {
          autoFilled: Boolean(res.placed_on.value),
          evidenceText: res.placed_on.evidence_text,
        },
        disputed_utr: {
          autoFilled: Boolean(res.disputed_utr.value),
          evidenceText: res.disputed_utr.evidence_text,
        },
        disputed_amount: {
          autoFilled: res.disputed_amount_paise.value !== null,
          evidenceText: res.disputed_amount_paise.evidence_text,
        },
        held_amount: {
          autoFilled: res.held_amount_paise.value !== null,
          evidenceText: res.held_amount_paise.evidence_text,
        },
      });
      if (!res.status_flag) {
        setExtractInfo(t("notice.extractDone"));
      }

      const evalRes = evaluateNoticeVerification({
        filename: input.file?.name,
        fileSize: input.file?.size,
        rawText: input.text,
        extracted: res,
        values: {
          noticeType: res.notice_type.value ?? noticeType,
          authority: res.authority.value ?? authority,
          referenceNo: res.reference_no.value ?? referenceNo,
          bank: res.bank.value ?? bank,
          placedOn: res.placed_on.value ?? placedOn,
          disputedUtr: res.disputed_utr.value ?? disputedUtr,
          disputedAmountPaise: res.disputed_amount_paise.value ?? parseRupeesToPaise(disputedRupees),
          heldAmountPaise: res.held_amount_paise.value ?? parseRupeesToPaise(heldRupees),
        },
      });
      setAiResult(evalRes);
      saveNoticeVerification(caseData.id, evalRes);
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : "Could not read notice text.");
    } finally {
      setExtracting(false);
    }
  }

  async function handleExtract() {
    if (!rawText.trim()) {
      setExtractError(t("notice.errPasteFirst"));
      return;
    }
    setSelectedFile(null);
    await runExtraction({ text: rawText.trim() });
  }

  async function handleTryExampleSms() {
    setRawText(EXAMPLE_NOTICE_SMS);
    setSelectedFile(null);
    await runExtraction({ text: EXAMPLE_NOTICE_SMS });
  }

  async function handleConfirmAndContinue(e: React.FormEvent) {
    e.preventDefault();

    const disputedPaise = parseRupeesToPaise(disputedRupees);
    if (disputedPaise === null) {
      setSaveError(t("notice.errDisputedRequired"));
      return;
    }
    const heldPaise = heldRupees.trim() ? parseRupeesToPaise(heldRupees) : null;
    if (heldRupees.trim() && heldPaise === null) {
      setSaveError(t("notice.errHeldInvalid"));
      return;
    }

    const existingComplaints = caseData.notice?.complaints ?? [];
    const noticePayload: Notice = {
      type: noticeType,
      authority: authority.trim(),
      reference_no: referenceNo.trim(),
      disputed_amount: disputedPaise,
      held_amount: heldPaise,
      placed_on: placedOn.trim() || null,
      bank: bank.trim(),
      complaints:
        existingComplaints.length > 1
          ? existingComplaints
          : disputedUtr.trim()
            ? [
                {
                  complaint_ref:
                    existingComplaints[0]?.complaint_ref ||
                    referenceNo.trim() ||
                    "COMP-1",
                  disputed_amount: disputedPaise,
                  utr: disputedUtr.trim(),
                },
              ]
            : [],
    };

    setSaving(true);
    setSaveError(null);
    try {
      const updated = await updateNotice(caseData.id, {
        notice: noticePayload,
        proposed_notice: proposal ? (proposal as unknown as Record<string, unknown>) : null,
        extraction_mode: proposal?.ai_mode ?? null,
        disputed_utr: disputedUtr.trim() || caseData.disputed_utr || null,
      });
      const evalRes = evaluateNoticeVerification({
        filename: selectedFile?.name || (aiResult?.hasFileAttachment ? "uploaded_notice.pdf" : undefined),
        fileSize: selectedFile?.size ?? (aiResult?.hasFileAttachment ? 4096 : undefined),
        rawText: rawText || undefined,
        hasBankFeedRecord: Boolean(
          caseData.statement?.source_trust === "BANK_FEED_SIMULATED" ||
            caseData.statement?.source_trust === "BANK_SIGNED_PDF_VALID"
        ),
        extracted: proposal,
        values: {
          noticeType: noticePayload.type,
          authority: noticePayload.authority,
          referenceNo: noticePayload.reference_no,
          bank: noticePayload.bank,
          placedOn: noticePayload.placed_on ?? "",
          disputedUtr: disputedUtr.trim(),
          disputedAmountPaise: noticePayload.disputed_amount,
          heldAmountPaise: noticePayload.held_amount,
        },
      });
      setAiResult(evalRes);
      saveNoticeVerification(caseData.id, evalRes);
      onCaseUpdated(updated);
      onNext();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not save notice.");
    } finally {
      setSaving(false);
    }
  }

  function renderFieldWrapper(
    key: FieldKey,
    label: string,
    inputId: string,
    isRequired: boolean,
    isEmpty: boolean,
    _helperText: string | null,
    inputElement: React.ReactNode
  ) {
    const info = meta[key];
    return (
      <div className="rounded-xl border-[1.5px] border-slate-200 bg-[#F4F6F9]/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={inputId} className="text-[15px] font-semibold text-slate-900 sm:text-base">
            {label}
          </label>
          <div className="flex items-center gap-1.5">
            {info.autoFilled ? (
              <FieldCueBadge cue="auto" />
            ) : isRequired && isEmpty ? (
              <FieldCueBadge cue="needed" />
            ) : null}
            <FieldRequirementBadge required={isRequired} />
          </div>
        </div>

        <div className="mt-2">{inputElement}</div>

        {info.evidenceText && (
          <p className="mt-2 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs text-slate-700">
            <span className="font-semibold text-[#0F2942]">{t("notice.readFromNotice")}</span> &ldquo;
            {info.evidenceText}&rdquo;
          </p>
        )}
      </div>
    );
  }

  const parsedDisputedPreview = parseRupeesToPaise(disputedRupees);
  const parsedHeldPreview = parseRupeesToPaise(heldRupees);

  return (
    <div className="space-y-4">
      <section className="lg-card p-6">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
            <DocumentTextIcon className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-xl font-bold text-[#0F2942]">
              {t("notice.title")}
            </h2>
          </div>
        </div>

        <div className="mt-4 space-y-4">
          <DocumentIntakeDropzone
            title={t("notice.stepALabel")}
            accept=".pdf,.png,.jpg,.jpeg,.csv,.txt"
            selectedFile={selectedFile}
            onFileSelected={(f) => {
              setSelectedFile(f);
              void runExtraction({ file: f });
            }}
            pasteText={rawText}
            onPasteTextChange={setRawText}
            onSubmitPasteText={() => void handleExtract()}
            pastePlaceholder={t("notice.pastePlaceholder")}
            submitPasteLabel={t("notice.autoFillBtn")}
            busy={extracting}
            busyLabel={t("notice.reading")}
            exampleLabel={t("notice.tryExampleSms")}
            onTryExample={() => void handleTryExampleSms()}
            pasteTextareaId="notice-paste"
          />

          <HelpExampleDrawer buttonLabel={t("notice.exampleBtn")}>
            <p className="font-medium text-slate-900">
              {t("notice.exampleIntro")}
            </p>
            <blockquote className="mt-2 rounded-lg border border-slate-300 bg-white p-3 text-sm text-slate-800">
              &ldquo;{EXAMPLE_NOTICE_SMS}&rdquo;
            </blockquote>
            <button
              type="button"
              disabled={extracting}
              onClick={handleTryExampleSms}
              className="lg-btn-secondary mt-3 px-4 py-2 text-sm text-blue-700"
            >
              <SparklesIcon className="h-4 w-4" />
              <span>{t("notice.tryExampleSms")}</span>
            </button>
          </HelpExampleDrawer>

          {extractInfo && (
            <div
              role="status"
              className="rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 text-[15px] font-semibold text-emerald-800"
            >
              {extractInfo}
            </div>
          )}
          {extractError && (
            <div
              role="alert"
              className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-[15px] font-medium text-amber-900"
            >
              {extractError}
            </div>
          )}
          {aiResult && <AiVerificationCallout result={aiResult} />}
        </div>
      </section>

      <form onSubmit={handleConfirmAndContinue} className="space-y-4">
        <RequiredFieldsBanner />

        {caseData.notice?.complaints && caseData.notice.complaints.length > 1 && (
          <div className="lg-card p-4 text-[15px] text-slate-800">
            <p className="font-bold text-[#0F2942]">
              {t("notice.complaintsListed", { count: caseData.notice.complaints.length })}
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {caseData.notice.complaints.map((c) => (
                <li key={c.complaint_ref}>
                  {c.complaint_ref}: {formatInr(c.disputed_amount)} (Ref {c.utr})
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          {renderFieldWrapper(
            "notice_type",
            t("notice.typeLabel"),
            "notice-field-type",
            true,
            false,
            t("notice.typeHelp"),
            <select
              id="notice-field-type"
              value={noticeType}
              onChange={(e) => setNoticeType(e.target.value as NoticeType)}
              className="lg-input"
            >
              <option value="DEBIT_FREEZE">{t("notice.typeDebit")}</option>
              <option value="LIEN">{t("notice.typeLien")}</option>
              <option value="UNKNOWN">{t("notice.typeUnknown")}</option>
            </select>
          )}

          {renderFieldWrapper(
            "disputed_amount",
            `${t("notice.disputedLabel")} ${parsedDisputedPreview !== null ? `— ${formatInr(parsedDisputedPreview)}` : ""}`,
            "notice-field-disputed",
            true,
            !disputedRupees.trim(),
            t("notice.disputedHelp"),
            <input
              id="notice-field-disputed"
              type="text"
              value={disputedRupees}
              onChange={(e) => setDisputedRupees(e.target.value)}
              placeholder={t("notice.disputedPlaceholder")}
              className="lg-input"
            />
          )}

          {renderFieldWrapper(
            "held_amount",
            `${t("notice.heldLabel")} ${heldRupees.trim() && parsedHeldPreview !== null ? `— ${formatInr(parsedHeldPreview)}` : ""}`,
            "notice-field-held",
            false,
            !heldRupees.trim(),
            t("notice.heldHelp"),
            <input
              id="notice-field-held"
              type="text"
              value={heldRupees}
              onChange={(e) => setHeldRupees(e.target.value)}
              placeholder={t("notice.heldPlaceholder")}
              className="lg-input"
            />
          )}

          {renderFieldWrapper(
            "disputed_utr",
            t("notice.utrLabel"),
            "notice-field-utr",
            false,
            !disputedUtr.trim(),
            t("notice.utrHelp"),
            <input
              id="notice-field-utr"
              type="text"
              value={disputedUtr}
              onChange={(e) => setDisputedUtr(e.target.value)}
              placeholder={t("notice.utrPlaceholder")}
              className="lg-input"
            />
          )}

          {renderFieldWrapper(
            "bank",
            t("notice.bankLabel"),
            "notice-field-bank",
            false,
            !bank.trim(),
            t("notice.bankHelp"),
            <input
              id="notice-field-bank"
              type="text"
              value={bank}
              onChange={(e) => setBank(e.target.value)}
              placeholder={t("notice.bankPlaceholder")}
              className="lg-input"
            />
          )}

          {renderFieldWrapper(
            "reference_no",
            t("notice.refLabel"),
            "notice-field-ref",
            false,
            !referenceNo.trim(),
            t("notice.refHelp"),
            <input
              id="notice-field-ref"
              type="text"
              value={referenceNo}
              onChange={(e) => setReferenceNo(e.target.value)}
              placeholder={t("notice.refPlaceholder")}
              className="lg-input"
            />
          )}

          {renderFieldWrapper(
            "authority",
            t("notice.authorityLabel"),
            "notice-field-authority",
            false,
            !authority.trim(),
            t("notice.authorityHelp"),
            <input
              id="notice-field-authority"
              type="text"
              value={authority}
              onChange={(e) => setAuthority(e.target.value)}
              placeholder={t("notice.authorityPlaceholder")}
              className="lg-input"
            />
          )}

          {renderFieldWrapper(
            "placed_on",
            t("notice.dateLabel"),
            "notice-field-date",
            false,
            !placedOn.trim(),
            t("notice.dateHelp"),
            <input
              id="notice-field-date"
              type="date"
              value={placedOn}
              onChange={(e) => setPlacedOn(e.target.value)}
              className="lg-input"
            />
          )}
        </div>

        {saveError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-base font-medium text-rose-700"
          >
            {saveError}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
          <button
            type="submit"
            disabled={saving}
            className="lg-btn-primary px-7 py-3.5 text-base"
          >
            {saving ? t("notice.saving") : t("notice.saveNext")}
          </button>
        </div>
      </form>
    </div>
  );
}
