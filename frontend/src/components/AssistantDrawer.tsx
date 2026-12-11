import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  extractNotice,
  getActiveCaseId,
  getCase,
  updateNotice,
} from "../api";
import type { Case, NoticeType, UserAccount } from "../types";
import {
  createSupportTicket,
  evaluateNoticeVerification,
  getOpenSupportTicketForCase,
  saveNoticeVerification,
} from "../utils/aiDocVerifier";
import { cleanDisplayLabel, formatWorkflowStatus } from "../utils/display";
import { formatInr } from "../utils/money";
import { HelpCircleIcon, SendIcon, SparklesIcon } from "./Icons";

interface ChatMessage {
  id: string;
  sender: "assistant" | "user";
  text: string;
  suggestEscalation?: boolean;
}

const QUICK_CHIPS = [
  "Why is my bank account on hold?",
  "Which documents do I need to upload?",
  "I don't have a shop bill — what should I do?",
  "Can you fill my case from my bank SMS?",
  "How long will the bank take to review?",
] as const;

const SAMPLE_ASSISTANT_SMS =
  "Debit Freeze of Rs. 50,000 placed on HDFC Bank account under Complaint No: NCCRP-2026-77441 " +
  "dated 2026-03-15 by Bengaluru Cyber Crime Police Station. Disputed UTR: 604512349876, Disputed Amount Rs. 2,500.";

function describeCurrentPage(pathname: string, search: string): string {
  if (pathname.startsWith("/merchant/new")) return "Step 1 (Create Your Case Folder)";
  if (pathname.startsWith("/case")) {
    const step = new URLSearchParams(search).get("step") || "2";
    if (step === "3") return "Step 3 (Bank Passbook CSV)";
    if (step === "4") return "Step 4 (Shop Bills)";
    if (step === "5") return "Step 5 (Send to Bank)";
    return "Step 2 (Bank Notice Details)";
  }
  if (pathname.startsWith("/report")) return "Step 6 (Report & Request Letters)";
  return "Present Case Tracker";
}

function buildContextReply(
  query: string,
  activeCase: Case | null,
  pageLabel: string
): { text: string; suggestEscalation: boolean; openSmsBox?: boolean } {
  const q = query.trim().toLowerCase();

  if (q.includes("sms") || q.includes("fill my case") || q.includes("auto")) {
    return {
      text: "Yes! Paste your bank freeze SMS or email in the box below, and I will read the amounts, complaint number, and UTR for you.",
      suggestEscalation: false,
      openSmsBox: true,
    };
  }

  if (
    q.includes("why") && (q.includes("hold") || q.includes("freeze")) ||
    q.includes("band") ||
    q.includes("kyu") ||
    q.includes("kyon") ||
    q.includes("account on hold")
  ) {
    const noticeInfo = activeCase?.notice
      ? ` Right now on "${cleanDisplayLabel(activeCase.title)}", ${cleanDisplayLabel(activeCase.notice.bank) || "your bank"} locked ${formatInr(activeCase.notice.held_amount)} because a police/cyber cell complaint questioned ${formatInr(activeCase.notice.disputed_amount)}.`
      : "";
    return {
      text:
        "A bank hold or freeze happens when police receive a cyber-fraud complaint about a payment that passed into an account, and ask the bank to lock money while checking." +
        noticeInfo +
        " Only a human bank officer or police officer can clear the hold after reviewing your papers.",
      suggestEscalation: false,
    };
  }

  if (
    q.includes("which document") ||
    q.includes("kya chahiye") ||
    q.includes("papers") ||
    q.includes("upload")
  ) {
    const noticeDone = activeCase?.notice ? "Added ✓" : "Needed in Step 2";
    const stmtDone = activeCase?.statement
      ? `${activeCase.statement.rows.length} rows added ✓`
      : "Optional (Step 3)";
    const billsDone =
      activeCase && activeCase.supporting_docs.length > 0
        ? `${activeCase.supporting_docs.length} uploaded ✓`
        : "Optional (Step 4)";
    return {
      text: `You are on ${pageLabel}. Here is what helps for your folder:\n1. Bank Notice or SMS: ${noticeDone}\n2. Bank Passbook CSV: ${stmtDone}\n3. Shop Bill / Invoice (if you have one): ${billsDone}`,
      suggestEscalation: false,
    };
  }

  if (
    q.includes("don't have a shop bill") ||
    q.includes("no bill") ||
    q.includes("bill nahi") ||
    q.includes("rasid")
  ) {
    return {
      text: "No problem at all! Many small cash or tea/kirana sales do not have printed bills. Skipping Step 4 does NOT mark you suspicious—our report notes this neutrally, and you can continue straight to Step 5 to send your folder.",
      suggestEscalation: false,
    };
  }

  if (
    q.includes("how long") ||
    q.includes("time") ||
    q.includes("kab") ||
    q.includes("kitne din") ||
    q.includes("days")
  ) {
    const statusText = activeCase
      ? ` Current folder status: ${formatWorkflowStatus(activeCase.status)}.`
      : "";
    return {
      text:
        "Banks and police do not have one fixed automatic release timer for every case. Published summaries mention 7 to 15 days for initial forwarding/replies, and 90 days only for smaller disputes under ₹50,000—actual timing depends on your bank and police order." +
        statusText,
      suggestEscalation: false,
    };
  }

  if (q.includes("utr") || q.includes("reference")) {
    return {
      text: "A UTR (or UPI Ref ID) is the 12-digit number printed on your PhonePe, GPay, Paytm, or bank SMS receipt (for example: 431902847512). It helps the bank match the exact payment.",
      suggestEscalation: false,
    };
  }

  if (q.includes("human") || q.includes("support") || q.includes("call") || q.includes("agent") || q.includes("officer")) {
    return {
      text: "I can connect your active folder directly to a Support Officer so they can call or guide you manually. Tap the button below to raise a support ticket.",
      suggestEscalation: true,
    };
  }

  return {
    text: `I want to make sure you get accurate help on "${query}". Since this needs case-specific guidance (you are on ${pageLabel}), please connect with our Support Specialist below and we will review your folder directly.`,
    suggestEscalation: true,
  };
}

export function AssistantDrawer({ user }: { user: UserAccount }) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [activeCase, setActiveCase] = useState<Case | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      sender: "assistant",
      text: `Namaste ${cleanDisplayLabel(user.display_name).split(" ")[0]}! Tap any question below, paste your bank SMS, or ask me in simple words.`,
    },
  ]);
  const [input, setInput] = useState("");
  const [smsOpen, setSmsOpen] = useState(false);
  const [smsText, setSmsText] = useState("");
  const [smsBusy, setSmsBusy] = useState(false);

  const [supportOpen, setSupportOpen] = useState(false);
  const [supportNote, setSupportNote] = useState("");
  const [openTicketId, setOpenTicketId] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function loadActive() {
      const cid = getActiveCaseId();
      if (!cid) {
        setActiveCase(null);
        setOpenTicketId(null);
        return;
      }
      getCase(cid)
        .then((c) => {
          setActiveCase(c);
          const ticket = getOpenSupportTicketForCase(c.id);
          setOpenTicketId(ticket ? ticket.ticketId : null);
        })
        .catch(() => {
          setActiveCase(null);
        });
    }
    loadActive();
    window.addEventListener("lienguard:active-case", loadActive);
    window.addEventListener("lienguard:ai-meta", loadActive);
    return () => {
      window.removeEventListener("lienguard:active-case", loadActive);
      window.removeEventListener("lienguard:ai-meta", loadActive);
    };
  }, [pathname, open]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, smsOpen, supportOpen, open]);

  function pushUserAndBot(queryText: string) {
    const pageLabel = describeCurrentPage(pathname, search);
    const reply = buildContextReply(queryText, activeCase, pageLabel);
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, sender: "user", text: queryText },
      {
        id: `a-${Date.now() + 1}`,
        sender: "assistant",
        text: reply.text,
        suggestEscalation: reply.suggestEscalation,
      },
    ]);
    if (reply.openSmsBox) {
      setSmsOpen(true);
    }
  }

  function handleSendText(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim()) return;
    const text = input.trim();
    setInput("");
    pushUserAndBot(text);
  }

  async function handleAutoFillFromSms() {
    if (!smsText.trim()) return;
    setSmsBusy(true);
    try {
      const extracted = await extractNotice({ text: smsText.trim() });
      const evalRes = evaluateNoticeVerification({
        rawText: smsText.trim(),
        extracted,
        values: {
          noticeType: extracted.notice_type.value ?? undefined,
          authority: extracted.authority.value ?? undefined,
          referenceNo: extracted.reference_no.value ?? undefined,
          bank: extracted.bank.value ?? undefined,
          placedOn: extracted.placed_on.value ?? undefined,
          disputedUtr: extracted.disputed_utr.value ?? undefined,
          disputedAmountPaise: extracted.disputed_amount_paise.value,
          heldAmountPaise: extracted.held_amount_paise.value,
        },
      });

      let savedNote = "";
      if (activeCase && extracted.disputed_amount_paise.value !== null) {
        const updated = await updateNotice(activeCase.id, {
          notice: {
            type: (extracted.notice_type.value as NoticeType) || "DEBIT_FREEZE",
            authority: extracted.authority.value || activeCase.notice?.authority || "",
            reference_no: extracted.reference_no.value || activeCase.notice?.reference_no || "",
            disputed_amount: extracted.disputed_amount_paise.value,
            held_amount: extracted.held_amount_paise.value,
            placed_on: extracted.placed_on.value,
            bank: extracted.bank.value || activeCase.assigned_bank || "",
            complaints: extracted.disputed_utr.value
              ? [
                  {
                    complaint_ref: extracted.reference_no.value || "COMP-1",
                    disputed_amount: extracted.disputed_amount_paise.value,
                    utr: extracted.disputed_utr.value,
                  },
                ]
              : [],
          },
          proposed_notice: extracted as unknown as Record<string, unknown>,
          extraction_mode: extracted.ai_mode,
          disputed_utr: extracted.disputed_utr.value || activeCase.disputed_utr,
        });
        saveNoticeVerification(updated.id, evalRes);
        setActiveCase(updated);
        window.dispatchEvent(new Event("lienguard:active-case"));
        savedNote = ` Saved directly into "${cleanDisplayLabel(updated.title)}"!`;
      }

      const stageText =
        evalRes.stage === "AI_VERIFIED"
          ? "AI Verified — All key details readable"
          : evalRes.stage === "PARTIAL"
            ? "Needs Clarification / Partial"
            : "Not Verified / Unclear";

      setMessages((prev) => [
        ...prev,
        {
          id: `a-sms-${Date.now()}`,
          sender: "assistant",
          text:
            `Done (${stageText})! Found: Complaint ${extracted.reference_no.value ?? "—"}, ` +
            `Questioned Amount ${extracted.disputed_amount_printed.value ?? "—"}, ` +
            `Locked Amount ${extracted.held_amount_printed.value ?? "—"}, ` +
            `UTR ${extracted.disputed_utr.value ?? "—"}.${savedNote}`,
        },
      ]);
      setSmsOpen(false);
      setSmsText("");
      if (activeCase && savedNote) {
        navigate(`/case/${activeCase.id}?step=2`);
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-err-${Date.now()}`,
          sender: "assistant",
          text:
            err instanceof Error
              ? `Could not read SMS (${err.message}). Would you like a manual support officer to check it?`
              : "Could not read SMS automatically.",
          suggestEscalation: true,
        },
      ]);
    } finally {
      setSmsBusy(false);
    }
  }

  function handleEscalateToSupport(e?: React.FormEvent) {
    e?.preventDefault();
    const ticket = createSupportTicket({
      caseId: activeCase?.id,
      caseTitle: activeCase ? cleanDisplayLabel(activeCase.title) : "General Case Folder",
      customerName: cleanDisplayLabel(user.display_name),
      note:
        supportNote.trim() ||
        `User requested manual support on ${describeCurrentPage(pathname, search)}.`,
    });
    setOpenTicketId(ticket.ticketId);
    setSupportOpen(false);
    setSupportNote("");
    setMessages((prev) => [
      ...prev,
      {
        id: `a-tkt-${Date.now()}`,
        sender: "assistant",
        text: `Forwarded to Support Specialist — Ticket #${ticket.ticketId} created. Our team will review your folder and call/reply shortly.`,
      },
    ]);
  }

  if (!open) {
    return (
      <div className="fixed bottom-5 right-5 z-40">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex cursor-pointer items-center gap-2.5 rounded-full bg-gradient-to-r from-[#0F2942] to-[#2563EB] px-5 py-3.5 text-sm font-bold text-white shadow-lg transition hover:scale-[1.02] hover:shadow-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <HelpCircleIcon className="h-5 w-5 shrink-0" />
          <span>Need Help? Ask LienGuard Assistant</span>
          {openTicketId && (
            <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[11px] font-extrabold text-[#0F2942]">
              #{openTicketId}
            </span>
          )}
        </button>
      </div>
    );
  }

  return (
    <aside
      aria-label="LienGuard Support Assistant"
      className="fixed bottom-4 right-4 z-50 flex h-[580px] max-h-[85vh] w-[calc(100vw-2rem)] max-w-md flex-col overflow-hidden rounded-2xl border-[1.5px] border-slate-300 bg-white shadow-2xl"
    >
      <div className="flex items-center justify-between gap-2 bg-gradient-to-r from-[#0F2942] to-[#1E40AF] px-4 py-3.5 text-white">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15">
            <SparklesIcon className="h-4 w-4" />
          </span>
          <div>
            <div className="text-sm font-bold">LienGuard Helper</div>
            <div className="text-[11px] text-blue-100">
              {activeCase
                ? `Active: ${cleanDisplayLabel(activeCase.title).slice(0, 32)}`
                : "Tap a question or ask in simple words"}
            </div>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close assistant"
          onClick={() => setOpen(false)}
          className="cursor-pointer rounded-lg border border-white/25 bg-white/10 px-2.5 py-1 text-xs font-semibold text-white hover:bg-white/20"
        >
          Close
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto bg-[#F4F6F9] p-4">
        <div className="space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
            Quick Tap Help (No typing needed)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => pushUserAndBot(chip)}
                className="cursor-pointer rounded-xl border-[1.5px] border-blue-200 bg-white px-3 py-2 text-left text-xs font-semibold text-[#0F2942] shadow-xs transition hover:border-blue-400 hover:bg-blue-50"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex flex-col ${
              msg.sender === "user" ? "items-end" : "items-start"
            }`}
          >
            <div
              className={`max-w-[88%] whitespace-pre-line rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed shadow-xs ${
                msg.sender === "user"
                  ? "bg-blue-600 font-medium text-white"
                  : "border border-slate-200 bg-white text-slate-900"
              }`}
            >
              {msg.text}
            </div>
            {msg.suggestEscalation && (
              <button
                type="button"
                onClick={() => setSupportOpen(true)}
                className="mt-1.5 cursor-pointer rounded-xl border-[1.5px] border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100"
              >
                Connect to Manual Support Officer →
              </button>
            )}
          </div>
        ))}

        {smsOpen && (
          <div className="space-y-2.5 rounded-xl border-[1.5px] border-blue-300 bg-white p-3.5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#0F2942]">
                Paste Bank Freeze SMS Here
              </span>
              <button
                type="button"
                onClick={() => setSmsText(SAMPLE_ASSISTANT_SMS)}
                className="cursor-pointer text-xs font-semibold text-blue-600 underline"
              >
                Try Example SMS
              </button>
            </div>
            <textarea
              rows={3}
              value={smsText}
              onChange={(e) => setSmsText(e.target.value)}
              placeholder="Paste SMS from your bank..."
              className="lg-input min-h-[76px] py-2 text-xs"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSmsOpen(false)}
                className="cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={smsBusy || !smsText.trim()}
                onClick={handleAutoFillFromSms}
                className="lg-btn-primary min-h-[36px] px-3.5 py-1.5 text-xs"
              >
                {smsBusy ? "Reading SMS..." : "Auto-Fill From SMS"}
              </button>
            </div>
          </div>
        )}

        {supportOpen && (
          <form
            onSubmit={handleEscalateToSupport}
            className="space-y-2.5 rounded-xl border-[1.5px] border-amber-300 bg-amber-50 p-3.5"
          >
            <div className="text-xs font-bold text-amber-950">
              Talk to a Human Support Officer
            </div>
            <textarea
              rows={2}
              value={supportNote}
              onChange={(e) => setSupportNote(e.target.value)}
              placeholder="Optional: phone number or short question (e.g. Need help uploading passbook)..."
              className="lg-input min-h-[60px] py-2 text-xs"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSupportOpen(false)}
                className="cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="cursor-pointer rounded-lg bg-amber-900 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-amber-800"
              >
                Create Support Ticket
              </button>
            </div>
          </form>
        )}

        <div ref={endRef} />
      </div>

      <div className="border-t border-slate-200 bg-white p-3 space-y-2">
        <button
          type="button"
          onClick={() => setSupportOpen((prev) => !prev)}
          className="w-full cursor-pointer rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 transition hover:bg-amber-100"
        >
          {openTicketId
            ? `Support Ticket #${openTicketId} Open — Request Another Callback`
            : "Still need help? Connect to Manual Support Officer"}
        </button>

        <form onSubmit={handleSendText} className="flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Type a simple question in English or Hinglish..."
            className="lg-input min-h-[42px] flex-1 py-2 text-sm"
          />
          <button
            type="submit"
            aria-label="Send message"
            className="lg-btn-primary min-h-[42px] px-3.5 py-2 text-sm"
          >
            <SendIcon className="h-4 w-4" />
          </button>
        </form>
      </div>
    </aside>
  );
}
