import { doseQuotes } from "../rules/leafletText.js";
import type { Lang } from "../rules/engine.js";
import type { ModelClient, Usage } from "./model.js";

// Explanations are built ONLY from the stored leaflet or SmPC text for the product.
// The model rewords. It is told not to write numbers, and any sentence with a number or a
// number word is removed afterwards. Dose numbers reach the user only as verbatim quotes.

export const EXPLAIN_PROMPT_VERSION = "2";

export const NO_LEAFLET: Record<Lang, string> = {
  en: "We don't have the leaflet for this one. Follow the dose printed on the pack, and ask your pharmacist.",
  pcm: "We no get the leaflet for this one. Follow the dose wey dey write for the pack, and ask your pharmacist.",
};

const LANG_NAME: Record<Lang, string> = { en: "plain, simple English", pcm: "Nigerian Pidgin (Naija), the way people talk in Lagos markets" };

export function explainSystem(lang: Lang): string {
  return `You rewrite a medicine leaflet into ${LANG_NAME[lang]} for a Nigerian family.
Rules you must follow:
- Use ONLY facts written in the leaflet text you are given. Add nothing from your own knowledge.
- Do NOT write any numbers, doses, amounts, strengths, times of day, how often, or how many days. Not as digits and not as words. The app shows the exact dose lines separately.
- Do not diagnose. Do not say the medicine is safe or unsafe for anyone.
- Cover, if the leaflet has it: what the medicine is for; how to take it (with food or water, swallow or chew), without numbers; common side effects; signs to stop and see a doctor; how to store it.
- Short sentences. At most 160 words. No headings, no lists, no markdown.`;
}

const NUMBER_WORDS = /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|hundred|thousand|once|twice|thrice|half|double|quarter|first|second|third|daily|hourly|weekly|monthly|morning|night|evening|afternoon|mg|ml|milligrams?|millilitres?|teaspoons?|tablespoons?|spoonfuls?|tablets?|capsules?|drops?)\b|\d|[½¼¾]/i;
const PIDGIN_NUMBER_WORDS = /\b(wan|tu|tri|fo|faiv|sikis)\b/i;

/** Removes any sentence that carries a number, a number word, a frequency or a dose unit. */
export function stripNumbers(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .filter((s) => s.trim() && !NUMBER_WORDS.test(s) && !PIDGIN_NUMBER_WORDS.test(s))
    .join(" ")
    .trim();
}

/** Keeps the parts of the leaflet that matter for an explanation, within a token budget. */
export function leafletExcerpt(text: string, max = 12_000): string {
  if (text.length <= max) return text;
  const pick = (re: RegExp, len: number) => {
    const i = text.search(re);
    return i >= 0 ? text.slice(i, i + len) : "";
  };
  return [
    text.slice(0, 2500),
    pick(/therapeutic indications|what .* is used for|indications/i, 2000),
    pick(/posology|how to take|dosage/i, 2500),
    pick(/undesirable effects|side effects/i, 2500),
    pick(/storage|how to store/i, 800),
  ]
    .join("\n...\n")
    .slice(0, max);
}

export type Explanation = { text: string; quotes: string[]; usedModel: boolean; usage?: Usage };

export async function buildExplanation(model: ModelClient, leafletText: string | null | undefined, lang: Lang): Promise<Explanation> {
  if (!leafletText || leafletText.trim().length < 200) return { text: NO_LEAFLET[lang], quotes: [], usedModel: false };
  const quotes = doseQuotes(leafletText);
  const r = await model.text({
    system: explainSystem(lang),
    parts: [{ type: "text", text: `Leaflet text:\n"""\n${leafletExcerpt(leafletText)}\n"""` }],
    maxTokens: 500,
  });
  let text = stripNumbers(r.text);
  if (text.length < 40) text = NO_LEAFLET[lang];
  return { text, quotes, usedModel: true, usage: r.usage };
}
