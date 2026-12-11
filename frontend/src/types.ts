export type NoticeType = "LIEN" | "DEBIT_FREEZE" | "UNKNOWN";

export type SourceTrust =
  | "BANK_FEED_SIMULATED"
  | "BANK_SIGNED_PDF_VALID"
  | "USER_UPLOAD";

export type DocKind = "INVOICE" | "POS" | "DELIVERY" | "OTHER";

export type LedgerStatus = "VERIFIED" | "CLAIMED" | "CONFLICTING";

export type HoldFlag =
  | "HOLD_EXCEEDS_DISPUTED"
  | "HOLD_MATCHES_DISPUTED"
  | "HOLD_LESS_THAN_DISPUTED"
  | "HOLD_UNKNOWN";

export interface ComplaintRef {
  complaint_ref: string;
  disputed_amount: number;
  utr: string;
}

export interface Notice {
  type: NoticeType;
  authority: string;
  reference_no: string;
  disputed_amount: number;
  held_amount: number | null;
  placed_on: string | null;
  bank: string;
  complaints: ComplaintRef[];
}

export interface StatementRow {
  date: string;
  time: string | null;
  description: string;
  ref: string;
  debit: number;
  credit: number;
  balance: number;
  counterparty: string;
}

export interface Statement {
  source_trust: SourceTrust;
  account_label: string;
  filename: string | null;
  file_sha256: string | null;
  rows: StatementRow[];
}

export interface SupportingDoc {
  id: string;
  kind: DocKind;
  filename: string | null;
  invoice_no: string | null;
  date: string | null;
  amount: number | null;
  customer_name: string | null;
  utr: string | null;
  file_sha256: string;
  source_trust: SourceTrust;
}

export interface UpstreamTransfer {
  id: string;
  from_account: string;
  to_account: string;
  amount: number | null;
  date: string | null;
  utr: string | null;
  is_gap: boolean;
  note: string;
  simulated: boolean;
}

export type UserRole = "MERCHANT" | "BANK_REVIEWER" | "INVESTIGATING_OFFICER";

export type CaseWorkflowStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "BANK_REVIEW"
  | "DOC_REQUESTED"
  | "FORWARDED_TO_OFFICER"
  | "OFFICER_INFO_REQUESTED"
  | "OFFICER_REVIEW_RECORDED"
  | "BANK_REVIEW_COMPLETED";

export type WorkflowVisibility =
  | "MERCHANT_VISIBLE"
  | "BANK_INTERNAL"
  | "OFFICER_VISIBLE";

export interface UserAccount {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
  bank_name: string | null;
  department: string | null;
}

export interface DemoAccountHint {
  email: string;
  password: string;
  display_name: string;
  role: UserRole;
  scope_label: string;
}

export interface LoginResponse {
  token: string;
  user: UserAccount;
}

export interface WorkflowActionItem {
  id: string;
  case_id: string;
  actor_user_id: string;
  actor_name: string;
  actor_role: UserRole;
  action_type: string;
  visibility: WorkflowVisibility;
  message: string;
  new_status: CaseWorkflowStatus | null;
  created_at: string;
}

export interface CaseSummaryItem {
  id: string;
  title: string;
  created_at: string;
  simulated: boolean;
  scenario_id: string | null;
  status: CaseWorkflowStatus;
  assigned_bank: string | null;
  forwarded_department: string | null;
  disputed_utr: string | null;
  disputed_amount: number | null;
  held_amount: number | null;
  notice_type: NoticeType | null;
  has_analysis: boolean;
  doc_count: number;
  pending_request_message: string | null;
}

export interface Case {
  id: string;
  title: string;
  created_at: string;
  simulated: boolean;
  scenario_id: string | null;
  disputed_utr: string | null;
  account_last4: string | null;
  has_analysis: boolean;
  status: CaseWorkflowStatus;
  owner_user_id: string | null;
  assigned_bank: string | null;
  forwarded_department: string | null;
  submitted_at: string | null;
  forwarded_at: string | null;
  notice: Notice | null;
  statement: Statement | null;
  supporting_docs: SupportingDoc[];
  upstream_records: UpstreamTransfer[];
}

export interface LedgerItem {
  id: string;
  subject: string;
  status: LedgerStatus;
  verified_what: string;
  basis: string;
  sources: string[];
}

export interface MissingRecord {
  id: string;
  record_type: string;
  description: string;
  note: string;
}

export interface HoldCheckResult {
  flag: HoldFlag;
  held_amount: number | null;
  disputed_total: number;
  difference: number | null;
  summary: string;
  questions_for_reviewer: string[];
}

export interface CoverageResult {
  disputed_total: number;
  lowest_balance: number | null;
  current_balance: number | null;
  covers_disputed: boolean | null;
  summary: string;
  fungibility_note: string;
}

export interface Observation {
  name: string;
  value: number | string | null;
  plain_meaning: string;
  formatted_value: string;
}

export interface DeadlineNote {
  id: string;
  date: string | null;
  text: string;
  verified: boolean;
  source: string;
  days: number | null;
}

export interface AnalysisResult {
  case_id: string;
  engine_version: string;
  analyzed_at: string;
  simulated: boolean;
  incomplete: boolean;
  incomplete_reason: string | null;
  ledger: LedgerItem[];
  missing_records: MissingRecord[];
  hold_check: HoldCheckResult;
  coverage: CoverageResult;
  observations: Observation[];
  deadline_notes: DeadlineNote[];
  analysis_sha256: string;
}

export interface AuditEvent {
  seq: number;
  case_id: string;
  timestamp: string;
  event_type: string;
  actor: string;
  payload: Record<string, unknown>;
  prev_hash: string;
  hash: string;
}

export interface AuditVerifyResult {
  valid: boolean;
  checked_events: number;
  first_broken_seq: number | null;
  first_broken_event_type: string | null;
  reason: string | null;
}

export interface ScenarioSummary {
  id: string;
  title: string;
  story: string;
  simulated: boolean;
}

export interface ExtractedField<T> {
  value: T | null;
  confidence: number;
  evidence_text: string | null;
}

export interface ExtractedNotice {
  notice_type: ExtractedField<string>;
  authority: ExtractedField<string>;
  reference_no: ExtractedField<string>;
  bank: ExtractedField<string>;
  placed_on: ExtractedField<string>;
  disputed_utr: ExtractedField<string>;
  disputed_amount_printed: ExtractedField<string>;
  disputed_amount_paise: ExtractedField<number>;
  held_amount_printed: ExtractedField<string>;
  held_amount_paise: ExtractedField<number>;
  ai_mode: string;
  status_flag: string | null;
  requires_human_confirmation: boolean;
}

export interface ExtractedInvoice {
  doc_kind: ExtractedField<string>;
  invoice_no: ExtractedField<string>;
  date: ExtractedField<string>;
  customer_name: ExtractedField<string>;
  utr: ExtractedField<string>;
  amount_printed: ExtractedField<string>;
  amount_paise: ExtractedField<number>;
  ai_mode: string;
  status_flag: string | null;
  requires_human_confirmation: boolean;
}

export interface GraphNode {
  id: string;
  label: string;
  role: string;
  simulated: boolean;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  amount: number | null;
  utr: string | null;
  date: string | null;
  dashed: boolean;
  is_gap: boolean;
  simulated: boolean;
}

export interface FundFlowGraph {
  case_id: string;
  simulated: boolean;
  nodes: GraphNode[];
  edges: GraphEdge[];
}
