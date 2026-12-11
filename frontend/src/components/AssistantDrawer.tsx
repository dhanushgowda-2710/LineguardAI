import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  extractNotice,
  getActiveCaseId,
  getCase,
  updateNotice,
} from "../api";
import { useLanguage, type TranslationKey } from "../i18n/translations";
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

const QUICK_CHIP_KEYS: ReadonlyArray<{ key: TranslationKey; intent: string }> = [
  { key: "assistant.chip1", intent: "why account on hold" },
  { key: "assistant.chip2", intent: "which document upload" },
  { key: "assistant.chip3", intent: "don't have a shop bill" },
  { key: "assistant.chip4", intent: "fill my case from sms" },
  { key: "assistant.chip5", intent: "how long review" },
];

const SAMPLE_ASSISTANT_SMS =
  "Debit Freeze of Rs. 50,000 placed on HDFC Bank account under Complaint No: NCCRP-2026-77441 " +
  "dated 2026-03-15 by Bengaluru Cyber Crime Police Station. Disputed UTR: 604512349876, Disputed Amount Rs. 2,500.";

function describeCurrentPage(
  pathname: string,
  search: string,
  t: (k: TranslationKey) => string
): string {
  if (pathname.startsWith("/merchant/new")) return `${t("step.1.label")}`;
  if (pathname.startsWith("/case")) {
    const step = new URLSearchParams(search).get("step") || "2";
    if (step === "3") return `${t("step.3.label")}`;
    if (step === "4") return `${t("step.4.label")}`;
    if (step === "5") return `${t("step.5.label")}`;
    return `${t("step.2.label")}`;
  }
  if (pathname.startsWith("/report")) return `${t("step.6.label")}`;
  return t("heading.presentTracker");
}

function buildContextReply(
  query: string,
  activeCase: Case | null,
  pageLabel: string,
  t: (k: TranslationKey, vars?: Record<string, string | number>) => string
): { text: string; suggestEscalation: boolean; openSmsBox?: boolean } {
  const q = query.trim().toLowerCase();

  if (
    q.includes("sms") ||
    q.includes("fill my case") ||
    q.includes("auto") ||
    q.includes("एसएमएस") ||
    q.includes("भर")
  ) {
    return {
      text: t("assistant.reply.sms"),
      suggestEscalation: false,
      openSmsBox: true,
    };
  }

  if (
    (q.includes("why") && (q.includes("hold") || q.includes("freeze"))) ||
    q.includes("band") ||
    q.includes("kyu") ||
    q.includes("kyon") ||
    q.includes("account on hold") ||
    q.includes("होल्ड") ||
    q.includes("ಹೋಲ್ಡ್") ||
    q.includes("ಯಾಕೆ")
  ) {
    const noticeInfo = activeCase?.notice
      ? t("assistant.reply.holdCase", {
          title: cleanDisplayLabel(activeCase.title),
          bank: cleanDisplayLabel(activeCase.notice.bank) || "bank",
          held: formatInr(activeCase.notice.held_amount),
          disputed: formatInr(activeCase.notice.disputed_amount),
        })
      : "";
    return {
      text: t("assistant.reply.holdBase") + noticeInfo + t("assistant.reply.holdEnd"),
      suggestEscalation: false,
    };
  }

  if (
    q.includes("which document") ||
    q.includes("kya chahiye") ||
    q.includes("papers") ||
    q.includes("upload") ||
    q.includes("कागज") ||
    q.includes("ದಾಖಲೆ")
  ) {
    const noticeDone = activeCase?.notice
      ? t("assistant.reply.docsNoticeDone")
      : t("assistant.reply.docsNoticeNeed");
    const stmtDone = activeCase?.statement
      ? t("assistant.reply.docsStmtDone", { count: activeCase.statement.rows.length })
      : t("assistant.reply.docsStmtOpt");
    const billsDone =
      activeCase && activeCase.supporting_docs.length > 0
        ? t("assistant.reply.docsBillsDone", { count: activeCase.supporting_docs.length })
        : t("assistant.reply.docsBillsOpt");
    return {
      text: t("assistant.reply.docs", {
        page: pageLabel,
        notice: noticeDone,
        stmt: stmtDone,
        bills: billsDone,
      }),
      suggestEscalation: false,
    };
  }

  if (
    q.includes("don't have a shop bill") ||
    q.includes("no bill") ||
    q.includes("bill nahi") ||
    q.includes("rasid") ||
    q.includes("बिल नहीं") ||
    q.includes("ಬಿಲ್ ಇಲ್ಲ")
  ) {
    return {
      text: t("assistant.reply.noBill"),
      suggestEscalation: false,
    };
  }

  if (
    q.includes("how long") ||
    q.includes("time") ||
    q.includes("kab") ||
    q.includes("kitne din") ||
    q.includes("days") ||
    q.includes("कितना समय") ||
    q.includes("ಎಷ್ಟು ಸಮಯ")
  ) {
    const statusText = activeCase
      ? t("assistant.reply.statusPrefix", { status: formatWorkflowStatus(activeCase.status) })
      : "";
    return {
      text: t("assistant.reply.howLong") + statusText,
      suggestEscalation: false,
    };
  }

  if (q.includes("utr") || q.includes("reference")) {
    return {
      text: t("assistant.reply.utr"),
      suggestEscalation: false,
    };
  }

  if (
    q.includes("human") ||
    q.includes("support") ||
    q.includes("call") ||
    q.includes("agent") ||
    q.includes("officer") ||
    q.includes("बात") ||
    q.includes("ಸಂಪರ್ಕ")
  ) {
    return {
      text: t("assistant.reply.human"),
      suggestEscalation: true,
    };
  }

  return {
    text: t("assistant.reply.fallback", { query, page: pageLabel }),
    suggestEscalation: true,
  };
}

export function AssistantDrawer({ user }: { user: UserAccount }) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { t } = useLanguage();

  const [open, setOpen] = useState(false);
  const [activeCase, setActiveCase] = useState<Case | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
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

  function pushUserAndBot(displayText: string, intentText?: string) {
    const pageLabel = describeCurrentPage(pathname, search, t);
    const reply = buildContextReply(intentText ?? displayText, activeCase, pageLabel, t);
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, sender: "user", text: displayText },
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
        savedNote = t("assistant.smsSaved", { title: cleanDisplayLabel(updated.title) });
      }

      const stageText =
        evalRes.stage === "AI_VERIFIED"
          ? t("ai.headline.AI_VERIFIED", { confidence: evalRes.confidence })
          : evalRes.stage === "PARTIAL"
            ? t("ai.headline.PARTIAL", { confidence: evalRes.confidence })
            : t("ai.headline.NOT_VERIFIED");

      setMessages((prev) => [
        ...prev,
        {
          id: `a-sms-${Date.now()}`,
          sender: "assistant",
          text: t("assistant.smsDone", {
            stage: stageText,
            ref: extracted.reference_no.value ?? "—",
            disputed: extracted.disputed_amount_printed.value ?? "—",
            held: extracted.held_amount_printed.value ?? "—",
            utr: extracted.disputed_utr.value ?? "—",
            saved: savedNote,
          }),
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
              ? `${t("assistant.smsErr")} (${err.message})`
              : t("assistant.smsErr"),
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
        `User requested manual support on ${describeCurrentPage(pathname, search, t)}.`,
    });
    setOpenTicketId(ticket.ticketId);
    setSupportOpen(false);
    setSupportNote("");
    setMessages((prev) => [
      ...prev,
      {
        id: `a-tkt-${Date.now()}`,
        sender: "assistant",
        text: t("assistant.ticketConfirmed", { ticketId: ticket.ticketId }),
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
          <span>{t("assistant.pill")}</span>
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
            <div className="text-sm font-bold">{t("assistant.header")}</div>
            <div className="text-[11px] text-blue-100">
              {activeCase
                ? `${t("assistant.activePrefix")} ${cleanDisplayLabel(activeCase.title).slice(0, 32)}`
                : t("assistant.subDefault")}
            </div>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close assistant"
          onClick={() => setOpen(false)}
          className="cursor-pointer rounded-lg border border-white/25 bg-white/10 px-2.5 py-1 text-xs font-semibold text-white hover:bg-white/20"
        >
          {t("assistant.close")}
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto bg-[#F4F6F9] p-4">
        <div className="space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
            {t("assistant.quickTitle")}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_CHIP_KEYS.map(({ key, intent }) => {
              const label = t(key);
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => pushUserAndBot(label, intent)}
                  className="cursor-pointer rounded-xl border-[1.5px] border-blue-200 bg-white px-3 py-2 text-left text-xs font-semibold text-[#0F2942] shadow-xs transition hover:border-blue-400 hover:bg-blue-50"
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col items-start">
          <div className="max-w-[88%] whitespace-pre-line rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 shadow-xs">
            {t("assistant.welcome", {
              name: cleanDisplayLabel(user.display_name).split(" ")[0],
            })}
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
                {t("assistant.connectBtn")}
              </button>
            )}
          </div>
        ))}

        {smsOpen && (
          <div className="space-y-2.5 rounded-xl border-[1.5px] border-blue-300 bg-white p-3.5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#0F2942]">
                {t("assistant.smsBoxTitle")}
              </span>
              <button
                type="button"
                onClick={() => setSmsText(SAMPLE_ASSISTANT_SMS)}
                className="cursor-pointer text-xs font-semibold text-blue-600 underline"
              >
                {t("assistant.tryExampleSms")}
              </button>
            </div>
            <textarea
              rows={3}
              value={smsText}
              onChange={(e) => setSmsText(e.target.value)}
              placeholder={t("assistant.smsPlaceholder")}
              className="lg-input min-h-[76px] py-2 text-xs"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSmsOpen(false)}
                className="cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                {t("assistant.cancel")}
              </button>
              <button
                type="button"
                disabled={smsBusy || !smsText.trim()}
                onClick={handleAutoFillFromSms}
                className="lg-btn-primary min-h-[36px] px-3.5 py-1.5 text-xs"
              >
                {smsBusy ? t("assistant.readingSms") : t("assistant.autoFillSms")}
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
              {t("assistant.supportTitle")}
            </div>
            <textarea
              rows={2}
              value={supportNote}
              onChange={(e) => setSupportNote(e.target.value)}
              placeholder={t("assistant.supportPlaceholder")}
              className="lg-input min-h-[60px] py-2 text-xs"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSupportOpen(false)}
                className="cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-white"
              >
                {t("assistant.cancel")}
              </button>
              <button
                type="submit"
                className="cursor-pointer rounded-lg bg-amber-900 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-amber-800"
              >
                {t("assistant.createTicketBtn")}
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
            ? t("assistant.openTicketBtn", { ticketId: openTicketId })
            : t("assistant.stillNeedHelpBtn")}
        </button>

        <form onSubmit={handleSendText} className="flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t("assistant.inputPlaceholder")}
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
