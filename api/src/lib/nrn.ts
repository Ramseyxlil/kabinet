// NAFDAC registration numbers (NRN) look like "A4-1234", "04-5678", "B4-4561", "A11-100263".
// Packs print them in many ways: "NAFDAC REG. NO: A4-1234", "Nafdac No. A4 1234", "A4/1234", "A4–1234".

const PREFIX = String.raw`(?:[A-Z]{1,2}\d{1,2}|\d{2})`;
const NRN_RE = new RegExp(String.raw`\b(${PREFIX})\s*[-\u2013\u2014/.\s]\s*(\d{3,7})\b`, "i");

/** Canonical form: upper case prefix, single hyphen, digits. Returns null if no NRN shape is found. */
export function normalizeNrn(input: string | null | undefined): string | null {
  if (!input) return null;
  let s = input.toUpperCase().replace(/NAFDAC|REG(ISTRATION)?\.?|NO\.?|NUMBER|NRN|[:#]/g, " ");
  // Common OCR slips: letter O read in a digit block.
  s = s.replace(/(\d)O(\d)/g, "$10$2");
  const m = s.match(NRN_RE);
  if (!m) return null;
  return `${m[1]}-${m[2]}`;
}

/** True when two NRNs refer to the same registration. */
export function sameNrn(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = normalizeNrn(a);
  const y = normalizeNrn(b);
  return !!x && x === y;
}

/** Batch numbers: compare case-insensitively, ignoring spaces and separators. */
export function normalizeBatch(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = input
    .toUpperCase()
    .replace(/\b(BATCH|LOT)\s*(NO|NUMBER)?\.?|\bB\.\s*NO\.?/g, "")
    .replace(/[:#\s\-/.]/g, "");
  // "??" or "--" from a smudged label is not a batch.
  return /[A-Z0-9]/.test(s) ? s : null;
}

/** Normalised product name for fuzzy matching. */
export function normalizeName(input: string | null | undefined): string {
  return (input ?? "")
    .toLowerCase()
    .replace(/[#*®™]/g, "")
    .replace(/\b(tablets?|caplets?|capsules?|syrup|suspension|injection|cream|ointment|oral|solution|drops?|mg|ml|bp|usp)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Dice coefficient on character bigrams. 1 means identical. */
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeName(a).replace(/ /g, "");
  const y = normalizeName(b).replace(/ /g, "");
  if (!x || !y) return 0;
  if (x === y) return 1;
  const grams = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  const gx = grams(x);
  const gy = grams(y);
  let overlap = 0;
  for (const [g, n] of gx) overlap += Math.min(n, gy.get(g) ?? 0);
  return (2 * overlap) / (x.length - 1 + (y.length - 1));
}

/** Extracts the numeric strengths ("500 mg", "125mg/5ml") as normalised tokens for comparison. */
export function strengthTokens(input: string | null | undefined): string[] {
  if (!input) return [];
  const out: string[] = [];
  const re = /(\d+(?:\.\d+)?)\s*(mg|g|mcg|µg|iu|ml|%)/gi;
  for (const m of input.matchAll(re)) out.push(`${Number(m[1])}${m[2]!.toLowerCase().replace("µg", "mcg")}`);
  return out;
}
