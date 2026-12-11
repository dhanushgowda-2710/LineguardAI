import type { CaseWorkflowStatus, NoticeType, SourceTrust, UserRole } from "../types";

/**
 * Strip synthetic parenthetical markers from titles/labels for clean workspace presentation.
 */
export function cleanDisplayLabel(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .replace(/\s*\(fictional\)/gi, "")
    .replace(/\s*\(simulated\)/gi, "")
    .replace(/,\s*SIMULATED/gi, "")
    .replace(/SIMULATED/gi, "")
    .replace(/Demo\s+National\s+Bank/gi, "National Commercial Bank")
    .replace(/Sample\s+Cooperative\s+Bank/gi, "Cooperative Urban Bank")
    .replace(/Cyber\s+Crime\s+Reporting\s+Cell/gi, "Cyber Crime Investigation Cell")
    .trim();
}

export function formatNoticeType(type: NoticeType | string): string {
  switch (type) {
    case "DEBIT_FREEZE":
      return "Debit Freeze";
    case "LIEN":
      return "Lien Mark";
    case "UNKNOWN":
      return "Unspecified Hold";
    default:
      return type;
  }
}

export function formatSourceTrust(trust: SourceTrust | string): string {
  switch (trust) {
    case "BANK_FEED_SIMULATED":
      return "Bank Feed Record";
    case "BANK_SIGNED_PDF_VALID":
      return "Bank-Verified Official Record";
    case "USER_UPLOAD":
      return "Account Holder Upload";
    default:
      return trust;
  }
}

const OBSERVATION_LABELS: Record<string, string> = {
  credits_90d_total: "90-day credits total",
  disputed_share_pct: "Disputed share of 90-day credits",
  distinct_payers_90d: "Distinct payers (90 days)",
  statement_days_covered: "Statement span",
  median_credit: "Median credit amount",
  debits_within_24h_after_credit: "Debits within 24h after credit",
};

export function formatObservationName(name: string): string {
  return OBSERVATION_LABELS[name] ?? name.replace(/_/g, " ");
}

export function formatWorkflowStatus(status: CaseWorkflowStatus | string): string {
  switch (status) {
    case "DRAFT":
      return "Draft";
    case "SUBMITTED":
      return "Submitted to Bank";
    case "BANK_REVIEW":
      return "Under Bank Review";
    case "DOC_REQUESTED":
      return "Document Requested";
    case "FORWARDED_TO_OFFICER":
      return "Escalated to Further Officer";
    case "OFFICER_INFO_REQUESTED":
      return "Officer Requested Info";
    case "OFFICER_REVIEW_RECORDED":
      return "Officer Update Recorded";
    case "BANK_REVIEW_COMPLETED":
      return "Review Completed";
    default:
      return status;
  }
}

export function formatRoleName(role: UserRole | string): string {
  switch (role) {
    case "MERCHANT":
      return "Account Holder";
    case "BANK_REVIEWER":
      return "Bank Reviewer";
    case "INVESTIGATING_OFFICER":
      return "Investigating Officer";
    default:
      return role;
  }
}

export function roleBadgeClasses(role: UserRole | string): string {
  switch (role) {
    case "MERCHANT":
      return "border-blue-200 bg-blue-50 text-blue-800";
    case "BANK_REVIEWER":
      return "border-indigo-200 bg-indigo-50 text-indigo-800";
    case "INVESTIGATING_OFFICER":
      return "border-amber-200 bg-amber-50 text-amber-800";
    default:
      return "border-slate-200 bg-slate-100 text-slate-700";
  }
}

export function workflowStatusBadgeClasses(status: CaseWorkflowStatus | string): string {
  switch (status) {
    case "BANK_REVIEW_COMPLETED":
    case "OFFICER_REVIEW_RECORDED":
      return "border-emerald-200 bg-emerald-50 text-emerald-700";
    case "SUBMITTED":
    case "BANK_REVIEW":
      return "border-blue-200 bg-blue-50 text-blue-700";
    case "DOC_REQUESTED":
    case "OFFICER_INFO_REQUESTED":
    case "FORWARDED_TO_OFFICER":
      return "border-amber-200 bg-amber-50 text-amber-800";
    default:
      return "border-slate-200 bg-slate-100 text-slate-700";
  }
}

const SMALL_WORDS = new Set(["of", "the", "and", "in", "on", "at", "to", "for", "by", "from"]);
const KEEP_UPPER = new Set(["SBI", "HDFC", "ICICI", "PNB", "UPI", "UTR", "NCCRP", "NCRP", "PS", "CID"]);

/**
 * Convert ALL-CAPS authority / police station strings to clean Title Case.
 */
export function formatAuthorityName(raw: string | null | undefined): string {
  const cleaned = cleanDisplayLabel(raw);
  if (!cleaned) return "";
  const lettersOnly = cleaned.replace(/[^A-Za-z]/g, "");
  const looksAllCaps = lettersOnly.length > 4 && lettersOnly === lettersOnly.toUpperCase();
  if (!looksAllCaps) return cleaned;

  return cleaned
    .split(/(\s+|,|-|\/)/)
    .map((token, idx) => {
      if (!/[A-Za-z]/.test(token)) return token;
      const upper = token.toUpperCase();
      if (KEEP_UPPER.has(upper)) return upper;
      const lower = token.toLowerCase();
      if (idx > 0 && SMALL_WORDS.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join("");
}

/**
 * Convert ISO timestamp string into clean local human-readable date/time (e.g. "11 Dec 2026, 08:52 PM").
 */
export function formatReadableDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(parsed);
}

const ACTION_TYPE_LABELS: Record<string, string> = {
  submit_case: "Case Submitted to Bank",
  request_docs: "Additional Documents Requested",
  internal_remark: "Internal Bank Review Note",
  complete_review: "Bank Evidence Review Completed",
  forward_to_officer: "Forwarded to Investigating Officer",
  officer_remark: "Investigating Officer Remark",
  request_info: "Officer Requested Information",
  upload_bank_statement: "Bank Statement Record Attached",
};

export function formatWorkflowActionLabel(actionType: string | null | undefined): string {
  if (!actionType) return "Update";
  const normalized = actionType.toLowerCase().trim();
  if (ACTION_TYPE_LABELS[normalized]) return ACTION_TYPE_LABELS[normalized];
  return normalized
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

const AUDIT_EVENT_LABELS: Record<string, string> = {
  CASE_CREATED: "Folder Created",
  FILE_ADDED: "Document Uploaded",
  EXTRACTION_RUN: "AI Document Read",
  FIELD_EDITED: "Details Updated",
  CHECKS_RUN: "Verification Checks Run",
  REPORT_GENERATED: "Report PDF Generated",
  CASE_SUBMITTED: "Submitted to Bank",
  BANK_REVIEW_ACTION: "Bank Review Action",
  OFFICER_ACTION: "Investigating Officer Action",
  CASE_FORWARDED: "Forwarded to Investigating Officer",
};

export function formatAuditEventType(eventType: string | null | undefined): string {
  if (!eventType) return "Activity Recorded";
  const upper = eventType.toUpperCase().trim();
  if (AUDIT_EVENT_LABELS[upper]) return AUDIT_EVENT_LABELS[upper];
  return upper
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatAuditActor(actor: string | null | undefined): string {
  if (!actor) return "LienGuard System";
  const lower = actor.toLowerCase().trim();
  if (lower.startsWith("user-merchant") || lower === "merchant") return "Account Holder";
  if (lower.startsWith("user-bank") || lower === "bank_reviewer" || lower === "reviewer") {
    return "Bank Reviewer";
  }
  if (lower.startsWith("user-officer") || lower === "investigating_officer" || lower === "officer") {
    return "Investigating Officer";
  }
  if (lower === "system") return "LienGuard System";
  if (/^user-[a-z0-9-]+$/i.test(actor.trim())) return "Authorized User";
  return cleanDisplayLabel(actor);
}

export function formatLedgerBasis(basis: string | null | undefined): string {
  if (!basis) return "—";
  return basis
    .replace(/statement\.rows\[\]\.ref/gi, "Statement UTR")
    .replace(/statement\.rows\[\]\.credit\s*>\s*0/gi, "Credit Amount")
    .replace(/statement\.rows\[\]\.credit/gi, "Statement Credit")
    .replace(/statement\.rows\[\]\.date/gi, "Credit Date")
    .replace(/statement\.source_trust/gi, "Statement Source")
    .replace(/notice\.complaints\[\]\.utr/gi, "Complaint UTR")
    .replace(/notice\.disputed_amount/gi, "Disputed Amount")
    .replace(/notice\.held_amount/gi, "Held Amount")
    .replace(/complaints\[\]/gi, "Complaint Details")
    .replace(/supporting_docs\[\]\.utr/gi, "Bill UTR")
    .replace(/supporting_docs\[\]\.amount/gi, "Bill Amount")
    .replace(/supporting_docs\[\]\.date/gi, "Bill Date")
    .replace(/supporting_docs\[\]\.customer_name/gi, "Buyer Name")
    .replace(/supporting_docs\[\]\.file_sha256/gi, "File Hash")
    .replace(/supporting_docs\[\]\.invoice_no/gi, "Invoice No")
    .replace(/doc\.amount/gi, "Bill Amount")
    .replace(/doc\.date/gi, "Bill Date")
    .replace(/doc\.utr/gi, "Bill UTR")
    .replace(/credit\.date/gi, "Credit Date")
    .replace(/credit\.ref/gi, "Statement UTR")
    .replace(/payer similarity\s*>=\s*80/gi, "Customer Name Match")
    .replace(/\s*<=\s*/g, " ≤ ")
    .replace(/\s*==\s*/g, " = ");
}

export function formatRecordTypeLabel(recordType: string | null | undefined): string {
  if (!recordType) return "Missing Record";
  return recordType
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
