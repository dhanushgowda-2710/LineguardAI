/**
 * Format integer paise as Indian digit-grouped INR (e.g. 12000000 -> "₹1,20,000").
 */
export function formatInr(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) {
    return "Not stated";
  }
  const intPaise = Math.trunc(paise);
  const sign = intPaise < 0 ? "-" : "";
  const abs = Math.abs(intPaise);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  const digits = String(rupees);

  let grouped = digits;
  if (digits.length > 3) {
    const last3 = digits.slice(-3);
    let prefix = digits.slice(0, -3);
    const groups: string[] = [];
    while (prefix.length > 0) {
      groups.unshift(prefix.slice(-2));
      prefix = prefix.slice(0, -2);
    }
    grouped = `${groups.join(",")},${last3}`;
  }

  if (rem > 0) {
    return `${sign}₹${grouped}.${String(rem).padStart(2, "0")}`;
  }
  return `${sign}₹${grouped}`;
}

/**
 * Convert integer paise to a plain rupee edit string (e.g. 45000 -> "450").
 */
export function paiseToRupeesText(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) {
    return "";
  }
  const rupees = Math.floor(Math.abs(paise) / 100);
  const rem = Math.abs(paise) % 100;
  const sign = paise < 0 ? "-" : "";
  return rem > 0 ? `${sign}${rupees}.${String(rem).padStart(2, "0")}` : `${sign}${rupees}`;
}

/**
 * Parse a rupee string like "1,20,000" or "450.50" into integer paise without floats.
 */
export function parseRupeesToPaise(raw: string): number | null {
  const cleaned = raw.replace(/[₹,\s]/g, "").trim();
  if (!cleaned) {
    return null;
  }
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) {
    return null;
  }
  const rupees = Number.parseInt(match[1], 10);
  const paiseStr = (match[2] ?? "").padEnd(2, "0");
  const paise = paiseStr ? Number.parseInt(paiseStr, 10) : 0;
  return rupees * 100 + paise;
}
