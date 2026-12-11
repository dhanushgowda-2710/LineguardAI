import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  createCase,
  extractNotice,
  getDemoScenarios,
  loadDemoScenario,
  setActiveCaseId,
  updateNotice,
} from "../api";
import { AiVerificationCallout } from "../components/AiVerificationBadge";
import { DocumentIntakeDropzone } from "../components/DocumentIntakeDropzone";
import {
  FieldRequirementBadge,
  HelpExampleDrawer,
  RequiredFieldsBanner,
} from "../components/FieldBadge";
import {
  BuildingBankIcon,
  DocumentTextIcon,
  LockClosedIcon,
  SendIcon,
  ShieldCheckIcon,
  UploadCloudIcon,
} from "../components/Icons";
import { StatusChip } from "../components/StatusChip";
import { StepProgressBar } from "../components/StepProgressBar";
import { MAJOR_INDIAN_BANKS } from "../constants/banks";
import { useLanguage } from "../i18n/translations";
import type { ExtractedNotice, Notice, NoticeType, ScenarioSummary } from "../types";
import {
  evaluateNoticeVerification,
  saveNoticeVerification,
  type DocVerificationResult,
} from "../utils/aiDocVerifier";
import { cleanDisplayLabel } from "../utils/display";

const EXAMPLE_INTAKE_SMS =
  "Dear Customer, a Debit Freeze of Rs. 50,000 has been placed on your HDFC Bank account " +
  "following Complaint No: NCCRP-2026-77441 dated 2026-03-15 from Bengaluru Cyber Crime Police Station. " +
  "Disputed transaction UTR: 604512349876 for Disputed Amount Rs. 2,500.";

function matchIndianBank(detected: string | null | undefined): string | null {
  if (!detected) return null;
  const lower = detected.toLowerCase();
  const exact = MAJOR_INDIAN_BANKS.find(
    (b) => b.toLowerCase() === lower || lower.includes(b.toLowerCase())
  );
  if (exact) return exact;
  if (lower.includes("sbi") || lower.includes("state bank")) return "State Bank of India (SBI)";
  if (lower.includes("hdfc")) return "HDFC Bank";
  if (lower.includes("icici")) return "ICICI Bank";
  if (lower.includes("axis")) return "Axis Bank";
  if (lower.includes("pnb") || lower.includes("punjab national")) return "Punjab National Bank (PNB)";
  if (lower.includes("baroda")) return "Bank of Baroda";
  if (lower.includes("canara")) return "Canara Bank";
  if (lower.includes("union bank")) return "Union Bank of India";
  if (lower.includes("kotak")) return "Kotak Mahindra Bank";
  if (lower.includes("yes bank")) return "Yes Bank";
  return null;
}

export function Home() {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const [scenarios, setScenarios] = useState<ScenarioSummary[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [loadingScenarios, setLoadingScenarios] = useState(false);
  const [scenariosError, setScenariosError] = useState<string | null>(null);
  const [loadingScenarioId, setLoadingScenarioId] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [disputedUtr, setDisputedUtr] = useState("");
  const [assignedBank, setAssignedBank] = useState<string>(MAJOR_INDIAN_BANKS[0]);
  const [creatingCase, setCreatingCase] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [quickFile, setQuickFile] = useState<File | null>(null);
  const [quickPasteText, setQuickPasteText] = useState("");
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickInfo, setQuickInfo] = useState<string | null>(null);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [quickAiResult, setQuickAiResult] = useState<DocVerificationResult | null>(null);
  const [stagedProposal, setStagedProposal] = useState<ExtractedNotice | null>(null);
  const [stagedNotice, setStagedNotice] = useState<Notice | null>(null);

  useEffect(() => {
    if (!drawerOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setDrawerOpen(false);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [drawerOpen]);

  useEffect(() => {
    if (!drawerOpen || scenarios.length > 0) return;
    let active = true;
    setLoadingScenarios(true);
    getDemoScenarios()
      .then((list) => {
        if (active) {
          setScenarios(list);
          setScenariosError(null);
        }
      })
      .catch((err: Error) => {
        if (active) {
          setScenariosError(err.message || "Could not load presets.");
        }
      })
      .finally(() => {
        if (active) setLoadingScenarios(false);
      });
    return () => {
      active = false;
    };
  }, [drawerOpen, scenarios.length]);

  async function handleLoadScenario(scenarioId: string) {
    setLoadingScenarioId(scenarioId);
    setScenariosError(null);
    try {
      const created = await loadDemoScenario(scenarioId, true);
      setActiveCaseId(created.id);
      navigate(`/case/${created.id}`);
    } catch (err) {
      setScenariosError(err instanceof Error ? err.message : "Failed to load preset.");
    } finally {
      setLoadingScenarioId(null);
    }
  }

  function handleFillShopkeeperExample() {
    setTitle("Sharma Kirana Store — Account Freeze Help");
    setAccountNumber("50200048192014");
    setDisputedUtr("431902847512");
    setAssignedBank("HDFC Bank");
    setCreateError(null);
  }

  async function runQuickIntake(input: { file?: File; text?: string }) {
    setQuickBusy(true);
    setQuickError(null);
    setQuickInfo(null);
    if (input.file) setQuickFile(input.file);
    try {
      const res = await extractNotice(input);
      setStagedProposal(res);
      if (res.status_flag) {
        setQuickError(res.status_flag);
      }

      const matchedBank = matchIndianBank(res.bank.value);
      if (matchedBank) setAssignedBank(matchedBank);
      if (res.disputed_utr.value) setDisputedUtr(res.disputed_utr.value);
      if (!title.trim()) {
        const refLabel = res.reference_no.value || matchedBank || cleanDisplayLabel(res.bank.value);
        if (refLabel) {
          setTitle(`${refLabel} — Account Hold`);
        }
      }

      const noticeType: NoticeType =
        res.notice_type.value === "LIEN" ||
        res.notice_type.value === "DEBIT_FREEZE" ||
        res.notice_type.value === "UNKNOWN"
          ? res.notice_type.value
          : "DEBIT_FREEZE";

      if (res.disputed_amount_paise.value !== null) {
        setStagedNotice({
          type: noticeType,
          authority: cleanDisplayLabel(res.authority.value) || "",
          reference_no: res.reference_no.value || "",
          disputed_amount: res.disputed_amount_paise.value,
          held_amount: res.held_amount_paise.value,
          placed_on: res.placed_on.value ?? null,
          bank: matchedBank || cleanDisplayLabel(res.bank.value) || assignedBank,
          complaints: res.disputed_utr.value
            ? [
                {
                  complaint_ref: res.reference_no.value || "COMP-1",
                  disputed_amount: res.disputed_amount_paise.value,
                  utr: res.disputed_utr.value,
                },
              ]
            : [],
        });
      }

      const evalRes = evaluateNoticeVerification({
        filename: input.file?.name,
        fileSize: input.file?.size,
        rawText: input.text,
        extracted: res,
        values: {
          noticeType,
          authority: res.authority.value ?? "",
          referenceNo: res.reference_no.value ?? "",
          bank: matchedBank || res.bank.value || assignedBank,
          placedOn: res.placed_on.value ?? "",
          disputedUtr: res.disputed_utr.value ?? "",
          disputedAmountPaise: res.disputed_amount_paise.value,
          heldAmountPaise: res.held_amount_paise.value,
        },
      });
      setQuickAiResult(evalRes);
      if (!res.status_flag) {
        setQuickInfo(t("intake.homeExtractDone"));
      }
    } catch (err) {
      setQuickError(err instanceof Error ? err.message : "Could not extract notice details.");
    } finally {
      setQuickBusy(false);
    }
  }

  async function handleCreateCase(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setCreateError(t("home.errMissingTitle"));
      return;
    }
    setCreatingCase(true);
    setCreateError(null);
    try {
      const created = await createCase({
        title: title.trim(),
        account_number: accountNumber.trim() || null,
        disputed_utr: disputedUtr.trim() || null,
        assigned_bank: assignedBank,
      });
      if (stagedNotice) {
        await updateNotice(created.id, {
          notice: { ...stagedNotice, bank: assignedBank },
          proposed_notice: stagedProposal
            ? (stagedProposal as unknown as Record<string, unknown>)
            : null,
          extraction_mode: stagedProposal?.ai_mode ?? null,
          disputed_utr: disputedUtr.trim() || stagedNotice.complaints?.[0]?.utr || null,
        });
      }
      if (quickAiResult) {
        saveNoticeVerification(created.id, quickAiResult);
      }
      setActiveCaseId(created.id);
      navigate(`/case/${created.id}`);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Could not create folder.");
    } finally {
      setCreatingCase(false);
    }
  }

  return (
    <div className="space-y-4">
      <StepProgressBar currentStep={1} maxReachableStep={1} />

      <section
        aria-label="What happens next overview"
        className="lg-card overflow-hidden"
      >
        <div className="lg-section-head px-6 py-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#0F2942]">
            {t("home.whatNextTitle")}
          </h2>
        </div>
        <div className="grid gap-4 p-4 sm:grid-cols-3">
          <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-[#F4F6F9]/70 p-3.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
              <DocumentTextIcon className="h-5 w-5" />
            </span>
            <div>
              <div className="text-[15px] font-bold text-[#0F2942]">{t("home.step1.title")}</div>
              <p className="mt-0.5 text-sm text-slate-700">
                {t("home.step1.desc")}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-[#F4F6F9]/70 p-3.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
              <UploadCloudIcon className="h-5 w-5" />
            </span>
            <div>
              <div className="text-[15px] font-bold text-[#0F2942]">{t("home.step2.title")}</div>
              <p className="mt-0.5 text-sm text-slate-700">
                {t("home.step2.desc")}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-[#F4F6F9]/70 p-3.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white">
              <SendIcon className="h-4 w-4" />
            </span>
            <div>
              <div className="text-[15px] font-bold text-[#0F2942]">{t("home.step3.title")}</div>
              <p className="mt-0.5 text-sm text-slate-700">
                {t("home.step3.desc")}
              </p>
            </div>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-stretch">
        <section className="lg-card relative p-6 lg:col-span-8">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                <DocumentTextIcon className="h-5 w-5" />
              </span>
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-[#0F2942]">
                  {t("home.title")}
                </h1>
                <p className="mt-1 text-base text-slate-700">
                  {t("home.subtitle")}
                </p>
              </div>
            </div>

            <div className="relative shrink-0">
              <button
                type="button"
                aria-expanded={drawerOpen}
                aria-haspopup="dialog"
                onClick={() => setDrawerOpen((prev) => !prev)}
                className="lg-btn-secondary px-3.5 py-2 text-sm"
              >
                <span>{t("home.loadPreset")}</span>
                <svg
                  className={`h-4 w-4 text-slate-600 transition-transform ${
                    drawerOpen ? "rotate-180" : ""
                  }`}
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    fillRule="evenodd"
                    d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>

              {drawerOpen && (
                <div
                  role="dialog"
                  aria-label="Case presets"
                  className="absolute right-0 z-20 mt-2 w-80 rounded-xl border-[1.5px] border-slate-300 bg-white p-3 shadow-xl sm:w-96"
                >
                  <div className="mb-2 flex items-center justify-between border-b border-slate-200 pb-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                      {t("home.presetsTitle")}
                    </span>
                    <StatusChip status="SAMPLE" />
                  </div>

                  {loadingScenarios && (
                    <p className="py-4 text-center text-sm text-slate-600">
                      {t("home.loadingPresets")}
                    </p>
                  )}

                  {scenariosError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800"
                    >
                      {scenariosError}
                    </div>
                  )}

                  {!loadingScenarios && scenarios.length > 0 && (
                    <ul className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
                      {scenarios.map((scenario) => {
                        const isBusy = loadingScenarioId === scenario.id;
                        return (
                          <li key={scenario.id}>
                            <button
                              type="button"
                              disabled={loadingScenarioId !== null}
                              onClick={() => handleLoadScenario(scenario.id)}
                              className="w-full cursor-pointer rounded-lg border border-slate-200 bg-slate-50/80 p-2.5 text-left transition hover:border-blue-300 hover:bg-blue-50/50 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-bold text-[#0F2942]">
                                  {scenario.id}: {cleanDisplayLabel(scenario.title)}
                                </span>
                                {isBusy && (
                                  <span className="text-xs font-semibold text-blue-600">
                                    {t("home.loading")}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 line-clamp-2 text-xs text-slate-700">
                                {cleanDisplayLabel(scenario.story)}
                              </p>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 space-y-4">
            <RequiredFieldsBanner />

            <DocumentIntakeDropzone
              title={t("intake.quickTitle")}
              accept=".pdf,.png,.jpg,.jpeg,.csv,.txt"
              selectedFile={quickFile}
              onFileSelected={(file) => void runQuickIntake({ file })}
              pasteText={quickPasteText}
              onPasteTextChange={setQuickPasteText}
              onSubmitPasteText={() => void runQuickIntake({ text: quickPasteText.trim() })}
              pastePlaceholder={t("notice.pastePlaceholder")}
              busy={quickBusy}
              busyLabel={t("notice.reading")}
              exampleLabel={t("notice.tryExampleSms")}
              onTryExample={() => {
                setQuickPasteText(EXAMPLE_INTAKE_SMS);
                void runQuickIntake({ text: EXAMPLE_INTAKE_SMS });
              }}
              pasteTextareaId="home-notice-paste"
            />

            {quickInfo && (
              <div
                role="status"
                className="rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 text-sm font-semibold text-emerald-800"
              >
                {quickInfo}
              </div>
            )}
            {quickError && (
              <div
                role="alert"
                className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm font-medium text-amber-900"
              >
                {quickError}
              </div>
            )}
            {quickAiResult && <AiVerificationCallout result={quickAiResult} />}

            <HelpExampleDrawer buttonLabel={t("home.exampleBtn")}>
              <p className="font-medium text-slate-900">
                {t("home.exampleIntro")}
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">
                <li>
                  <strong>{t("home.exampleTitle")}</strong> Sharma Kirana Store — Account Freeze Help
                </li>
                <li>
                  <strong>{t("home.exampleBank")}</strong> HDFC Bank
                </li>
                <li>
                  <strong>{t("home.exampleRef")}</strong> {t("home.exampleRefValue")}
                </li>
              </ul>
              <button
                type="button"
                onClick={handleFillShopkeeperExample}
                className="lg-btn-secondary mt-3 px-3.5 py-2 text-sm text-blue-700"
              >
                {t("home.fillExampleBtn")}
              </button>
            </HelpExampleDrawer>
          </div>

          <form onSubmit={handleCreateCase} className="mt-4 space-y-4">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="case-title" className="text-[15px] font-semibold text-slate-900 sm:text-base">
                  {t("home.caseTitleLabel")}
                </label>
                <FieldRequirementBadge required />
              </div>
              <input
                id="case-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t("home.caseTitlePlaceholder")}
                className="lg-input mt-2"
              />
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="assigned-bank" className="flex items-center gap-1.5 text-[15px] font-semibold text-slate-900 sm:text-base">
                  <BuildingBankIcon className="h-4 w-4 text-blue-700" />
                  <span>{t("home.bankLabel")}</span>
                </label>
                <FieldRequirementBadge required />
              </div>
              <select
                id="assigned-bank"
                value={assignedBank}
                onChange={(e) => setAssignedBank(e.target.value)}
                className="lg-input mt-2"
              >
                {MAJOR_INDIAN_BANKS.map((bankName) => (
                  <option key={bankName} value={bankName}>
                    {bankName}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="account-no" className="text-[15px] font-semibold text-slate-900 sm:text-base">
                    {t("home.accountLabel")}
                  </label>
                  <FieldRequirementBadge />
                </div>
                <input
                  id="account-no"
                  type="text"
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value)}
                  placeholder={t("home.accountPlaceholder")}
                  className="lg-input mt-2"
                />
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="disputed-utr" className="text-[15px] font-semibold text-slate-900 sm:text-base">
                    {t("home.utrLabel")}
                  </label>
                  <FieldRequirementBadge />
                </div>
                <input
                  id="disputed-utr"
                  type="text"
                  value={disputedUtr}
                  onChange={(e) => setDisputedUtr(e.target.value)}
                  placeholder={t("home.utrPlaceholder")}
                  className="lg-input mt-2"
                />
              </div>
            </div>

            {createError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-base font-medium text-rose-700"
              >
                {createError}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="submit"
                disabled={creatingCase}
                className="lg-btn-primary px-6 py-3.5 text-base"
              >
                {creatingCase ? t("home.submitCreating") : t("home.submitBtn")}
              </button>
            </div>
          </form>
        </section>

        <aside className="flex flex-col justify-between rounded-2xl border-[1.5px] border-blue-200 bg-gradient-to-b from-blue-50/70 to-white p-6 shadow-sm lg:col-span-4">
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-[#0F2942]">
              <ShieldCheckIcon className="h-5 w-5 text-blue-600" />
              <h2 className="text-lg font-bold">{t("home.guideTitle")}</h2>
            </div>
            <p className="text-[15px] leading-relaxed text-slate-700">
              {t("home.guideIntro")}
            </p>
            <ul className="space-y-3 text-[15px] text-slate-800">
              <li className="rounded-xl border border-blue-100 bg-white p-3">
                <strong className="text-[#0F2942]">{t("home.guide1Title")}</strong> {t("home.guide1Body")}
              </li>
              <li className="rounded-xl border border-blue-100 bg-white p-3">
                <strong className="text-[#0F2942]">{t("home.guide2Title")}</strong> {t("home.guide2Body")}
              </li>
              <li className="rounded-xl border border-blue-100 bg-white p-3">
                <strong className="text-[#0F2942]">{t("home.guide3Title")}</strong> {t("home.guide3Body")}
              </li>
            </ul>
          </div>

          <div className="mt-6 flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-4 text-sm leading-relaxed text-slate-700">
            <LockClosedIcon className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
            <div>
              <strong className="text-[#0F2942]">{t("home.privacyTitle")}</strong> {t("home.privacyBody")}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
