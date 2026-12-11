import { LANGUAGE_OPTIONS, useLanguage } from "../i18n/translations";

export function LanguageSwitcher() {
  const { lang, setLang } = useLanguage();

  return (
    <div
      role="group"
      aria-label="Select language"
      className="inline-flex shrink-0 items-center rounded-lg border border-slate-300 bg-slate-50 p-0.5"
    >
      {LANGUAGE_OPTIONS.map((option) => {
        const active = lang === option.code;
        return (
          <button
            key={option.code}
            type="button"
            aria-pressed={active}
            onClick={() => setLang(option.code)}
            className={`cursor-pointer whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-semibold transition ${
              active
                ? "bg-[#0F2942] text-white shadow-xs"
                : "text-slate-700 hover:bg-white hover:text-[#0F2942]"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
