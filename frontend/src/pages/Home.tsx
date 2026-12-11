import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { createCase, getDemoScenarios, loadDemoScenario, setActiveCaseId } from "../api";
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
import type { ScenarioSummary } from "../types";
import { cleanDisplayLabel } from "../utils/display";

export function Home() {
  const navigate = useNavigate();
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

  async function handleCreateCase(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setCreateError("Please type a simple Case Title (for example: Your Shop Name) before continuing.");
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
      setActiveCaseId(created.id);
      navigate(`/case/${created.id}`);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Could not create folder.");
    } finally {
      setCreatingCase(false);
    }
  }

  return (
    <div className="space-y-6">
      <StepProgressBar currentStep={1} maxReachableStep={1} />

      <section
        aria-label="What happens next overview"
        className="lg-card overflow-hidden"
      >
        <div className="lg-section-head px-6 py-3.5">
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#0F2942]">
            What happens next? (3 Easy Steps)
          </h2>
        </div>
        <div className="grid gap-4 p-5 sm:grid-cols-3">
          <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-[#F4F6F9]/70 p-3.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
              <DocumentTextIcon className="h-5 w-5" />
            </span>
            <div>
              <div className="text-[15px] font-bold text-[#0F2942]">1. Add your notice</div>
              <p className="mt-0.5 text-sm text-slate-700">
                Paste the bank SMS or upload the freeze notice letter.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-[#F4F6F9]/70 p-3.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
              <UploadCloudIcon className="h-5 w-5" />
            </span>
            <div>
              <div className="text-[15px] font-bold text-[#0F2942]">2. Explain your side</div>
              <p className="mt-0.5 text-sm text-slate-700">
                Add your passbook CSV or shop bills if you have them.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-[#F4F6F9]/70 p-3.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white">
              <SendIcon className="h-4 w-4" />
            </span>
            <div>
              <div className="text-[15px] font-bold text-[#0F2942]">3. Submit to bank</div>
              <p className="mt-0.5 text-sm text-slate-700">
                Send your folder for review and download polite request letters.
              </p>
            </div>
          </div>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-12">
        <section className="lg-card relative p-6 lg:col-span-8">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                <DocumentTextIcon className="h-5 w-5" />
              </span>
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-[#0F2942]">
                  Create Your Case Folder
                </h1>
                <p className="mt-1 text-base text-slate-700">
                  Start by giving this folder a name and choosing your bank.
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
                <span>Load Case Preset</span>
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
                      Case Presets
                    </span>
                    <StatusChip status="SAMPLE" />
                  </div>

                  {loadingScenarios && (
                    <p className="py-4 text-center text-sm text-slate-600">
                      Loading presets...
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
                                    Loading...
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

          <div className="mt-5 space-y-4">
            <RequiredFieldsBanner />

            <HelpExampleDrawer buttonLabel="Need Help? Click for a Shopkeeper Example">
              <p className="font-medium text-slate-900">
                Example: A kirana shop owner received an SMS that their HDFC Bank account is on hold
                because of a ₹450 UPI payment. Here is how they fill Step 1:
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700">
                <li>
                  <strong>Case Title:</strong> Sharma Kirana Store — Account Freeze Help
                </li>
                <li>
                  <strong>Bank:</strong> HDFC Bank
                </li>
                <li>
                  <strong>Payment Reference (optional):</strong> 431902847512 (found in PhonePe / GPay)
                </li>
              </ul>
              <button
                type="button"
                onClick={handleFillShopkeeperExample}
                className="lg-btn-secondary mt-3 px-3.5 py-2 text-sm text-blue-700"
              >
                Fill This Example Into Form
              </button>
            </HelpExampleDrawer>
          </div>

          <form onSubmit={handleCreateCase} className="mt-5 space-y-5">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="case-title" className="text-[15px] font-semibold text-slate-900 sm:text-base">
                  Your Shop or Case Name
                </label>
                <FieldRequirementBadge required />
              </div>
              <input
                id="case-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Sharma Kirana Store — Account Hold"
                className="lg-input mt-2"
              />
              <p className="mt-1.5 text-sm text-slate-600">
                Type any easy name (such as your shop name) so you can find this folder again.
              </p>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="assigned-bank" className="flex items-center gap-1.5 text-[15px] font-semibold text-slate-900 sm:text-base">
                  <BuildingBankIcon className="h-4 w-4 text-blue-700" />
                  <span>Bank Where Account Is Held</span>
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
              <p className="mt-1.5 text-sm text-slate-600">
                Pick the bank that placed the freeze or hold on your account.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="account-no" className="text-[15px] font-semibold text-slate-900 sm:text-base">
                    Bank Account Number
                  </label>
                  <FieldRequirementBadge />
                </div>
                <input
                  id="account-no"
                  type="text"
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value)}
                  placeholder="Last 4 digits or full account no."
                  className="lg-input mt-2"
                />
                <p className="mt-1.5 text-sm text-slate-600">
                  For your safety, we hide all numbers except the last 4 digits.
                </p>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="disputed-utr" className="text-[15px] font-semibold text-slate-900 sm:text-base">
                    Payment Reference Number (UTR / UPI ID)
                  </label>
                  <FieldRequirementBadge />
                </div>
                <input
                  id="disputed-utr"
                  type="text"
                  value={disputedUtr}
                  onChange={(e) => setDisputedUtr(e.target.value)}
                  placeholder="e.g. 431902847512"
                  className="lg-input mt-2"
                />
                <p className="mt-1.5 text-sm text-slate-600">
                  12-digit number found in your UPI app or bank SMS. You can skip this for now.
                </p>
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
                {creatingCase ? "Creating folder..." : "Create Folder & Go to Next Step →"}
              </button>
            </div>
          </form>
        </section>

        <aside className="flex flex-col justify-between rounded-2xl border-[1.5px] border-blue-200 bg-gradient-to-b from-blue-50/70 to-white p-6 shadow-sm lg:col-span-4">
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-[#0F2942]">
              <ShieldCheckIcon className="h-5 w-5 text-blue-600" />
              <h2 className="text-lg font-bold">Simple Guide</h2>
            </div>
            <p className="text-[15px] leading-relaxed text-slate-700">
              Don&apos;t worry if you don&apos;t have every paper right now. We walk you through one
              question at a time:
            </p>
            <ul className="space-y-3 text-[15px] text-slate-800">
              <li className="rounded-xl border border-blue-100 bg-white p-3">
                <strong className="text-[#0F2942]">Only 2 required boxes here:</strong> Your Case
                Name and Bank Name. Everything else can wait.
              </li>
              <li className="rounded-xl border border-blue-100 bg-white p-3">
                <strong className="text-[#0F2942]">Automatic reading next:</strong> On the next
                screen, paste your bank SMS or upload the notice letter to fill boxes automatically.
              </li>
              <li className="rounded-xl border border-blue-100 bg-white p-3">
                <strong className="text-[#0F2942]">Polite bank letters included:</strong> At the end,
                you get ready-to-print request letters to hand to your bank branch.
              </li>
            </ul>
          </div>

          <div className="mt-6 flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-4 text-sm leading-relaxed text-slate-700">
            <LockClosedIcon className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
            <div>
              <strong className="text-[#0F2942]">Your privacy is safe:</strong> Full bank account
              numbers are masked automatically to the last 4 digits.
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
