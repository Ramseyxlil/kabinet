// Parses dates printed on medicine packs. Packs use many formats:
//   "EXP 12/2026", "Exp: 2026-12", "EXP. DEC 2026", "12-2026", "31/12/2026", "2026/12/31", "DEC.26", "12/26"
// Month-only expiry dates mean the END of that month (pharmacy convention).

const MONTHS: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DEC: 12,
};

export type ParsedDate = { date: Date; precision: "day" | "month" };

function year(y: string): number {
  const n = Number(y);
  return y.length === 2 ? 2000 + n : n;
}

function endOfMonth(y: number, m: number): Date {
  return new Date(Date.UTC(y, m, 0, 23, 59, 59));
}

function valid(y: number, m: number, d?: number): boolean {
  if (y < 1990 || y > 2100 || m < 1 || m > 12) return false;
  if (d === undefined) return true;
  return d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Returns null when the text has no recognisable date. Never guesses ambiguous day/month order beyond DD/MM (Nigerian convention). */
export function parsePackDate(input: string | null | undefined): ParsedDate | null {
  if (!input) return null;
  const s = input
    .toUpperCase()
    .replace(/\b(EXP(IRY)?|MFG|MFD|MANUFACTURED|MANUF|DATE|USE BY|BEST BEFORE|BB|ON|D)\b\.?:?/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  let m: RegExpMatchArray | null;

  // YYYY-MM-DD or YYYY/MM/DD
  if ((m = s.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/))) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (valid(y, mo, d)) return { date: new Date(Date.UTC(y, mo - 1, d, 23, 59, 59)), precision: "day" };
  }
  // DD/MM/YYYY or DD-MM-YY
  if ((m = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/))) {
    const [d, mo, y] = [Number(m[1]), Number(m[2]), year(m[3]!)];
    if (valid(y, mo, d)) return { date: new Date(Date.UTC(y, mo - 1, d, 23, 59, 59)), precision: "day" };
  }
  // YYYY-MM
  if ((m = s.match(/\b(\d{4})[-/.](\d{1,2})\b/))) {
    const [y, mo] = [Number(m[1]), Number(m[2])];
    if (valid(y, mo)) return { date: endOfMonth(y, mo), precision: "month" };
  }
  // MM/YYYY or MM/YY
  if ((m = s.match(/\b(\d{1,2})[-/.\s](\d{4}|\d{2})\b/))) {
    const [mo, y] = [Number(m[1]), year(m[2]!)];
    if (valid(y, mo)) return { date: endOfMonth(y, mo), precision: "month" };
  }
  // DD MON YYYY
  if ((m = s.match(/\b(\d{1,2})[\s.-]*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEPT?|OCT|NOV|DEC)[A-Z]*[\s.,-]*(\d{4}|\d{2})\b/))) {
    const [d, mo, y] = [Number(m[1]), MONTHS[m[2]!]!, year(m[3]!)];
    if (valid(y, mo, d)) return { date: new Date(Date.UTC(y, mo - 1, d, 23, 59, 59)), precision: "day" };
  }
  // MON YYYY or MON.YY
  if ((m = s.match(/\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEPT?|OCT|NOV|DEC)[A-Z]*[\s.,-]*(\d{4}|\d{2})\b/))) {
    const [mo, y] = [MONTHS[m[1]!]!, year(m[2]!)];
    if (valid(y, mo)) return { date: endOfMonth(y, mo), precision: "month" };
  }
  return null;
}

/** True when the pack is past its expiry at `now`. */
export function isExpired(expiry: Date | null | undefined, now = new Date()): boolean {
  return !!expiry && expiry.getTime() < now.getTime();
}

/** Today's date key in West Africa Time (UTC+1), e.g. "2026-11-21". */
export function watDayKey(now = new Date()): string {
  return new Date(now.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);
}
