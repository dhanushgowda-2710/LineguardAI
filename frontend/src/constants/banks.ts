export const MAJOR_INDIAN_BANKS = [
  "State Bank of India (SBI)",
  "HDFC Bank",
  "ICICI Bank",
  "Axis Bank",
  "Punjab National Bank (PNB)",
  "Bank of Baroda",
  "Canara Bank",
  "Union Bank of India",
  "Kotak Mahindra Bank",
  "Yes Bank",
] as const;

export type MajorIndianBank = (typeof MAJOR_INDIAN_BANKS)[number];
