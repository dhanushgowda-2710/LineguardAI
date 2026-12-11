import { useEffect, useRef } from "react";
import { StatusChip } from "./StatusChip";

interface HowToReadDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function HowToReadDrawer({ open, onClose }: HowToReadDrawerProps) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    closeBtnRef.current?.focus();

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="how-to-read-title"
        className="flex h-full w-full max-w-lg flex-col border-l border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2 id="how-to-read-title" className="text-lg font-bold text-slate-900">
            How to read this page
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close guide"
            className="cursor-pointer rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
          >
            Close
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm leading-relaxed text-slate-700">
          <section className="space-y-2">
            <h3 className="text-base font-bold text-slate-900">
              1. The three evidence labels
            </h3>
            <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex items-start gap-2.5">
                <StatusChip status="VERIFIED" />
                <p>
                  Confirmed by bank-sourced records (or a valid bank-signed statement). Note: a bank
                  record proves money arrived, not that goods were delivered.
                </p>
              </div>
              <div className="flex items-start gap-2.5">
                <StatusChip status="CLAIMED" />
                <p>
                  Provided by you or one party (such as an uploaded CSV statement or invoice) and not
                  independently confirmed by a bank.
                </p>
              </div>
              <div className="flex items-start gap-2.5">
                <StatusChip status="CONFLICTING" />
                <p>
                  Two records disagree (for example, a bill dated after the payment, a different
                  customer name, or an overlapping UTR across complaints).
                </p>
              </div>
            </div>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-base font-bold text-slate-900">
              2. Hold Check &amp; Coverage
            </h3>
            <p>
              <strong className="text-slate-900">Hold Check</strong> compares the total amount frozen
              or lien-marked by the bank against the disputed amount printed in the notice. It never
              says a hold is unlawful; it gives plain numbers and questions a reviewer may ask.
            </p>
            <p>
              <strong className="text-slate-900">Coverage</strong> checks whether your account
              balance ever dropped below the disputed amount after the credit arrived. Money in a
              bank account is mixed, so this does not identify which physical rupees were involved.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-base font-bold text-slate-900">
              3. Deadlines marked UNVERIFIED
            </h3>
            <div className="flex items-center gap-2">
              <StatusChip status="UNVERIFIED" />
              <span>means the timeline comes from published summaries, not the official SOP text.</span>
            </div>
            <p>
              If the total disputed amount is ₹50,000 or more, no automatic 90-day timeline is
              suggested.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-base font-bold text-slate-900">
              4. What LienGuard never does
            </h3>
            <ul className="list-disc space-y-1 pl-5">
              <li>LienGuard organises evidence. It does not decide innocence and cannot release money.</li>
              <li>It never scores or ranks people, never decides guilt, and gives no legal advice.</li>
              <li>It never connects live to banks, police portals, CFCFRMS, GST, or Account Aggregator.</li>
            </ul>
          </section>
        </div>
      </aside>
    </div>
  );
}
