import { useLanguage, type TranslationKey } from "../i18n/translations";

const WIZARD_STEPS: ReadonlyArray<{
  step: number;
  labelKey: TranslationKey;
  milestoneKey: TranslationKey;
}> = [
  { step: 1, labelKey: "step.1.label", milestoneKey: "step.1.milestone" },
  { step: 2, labelKey: "step.2.label", milestoneKey: "step.2.milestone" },
  { step: 3, labelKey: "step.3.label", milestoneKey: "step.3.milestone" },
  { step: 4, labelKey: "step.4.label", milestoneKey: "step.4.milestone" },
  { step: 5, labelKey: "step.5.label", milestoneKey: "step.5.milestone" },
  { step: 6, labelKey: "step.6.label", milestoneKey: "step.6.milestone" },
];

interface StepProgressBarProps {
  currentStep: number;
  onSelectStep?: (step: number) => void;
  maxReachableStep?: number;
}

export function StepProgressBar({
  currentStep,
  onSelectStep,
  maxReachableStep = currentStep,
}: StepProgressBarProps) {
  const { t } = useLanguage();
  const pct = Math.max(8, Math.round((currentStep / WIZARD_STEPS.length) * 100));
  const currentMeta = WIZARD_STEPS.find((s) => s.step === currentStep) ?? WIZARD_STEPS[0];
  const remaining = WIZARD_STEPS.length - currentStep;

  return (
    <nav
      aria-label="Case workflow steps"
      className="lg-card p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="rounded-full border border-blue-200 bg-blue-50 px-3 py-0.5 text-xs font-bold text-blue-700">
            {t("step.stepOf", { current: currentStep, total: WIZARD_STEPS.length })}
          </span>
          <span className="text-base font-bold text-[#0F2942]">{t(currentMeta.milestoneKey)}</span>
        </div>
        <span className="text-xs font-semibold text-slate-600">
          {remaining === 0
            ? t("step.allDone")
            : remaining === 1
              ? t("step.oneLeft")
              : t("step.manyLeft", { count: remaining })}
        </span>
      </div>

      <div className="mb-4 h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
        <div
          className="h-full rounded-full bg-gradient-to-r from-[#1E40AF] to-[#2563EB] transition-all duration-300 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>

      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-6">
        {WIZARD_STEPS.map(({ step, labelKey }) => {
          const isCurrent = step === currentStep;
          const isDone = step < currentStep;
          const canClick =
            Boolean(onSelectStep) && step <= maxReachableStep && step !== currentStep;
          return (
            <li key={step}>
              <button
                type="button"
                disabled={!canClick}
                onClick={() => canClick && onSelectStep?.(step)}
                className={`flex w-full items-center gap-2 rounded-xl border-[1.5px] px-3 py-2.5 text-left text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                  isCurrent
                    ? "border-blue-400 bg-blue-50 text-[#0F2942] ring-2 ring-blue-500/20 shadow-xs"
                    : isDone
                      ? "border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100/70"
                      : "border-slate-200 bg-slate-50 text-slate-600"
                } ${canClick ? "cursor-pointer" : "cursor-default"}`}
              >
                <span
                  className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    isCurrent
                      ? "bg-blue-600 text-white"
                      : isDone
                        ? "bg-emerald-600 text-white"
                        : "bg-slate-300 text-slate-700"
                  }`}
                >
                  {isDone ? (
                    <svg className="h-3 w-3" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                      <path
                        fillRule="evenodd"
                        d="M16.704 5.29a1 1 0 010 1.42l-7.25 7.25a1 1 0 01-1.414 0l-3.25-3.25a1 1 0 011.414-1.42l2.543 2.543 6.543-6.543a1 1 0 011.414 0z"
                        clipRule="evenodd"
                      />
                    </svg>
                  ) : (
                    step
                  )}
                </span>
                <span className="truncate">{t(labelKey)}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
