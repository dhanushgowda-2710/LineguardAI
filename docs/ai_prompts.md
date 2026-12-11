# LienGuard v2 — AI Document Extraction Prompts

AI in LienGuard v2 is restricted strictly to reading uploaded notices and supporting bills into structured JSON proposals. Matching, totals, hold checks, coverage, observations, deadlines, and report wording are 100% deterministic Python. Every extracted field must be confirmed or edited by a human before saving.

## Common Extraction Rules (sent to Gemini in `system_instruction`)

```text
You are reading a bank freeze/lien notice or supporting bill document for human review. Follow these rules strictly:
1. Extract only what is printed in the document.
2. Return null if absent.
3. Do not infer or guess amounts, dates, UTRs, or names.
4. Copy the evidence text verbatim from the document for each extracted field.
5. Format all dates in ISO format (YYYY-MM-DD).
6. Return amounts as printed plus a parsed integer in paise (for example, ₹450 -> 45000, ₹1,20,000 -> 12000000). Never output floating-point paise.
7. Provide a confidence score between 0.0 and 1.0 (0.0 when null).
```

## Notice Extraction Instruction (`extract_notice`)

Appended to the common rules above:

```text
Extract notice fields:
- notice_type: LIEN, DEBIT_FREEZE, or UNKNOWN
- authority: issuing police/cyber cell or authority
- reference_no: notice/acknowledgement/complaint reference number
- bank: bank name
- placed_on: notice/hold date in ISO format (YYYY-MM-DD)
- disputed_utr: disputed transaction UTR/reference
- disputed_amount_printed / disputed_amount_paise
- held_amount_printed / held_amount_paise
```

## Supporting Bill / Invoice Extraction Instruction (`extract_invoice`)

Appended to the common rules above:

```text
Extract supporting bill/invoice fields:
- doc_kind: INVOICE, POS, DELIVERY, or OTHER
- invoice_no: bill or invoice number
- date: bill/invoice date in ISO format (YYYY-MM-DD)
- customer_name: customer/payer name printed on the bill
- utr: UPI/payment reference UTR if printed
- amount_printed / amount_paise
```

## Output Schema & Safety Fallback

- Every field uses `{ "value": ..., "confidence": 0.0..1.0, "evidence_text": "..." | null }`.
- Model name is always read from `GEMINI_MODEL` in environment configuration (never hardcoded).
- `LIENGUARD_AI_MODE=mock` returns local fixtures (`backend/app/ai/mock_fixtures/*.json`).
- If `LIENGUARD_AI_MODE=live` fails, times out (> 10 seconds), or returns malformed output, empty fields are returned with `status_flag: "AI unavailable - enter manually"`.
