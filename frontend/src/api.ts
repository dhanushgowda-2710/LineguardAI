import type {
  AnalysisResult,
  AuditEvent,
  AuditVerifyResult,
  Case,
  CaseSummaryItem,
  DemoAccountHint,
  DocKind,
  ExtractedInvoice,
  ExtractedNotice,
  FundFlowGraph,
  LoginResponse,
  Notice,
  ScenarioSummary,
  UserAccount,
  WorkflowActionItem,
} from "./types";

export const API_URL = import.meta.env.VITE_API_URL || "http://localhost:8000";
const TOKEN_STORAGE_KEY = "lienguard_auth_token";
const ACTIVE_CASE_STORAGE_KEY = "lienguard_active_case_id";

export function getActiveCaseId(): string | null {
  return localStorage.getItem(ACTIVE_CASE_STORAGE_KEY);
}

export function setActiveCaseId(caseId: string | null): void {
  if (caseId) {
    localStorage.setItem(ACTIVE_CASE_STORAGE_KEY, caseId);
  } else {
    localStorage.removeItem(ACTIVE_CASE_STORAGE_KEY);
  }
  window.dispatchEvent(new Event("lienguard:active-case"));
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

export interface HealthResponse {
  status: string;
  ai_mode: string;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init?.headers);
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers,
  });
  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const errBody = (await response.json()) as { detail?: string };
      if (errBody.detail) {
        detail = errBody.detail;
      }
    } catch {
      // Ignore JSON parse errors on non-JSON error responses
    }
    throw new Error(detail);
  }
  return response.json() as Promise<T>;
}

export function getDemoAccounts(): Promise<DemoAccountHint[]> {
  return requestJson<DemoAccountHint[]>("/auth/demo-accounts");
}

export async function login(email: string, password: string): Promise<LoginResponse> {
  const res = await requestJson<LoginResponse>("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  setStoredToken(res.token);
  return res;
}

export function fetchCurrentUser(): Promise<UserAccount> {
  return requestJson<UserAccount>("/auth/me");
}

export function listCases(): Promise<CaseSummaryItem[]> {
  return requestJson<CaseSummaryItem[]>("/cases");
}

export function submitCase(caseId: string): Promise<Case> {
  return requestJson<Case>(`/cases/${encodeURIComponent(caseId)}/submit`, {
    method: "POST",
  });
}

export function getWorkflowActions(caseId: string): Promise<WorkflowActionItem[]> {
  return requestJson<WorkflowActionItem[]>(
    `/cases/${encodeURIComponent(caseId)}/workflow`
  );
}

export function bankReviewAction(
  caseId: string,
  payload: { action: string; message: string; department?: string }
): Promise<Case> {
  return requestJson<Case>(`/cases/${encodeURIComponent(caseId)}/bank-review`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function uploadBankStatement(
  caseId: string,
  file: File,
  accountLabel: string,
  amountUnit: "paise" | "rupees" = "paise"
): Promise<Case> {
  const form = new FormData();
  form.append("file", file);
  form.append("account_label", accountLabel);
  form.append("amount_unit", amountUnit);
  return requestJson<Case>(`/cases/${encodeURIComponent(caseId)}/bank-statement`, {
    method: "POST",
    body: form,
  });
}

export function officerAction(
  caseId: string,
  payload: { action: string; message: string }
): Promise<Case> {
  return requestJson<Case>(`/cases/${encodeURIComponent(caseId)}/officer-action`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function uploadOfficerDoc(
  caseId: string,
  file: File,
  note: string
): Promise<Case> {
  const form = new FormData();
  form.append("file", file);
  form.append("note", note);
  return requestJson<Case>(`/cases/${encodeURIComponent(caseId)}/officer-docs`, {
    method: "POST",
    body: form,
  });
}

export function getHealth(): Promise<HealthResponse> {
  return requestJson<HealthResponse>("/health");
}

export function getDemoScenarios(): Promise<ScenarioSummary[]> {
  return requestJson<ScenarioSummary[]>("/demo/scenarios");
}

export function loadDemoScenario(
  scenarioId: string,
  assignDefaultBank = false
): Promise<Case> {
  const qs = assignDefaultBank ? "?assign_default_bank=true" : "";
  return requestJson<Case>(`/demo/load/${encodeURIComponent(scenarioId)}${qs}`, {
    method: "POST",
  });
}

export function createCase(payload: {
  title: string;
  disputed_utr?: string | null;
  account_number?: string | null;
  assigned_bank?: string | null;
}): Promise<Case> {
  return requestJson<Case>("/cases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function getCase(caseId: string): Promise<Case> {
  return requestJson<Case>(`/cases/${encodeURIComponent(caseId)}`);
}

export function extractNotice(input: {
  text?: string;
  file?: File;
}): Promise<ExtractedNotice> {
  if (input.file) {
    const form = new FormData();
    form.append("file", input.file);
    return requestJson<ExtractedNotice>("/extract/notice", {
      method: "POST",
      body: form,
    });
  }
  return requestJson<ExtractedNotice>("/extract/notice", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: input.text ?? "" }),
  });
}

export function extractInvoice(input: {
  text?: string;
  file?: File;
}): Promise<ExtractedInvoice> {
  if (input.file) {
    const form = new FormData();
    form.append("file", input.file);
    return requestJson<ExtractedInvoice>("/extract/invoice", {
      method: "POST",
      body: form,
    });
  }
  return requestJson<ExtractedInvoice>("/extract/invoice", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: input.text ?? "" }),
  });
}

export function updateNotice(
  caseId: string,
  payload: {
    notice: Notice;
    proposed_notice?: Record<string, unknown> | null;
    extraction_mode?: string | null;
    extraction_model?: string | null;
    disputed_utr?: string | null;
  }
): Promise<Case> {
  return requestJson<Case>(`/cases/${encodeURIComponent(caseId)}/notice`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function uploadStatement(
  caseId: string,
  file: File,
  accountLabel: string,
  amountUnit: "paise" | "rupees" = "paise"
): Promise<Case> {
  const form = new FormData();
  form.append("file", file);
  form.append("account_label", accountLabel);
  form.append("amount_unit", amountUnit);
  return requestJson<Case>(`/cases/${encodeURIComponent(caseId)}/statement`, {
    method: "POST",
    body: form,
  });
}

export function uploadSupportingDoc(
  caseId: string,
  params: {
    file: File;
    kind: DocKind;
    invoiceNo?: string;
    date?: string;
    amountPaise?: number | null;
    customerName?: string;
    utr?: string;
    proposedJson?: Record<string, unknown> | null;
    extractionMode?: string | null;
  }
): Promise<Case> {
  const form = new FormData();
  form.append("file", params.file);
  form.append("kind", params.kind);
  if (params.invoiceNo) form.append("invoice_no", params.invoiceNo);
  if (params.date) form.append("date", params.date);
  if (params.amountPaise !== undefined && params.amountPaise !== null) {
    form.append("amount_paise", String(params.amountPaise));
  }
  if (params.customerName) form.append("customer_name", params.customerName);
  if (params.utr) form.append("utr", params.utr);
  if (params.proposedJson) form.append("proposed_json", JSON.stringify(params.proposedJson));
  if (params.extractionMode) form.append("extraction_mode", params.extractionMode);
  return requestJson<Case>(`/cases/${encodeURIComponent(caseId)}/docs`, {
    method: "POST",
    body: form,
  });
}

export function analyzeCase(caseId: string): Promise<AnalysisResult> {
  return requestJson<AnalysisResult>(`/cases/${encodeURIComponent(caseId)}/analyze`, {
    method: "POST",
  });
}

export function getAnalysis(caseId: string): Promise<AnalysisResult> {
  return requestJson<AnalysisResult>(`/cases/${encodeURIComponent(caseId)}/analysis`);
}

export function getGraph(caseId: string): Promise<FundFlowGraph> {
  return requestJson<FundFlowGraph>(`/cases/${encodeURIComponent(caseId)}/graph`);
}

export function getAudit(caseId: string): Promise<AuditEvent[]> {
  return requestJson<AuditEvent[]>(`/cases/${encodeURIComponent(caseId)}/audit`);
}

export function verifyAudit(caseId: string): Promise<AuditVerifyResult> {
  return requestJson<AuditVerifyResult>(`/cases/${encodeURIComponent(caseId)}/audit/verify`);
}

export async function downloadPdf(path: string, filename: string): Promise<void> {
  const token = getStoredToken();
  const headers = new Headers();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const response = await fetch(`${API_URL}${path}`, { headers });
  if (!response.ok) {
    let detail = `Download failed (${response.status})`;
    try {
      const errBody = (await response.json()) as { detail?: string };
      if (errBody.detail) detail = errBody.detail;
    } catch {
      // Ignore parse failure on binary response
    }
    throw new Error(detail);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
