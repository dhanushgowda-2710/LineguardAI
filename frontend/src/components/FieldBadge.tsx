import { useState, type ReactNode } from "react";
import { HelpCircleIcon } from "./Icons";

export function FieldRequirementBadge({ required }: { required?: boolean }) {
  if (required) {
    return (
      <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700">
        Required *
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
      Optional
    </span>
  );
}

export function FieldCueBadge({ cue }: { cue: "auto" | "needed" | "ready" }) {
  if (cue === "auto") {
    return (
      <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
        Auto-filled ✓
      </span>
    );
  }
  if (cue === "needed") {
    return (
      <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
        Needed
      </span>
    );
  }
  return null;
}

export function RequiredFieldsBanner() {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-[15px] text-[#0F2942]">
      <span>Only fill the fields marked</span>
      <FieldRequirementBadge required />
      <span>to move to the next step. Optional fields can be skipped anytime.</span>
    </div>
  );
}

export function HelpExampleDrawer({
  buttonLabel = "Need Help? Click for Example",
  children,
}: {
  buttonLabel?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="rounded-xl border border-slate-300 bg-white">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-3 text-left text-[15px] font-semibold text-blue-700 hover:bg-blue-50/60"
      >
        <span className="flex items-center gap-2">
          <HelpCircleIcon className="h-5 w-5 shrink-0 text-blue-600" />
          <span>{buttonLabel}</span>
        </span>
        <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
          {open ? "Hide" : "Show"}
        </span>
      </button>
      {open && (
        <div className="border-t border-slate-200 bg-[#EEF2F6]/60 px-4 py-3.5 text-[15px] text-slate-800">
          {children}
        </div>
      )}
    </div>
  );
}
