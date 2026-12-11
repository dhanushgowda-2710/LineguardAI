import type {
  Case,
  ExtractedInvoice,
  ExtractedNotice,
  Statement,
  SupportingDoc,
} from "../types";

export type DocVerificationStage = "AI_VERIFIED" | "PARTIAL" | "NOT_VERIFIED";

export interface DocVerificationResult {
  stage: DocVerificationStage;
  headline: string;
  detail: string;
  missingFields: string[];
  readableCount: number;
  totalKeyFields: number;
  evaluatedAt: string;
}

export interface CaseAiVerificationStore {
  notice?: DocVerificationResult;
  statement?: DocVerificationResult;
  docs?: Record<string, DocVerificationResult>;
}

export interface SupportTicket {
  ticketId: string;
  caseId: string;
  caseTitle: string;
  customerName: string;
  note: string;
  createdAt: string;
  status: "OPEN" | "RESOLVED";
}

const VERIFICATION_STORAGE_KEY = "lienguard_ai_doc_verification_v1";
const TICKETS_STORAGE_KEY = "lienguard_support_tickets_v1";

function notifyAiMetaChanged(): void {
  window.dispatchEvent(new Event("lienguard:ai-meta"));
}

function readVerificationMap(): Record<string, CaseAiVerificationStore> {
  try {
    const raw = localStorage.getItem(VERIFICATION_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, CaseAiVerificationStore>) : {};
  } catch {
    return {};
  }
}

function writeVerificationMap(map: Record<string, CaseAiVerificationStore>): void {
  localStorage.setItem(VERIFICATION_STORAGE_KEY, JSON.stringify(map));
  notifyAiMetaChanged();
}

export function getCaseAiVerification(caseId: string): CaseAiVerificationStore {
  return readVerificationMap()[caseId] ?? {};
}

export function saveNoticeVerification(caseId: string, result: DocVerificationResult): void {
  const map = readVerificationMap();
  map[caseId] = { ...(map[caseId] ?? {}), notice: result };
  writeVerificationMap(map);
}

export function saveStatementVerification(caseId: string, result: DocVerificationResult): void {
  const map = readVerificationMap();
  map[caseId] = { ...(map[caseId] ?? {}), statement: result };
  writeVerificationMap(map);
}

export function saveDocVerification(
  caseId: string,
  docKey: string,
  result: DocVerificationResult
): void {
  const map = readVerificationMap();
  const prev = map[caseId] ?? {};
  map[caseId] = {
    ...prev,
    docs: { ...(prev.docs ?? {}), [docKey]: result },
  };
  writeVerificationMap(map);
}

/**
 * Evaluate a freeze/lien notice upload or extracted notice into 3 clarity stages.
 */
export function evaluateNoticeVerification(params: {
  fileSize?: number;
  rawText?: string;
  extracted?: ExtractedNotice | null;
  values: {
    noticeType?: string;
    authority?: string;
    referenceNo?: string;
    bank?: string;
    placedOn?: string;
    disputedUtr?: string;
    disputedAmountPaise?: number | null;
    heldAmountPaise?: number | null;
  };
}): DocVerificationResult {
  const now = new Date().toISOString();
  const { fileSize, rawText, extracted, values } = params;

  const isEmptyOrCorruptFile =
    (fileSize !== undefined && fileSize < 40 && !rawText?.trim()) ||
    Boolean(extracted?.status_flag && !values.disputedAmountPaise && !values.referenceNo?.trim());

  const hasAmount = values.disputedAmountPaise !== null && values.disputedAmountPaise !== undefined && values.disputedAmountPaise > 0;
  const hasRefOrAuth = Boolean(values.referenceNo?.trim() || values.authority?.trim());
  const hasUtr = Boolean(values.disputedUtr?.trim());
  const hasBank = Boolean(values.bank?.trim());
  const hasDate = Boolean(values.placedOn?.trim());

  const keyChecks: Array<[string, boolean]> = [
    ["Complaint / Case Number or Police Station", hasRefOrAuth],
    ["Disputed Amount", hasAmount],
    ["Payment Reference (UTR)", hasUtr],
    ["Bank Name", hasBank],
  ];
  const readableCount = keyChecks.filter(([, ok]) => ok).length;
  const missingFields = keyChecks.filter(([, ok]) => !ok).map(([name]) => name);

  if (isEmptyOrCorruptFile || (rawText && rawText.trim().length > 0 && readableCount === 0)) {
    return {
      stage: "NOT_VERIFIED",
      headline: "Not Verified — Unclear or unrelated notice",
      detail:
        "Image/file is unclear or unrelated to a bank notice. Please re-upload a clear photo, PDF, or paste the bank SMS.",
      missingFields: keyChecks.map(([n]) => n),
      readableCount: 0,
      totalKeyFields: keyChecks.length,
      evaluatedAt: now,
    };
  }

  if (readableCount === keyChecks.length && (hasDate || values.heldAmountPaise !== null)) {
    return {
      stage: "AI_VERIFIED",
      headline: "AI Verified — All key details readable",
      detail: "Notice amount, complaint reference, bank name, and payment UTR are clear and ready for review.",
      missingFields: [],
      readableCount,
      totalKeyFields: keyChecks.length,
      evaluatedAt: now,
    };
  }

  if (readableCount >= 2) {
    return {
      stage: "PARTIAL",
      headline: "Needs Clarification / Partial",
      detail: `Readable notice, but missing: ${missingFields.join(", ")}. Please type what you have or upload a clearer page.`,
      missingFields,
      readableCount,
      totalKeyFields: keyChecks.length,
      evaluatedAt: now,
    };
  }

  return {
    stage: "NOT_VERIFIED",
    headline: "Not Verified — Key notice details missing",
    detail:
      "File could not be read reliably enough for automated pre-check. Please re-upload a clearer copy or fill the required fields.",
    missingFields,
    readableCount,
    totalKeyFields: keyChecks.length,
    evaluatedAt: now,
  };
}

/**
 * Evaluate a bank statement / passbook CSV into 3 clarity stages.
 */
export function evaluateStatementVerification(
  statement: Statement | null | undefined,
  fileSize?: number
): DocVerificationResult {
  const now = new Date().toISOString();
  if (!statement || statement.rows.length === 0 || (fileSize !== undefined && fileSize < 25)) {
    return {
      stage: "NOT_VERIFIED",
      headline: "Not Verified — Statement missing or empty",
      detail: "No readable transaction rows were found. Upload a valid CSV statement file.",
      missingFields: ["CSV transaction rows"],
      readableCount: 0,
      totalKeyFields: 3,
      evaluatedAt: now,
    };
  }

  const rowsWithDate = statement.rows.filter((r) => Boolean(r.date?.trim())).length;
  const rowsWithRef = statement.rows.filter((r) => Boolean(r.ref?.trim())).length;
  const rowsWithBal = statement.rows.filter((r) => typeof r.balance === "number").length;

  const missing: string[] = [];
  if (rowsWithDate < statement.rows.length) missing.push("Some transaction dates");
  if (rowsWithRef < Math.ceil(statement.rows.length * 0.5)) missing.push("UTR/reference numbers on some rows");
  if (rowsWithBal < statement.rows.length) missing.push("Running balance column");

  if (missing.length === 0) {
    return {
      stage: "AI_VERIFIED",
      headline: "AI Verified — Passbook CSV complete",
      detail: `${statement.rows.length} entries read cleanly with dates, payment references, and running balances.`,
      missingFields: [],
      readableCount: 3,
      totalKeyFields: 3,
      evaluatedAt: now,
    };
  }

  return {
    stage: "PARTIAL",
    headline: "Needs Clarification / Partial",
    detail: `Readable CSV (${statement.rows.length} rows), but missing: ${missing.join(", ")}.`,
    missingFields: missing,
    readableCount: 3 - missing.length,
    totalKeyFields: 3,
    evaluatedAt: now,
  };
}

/**
 * Evaluate a supporting shop bill / receipt into 3 clarity stages.
 */
export function evaluateDocVerification(params: {
  fileSize?: number;
  filename?: string;
  rawText?: string;
  extracted?: ExtractedInvoice | null;
  values: {
    invoiceNo?: string;
    date?: string;
    amountPaise?: number | null;
    customerName?: string;
    utr?: string;
  };
}): DocVerificationResult {
  const now = new Date().toISOString();
  const { fileSize, rawText, extracted, values } = params;

  const hasInv = Boolean(values.invoiceNo?.trim());
  const hasDate = Boolean(values.date?.trim());
  const hasAmt =
    values.amountPaise !== null && values.amountPaise !== undefined && values.amountPaise > 0;
  const hasPartyOrUtr = Boolean(values.customerName?.trim() || values.utr?.trim());

  const checks: Array<[string, boolean]> = [
    ["Invoice / Bill Number", hasInv],
    ["Bill Date", hasDate],
    ["Bill Amount", hasAmt],
    ["Customer Name or Payment Ref (UTR)", hasPartyOrUtr],
  ];
  const readableCount = checks.filter(([, ok]) => ok).length;
  const missingFields = checks.filter(([, ok]) => !ok).map(([n]) => n);

  const tinyOrCorrupt =
    (fileSize !== undefined && fileSize < 60 && !rawText?.trim() && readableCount === 0) ||
    Boolean(extracted?.status_flag && readableCount === 0);

  if (tinyOrCorrupt || readableCount === 0) {
    return {
      stage: "NOT_VERIFIED",
      headline: "Not Verified — Image/file is unclear",
      detail:
        "Image or file appears blurry, empty, or missing key bill details. Please re-upload a clear photo or PDF.",
      missingFields,
      readableCount: 0,
      totalKeyFields: checks.length,
      evaluatedAt: now,
    };
  }

  if (readableCount === checks.length && Boolean(values.utr?.trim())) {
    return {
      stage: "AI_VERIFIED",
      headline: "AI Verified — All key bill details readable",
      detail: "Invoice ID, date, amount, counterparty, and payment reference were read cleanly.",
      missingFields: [],
      readableCount,
      totalKeyFields: checks.length,
      evaluatedAt: now,
    };
  }

  if (readableCount >= 2) {
    return {
      stage: "PARTIAL",
      headline: "Needs Clarification / Partial",
      detail: `Readable bill, but missing ${
        values.utr?.trim() ? missingFields.join(", ") : [...missingFields, "Payment Reference (UTR)"].join(", ")
      } — please type it or upload a clearer copy.`,
      missingFields: values.utr?.trim()
        ? missingFields
        : Array.from(new Set([...missingFields, "Payment Reference (UTR)"])),
      readableCount,
      totalKeyFields: checks.length,
      evaluatedAt: now,
    };
  }

  return {
    stage: "NOT_VERIFIED",
    headline: "Not Verified — Insufficient bill details",
    detail: "Only 1 field could be read. Please re-upload a clear bill photo or fill in the details.",
    missingFields,
    readableCount,
    totalKeyFields: checks.length,
    evaluatedAt: now,
  };
}

/**
 * Compute overall AI document verification summary for any Case (combining persisted + live case data).
 */
export function computeCaseAiSummary(caseData: Case): {
  overallStage: DocVerificationStage;
  noticeResult: DocVerificationResult | null;
  statementResult: DocVerificationResult | null;
  docResults: Array<{ doc: SupportingDoc; result: DocVerificationResult }>;
  readableFields: number;
  totalFields: number;
  readabilityPct: number;
} {
  const stored = getCaseAiVerification(caseData.id);

  const noticeResult: DocVerificationResult | null =
    stored.notice ??
    (caseData.notice
      ? evaluateNoticeVerification({
          values: {
            noticeType: caseData.notice.type,
            authority: caseData.notice.authority,
            referenceNo: caseData.notice.reference_no,
            bank: caseData.notice.bank || caseData.assigned_bank || "",
            placedOn: caseData.notice.placed_on ?? "",
            disputedUtr: caseData.notice.complaints?.[0]?.utr ?? caseData.disputed_utr ?? "",
            disputedAmountPaise: caseData.notice.disputed_amount,
            heldAmountPaise: caseData.notice.held_amount,
          },
        })
      : null);

  const statementResult: DocVerificationResult | null =
    stored.statement ??
    (caseData.statement ? evaluateStatementVerification(caseData.statement) : null);

  const docResults = caseData.supporting_docs.map((doc) => {
    const fromStore = stored.docs?.[doc.id] ?? stored.docs?.[doc.file_sha256];
    const result =
      fromStore ??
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
    return { doc, result };
  });

  const allParts: DocVerificationResult[] = [
    ...(noticeResult ? [noticeResult] : []),
    ...(statementResult ? [statementResult] : []),
    ...docResults.map((d) => d.result),
  ];

  const readableFields = allParts.reduce((s, r) => s + r.readableCount, 0);
  const totalFields = allParts.reduce((s, r) => s + r.totalKeyFields, 0);
  const readabilityPct = totalFields > 0 ? Math.round((readableFields / totalFields) * 100) : 0;

  let overallStage: DocVerificationStage = "AI_VERIFIED";
  if (allParts.length === 0 || allParts.some((r) => r.stage === "NOT_VERIFIED")) {
    overallStage = allParts.some((r) => r.stage === "NOT_VERIFIED") ? "NOT_VERIFIED" : "PARTIAL";
  } else if (allParts.some((r) => r.stage === "PARTIAL")) {
    overallStage = "PARTIAL";
  }

  return {
    overallStage,
    noticeResult,
    statementResult,
    docResults,
    readableFields,
    totalFields,
    readabilityPct,
  };
}

// --- Support Tickets (Swiggy-style Assistant -> Bank Reviewer / Officer Escalation) ---

function readTickets(): SupportTicket[] {
  try {
    const raw = localStorage.getItem(TICKETS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as SupportTicket[]) : [];
  } catch {
    return [];
  }
}

function writeTickets(list: SupportTicket[]): void {
  localStorage.setItem(TICKETS_STORAGE_KEY, JSON.stringify(list));
  notifyAiMetaChanged();
}

export function getAllSupportTickets(): SupportTicket[] {
  return readTickets();
}

export function getOpenSupportTicketForCase(caseId: string): SupportTicket | undefined {
  return readTickets().find((t) => t.caseId === caseId && t.status === "OPEN");
}

export function createSupportTicket(params: {
  caseId?: string | null;
  caseTitle?: string | null;
  customerName: string;
  note: string;
}): SupportTicket {
  const num = Math.floor(1000 + Math.random() * 9000);
  const ticket: SupportTicket = {
    ticketId: `LG-${num}`,
    caseId: params.caseId || "general",
    caseTitle: params.caseTitle || "General Account Help",
    customerName: params.customerName,
    note: params.note.trim() || "Customer requested manual phone/review assistance via Assistant.",
    createdAt: new Date().toISOString(),
    status: "OPEN",
  };
  const next = [ticket, ...readTickets()];
  writeTickets(next);
  return ticket;
}

export function resolveSupportTicket(ticketId: string): void {
  const updated = readTickets().map((t) =>
    t.ticketId === ticketId ? { ...t, status: "RESOLVED" as const } : t
  );
  writeTickets(updated);
}
