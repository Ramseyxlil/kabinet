// Reads clear statements from leaflet or SmPC text. Each function returns null unless the text
// says it plainly. We never infer an age limit or a pregnancy ban that is not written down.

export type AgeLimit = { minAgeYears: number; quote: string };
export type PregnancyStatement = { kind: "contraindicated" | "warning"; topic: "pregnancy" | "breastfeeding"; quote: string };

export function sentences(text: string): string[] {
  return text
    .replace(/\r/g, " ")
    .replace(/\s+/g, " ")
    .split(/(?<=[.;!?])\s+(?=[A-Z(•\-])|\s*•\s*|\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 8 && s.length < 600);
}

function clip(s: string, n = 240): string {
  return s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`;
}

function toYears(n: number, unit: string): number {
  return /month/i.test(unit) ? n / 12 : n;
}

const RESTRICT = String.raw`(?:not\s+(?:be\s+)?(?:recommended|suitable|indicated|intended|approved)|contraindicated|should\s+not\s+be\s+(?:used|given|administered|taken)|must\s+not\s+be\s+(?:used|given|administered|taken)|do\s+not\s+(?:use|give|administer)|not\s+(?:to\s+be\s+)?(?:used|given)|not\s+for\s+(?:use\s+in\s+)?)`;
const PEOPLE = String.raw`(?:children|child|infants?|babies|paediatric\s+patients|pediatric\s+patients|adolescents|patients)`;
const UNDER = String.raw`(?:under|below|less\s+than|younger\s+than|aged\s+(?:under|below|less\s+than)|<)`;

const AGE_FORWARD = new RegExp(`${RESTRICT}[^.]{0,60}?${PEOPLE}[^.]{0,25}?${UNDER}\\s*(?:the\\s+age\\s+of\\s+)?(\\d{1,2})\\s*(years?|yrs?|months?)`, "i");
const AGE_REVERSE = new RegExp(`${PEOPLE}\\s*(?:aged\\s+)?${UNDER}\\s*(?:the\\s+age\\s+of\\s+)?(\\d{1,2})\\s*(years?|yrs?|months?)[^.]{0,50}?${RESTRICT}`, "i");
const AGE_NOT_FOR_CHILDREN = new RegExp(`(?:not\\s+for\\s+(?:use\\s+in\\s+)?children|contraindicated\\s+in\\s+children|should\\s+not\\s+be\\s+(?:used|given)\\s+(?:to|in)\\s+children)(?![^.]{0,20}${UNDER})`, "i");

/** Clear minimum-age statement, or null. "Not for children" without an age is read as under 12. */
export function findAgeLimit(text: string | null | undefined): AgeLimit | null {
  if (!text) return null;
  let best: AgeLimit | null = null;
  for (const s of sentences(text)) {
    const m = s.match(AGE_FORWARD) ?? s.match(AGE_REVERSE);
    if (m) {
      const years = toYears(Number(m[1]), m[2]!);
      if (!best || years > best.minAgeYears) best = { minAgeYears: years, quote: clip(s) };
      continue;
    }
    if (AGE_NOT_FOR_CHILDREN.test(s) && !best) best = { minAgeYears: 12, quote: clip(s) };
  }
  return best;
}

/** True when the text gives dosing or use guidance for children of some age. */
/**
 * The youngest age the leaflet gives children a use or dose for ("children over 6 years",
 * "children 2 to 5 years", "children aged 12 years and over"), in years, or null. A child younger
 * than this has no stated use in the leaflet.
 */
export function lowestChildAge(text: string | null | undefined): number | null {
  if (!text) return null;
  const pats = [
    /\b(?:children|child|adolescents)\s+(?:aged\s+)?(?:over|above|from|older\s+than)\s+(?:the\s+age\s+of\s+)?(\d{1,2})\s*(years?|yrs?|months?)/gi,
    /\b(?:children|child|adolescents)\s+(?:aged\s+)?(\d{1,2})\s*(?:to|-|–)\s*\d{1,2}\s*(years?|yrs?|months?)/gi,
    /\b(?:children|child|adolescents)\s+aged\s+(\d{1,2})\s*(years?|yrs?|months?)\s+(?:and|or)\s+(?:over|above|older)/gi,
  ];
  let low: number | null = null;
  for (const re of pats) for (const m of text.matchAll(re)) {
    const y = toYears(Number(m[1]), m[2]!);
    if (low === null || y < low) low = y;
  }
  return low;
}

export function mentionsChildUse(text: string | null | undefined): boolean {
  if (!text) return false;
  return /\b(children|child|infants?|paediatric|pediatric)\b[^.]{0,80}\b(\d+(\.\d+)?\s*(mg|ml|tablet|teaspoon|spoon)|dose|years?)/i.test(text);
}

const PREG = /\b(pregnan\w*)\b/i;
const BREAST = /\b(breast[- ]?feed\w*|lactat\w*|nursing mothers?)\b/i;
const NEGATED = /\b(not\s+contraindicated|no\s+contraindication|is\s+safe|can\s+be\s+used|may\s+be\s+used)\b/i;
const BAN = /\b(contraindicated|must\s+not|should\s+not\s+be\s+(used|taken|given)|do\s+not\s+(use|take))\b/i;
const WARN = /\b(not\s+recommended|avoid|caution|only\s+if\s+(clearly\s+)?(needed|necessary)|benefit[^.]{0,40}outweighs?|consult\s+(your\s+)?(doctor|physician|pharmacist))\b/i;

/** Finds the strongest clear statement about pregnancy or breastfeeding. Contraindications beat warnings. */
export function findPregnancyStatements(text: string | null | undefined): PregnancyStatement[] {
  if (!text) return [];
  const out: PregnancyStatement[] = [];
  for (const s of sentences(text)) {
    const topics: PregnancyStatement["topic"][] = [];
    if (PREG.test(s)) topics.push("pregnancy");
    if (BREAST.test(s)) topics.push("breastfeeding");
    if (!topics.length || NEGATED.test(s)) continue;
    const kind = BAN.test(s) ? "contraindicated" : WARN.test(s) ? "warning" : null;
    if (!kind) continue;
    for (const topic of topics) out.push({ kind, topic, quote: clip(s) });
  }
  return out;
}

const DOSE_HINT = /\b(dose|dosage|posology|take|taken|give|tablets?|capsules?|teaspoons?|spoonfuls?|ml|mg)\b/i;
const NUMBER = /\d/;

/**
 * Dose sentences copied verbatim from the stored text. These are the only place a dose number
 * can reach the user. The model never writes them.
 */
export function doseQuotes(text: string | null | undefined, max = 6): string[] {
  if (!text) return [];
  const idx = text.search(/posology|dosage|how\s+to\s+(take|use)|method\s+of\s+administration|directions/i);
  const scope = idx >= 0 ? text.slice(idx, idx + 4000) : text.slice(0, 4000);
  const out: string[] = [];
  for (const s of sentences(scope)) {
    if (DOSE_HINT.test(s) && NUMBER.test(s) && s.length < 300) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}
