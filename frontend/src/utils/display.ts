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
      return "Digitally Signed Bank Statement";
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
