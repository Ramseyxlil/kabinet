// Leaflet-stated interactions (safety principle 7, behind the leaflet_interactions flag).
//
// Only what the medicine's own stored leaflet says: a sentence telling people not to take it with a
// named ingredient or class, where that ingredient (or a member of that class) is in the person's
// active cabinet. The result is always amber, with the leaflet's exact sentence and "Ask your
// pharmacist before taking both". No interaction data from any other source: the class words below
// only say which ingredients a leaflet's class word names (WHO ATC groups), never whether two
// medicines interact.
import { normalizeIngredient } from "./ingredients.js";

/** Class words used in leaflets, and the ingredients they name (WHO ATC groups). */
export const LEAFLET_CLASS_WORDS: Record<string, string[]> = {
  "nsaid": ["ibuprofen", "diclofenac", "naproxen", "aspirin", "acetylsalicylic acid", "piroxicam", "meloxicam", "celecoxib", "ketoprofen", "indometacin", "indomethacin", "mefenamic acid"],
  "non-steroidal anti-inflammatory": ["ibuprofen", "diclofenac", "naproxen", "aspirin", "acetylsalicylic acid", "piroxicam", "meloxicam", "celecoxib", "ketoprofen", "indometacin", "indomethacin", "mefenamic acid"],
  "anticoagulant": ["warfarin", "acenocoumarol", "rivaroxaban", "apixaban", "dabigatran", "heparin", "enoxaparin"],
  "blood thinner": ["warfarin", "acenocoumarol", "rivaroxaban", "apixaban", "dabigatran", "heparin", "enoxaparin"],
  "monoamine oxidase inhibitor": ["phenelzine", "tranylcypromine", "isocarboxazid", "selegiline", "moclobemide"],
  "maoi": ["phenelzine", "tranylcypromine", "isocarboxazid", "selegiline", "moclobemide"],
  "antacid": ["aluminium hydroxide", "magnesium hydroxide", "calcium carbonate", "magnesium trisilicate", "sodium bicarbonate"],
  "ace inhibitor": ["lisinopril", "enalapril", "ramipril", "captopril", "perindopril"],
  "diuretic": ["furosemide", "hydrochlorothiazide", "bendroflumethiazide", "indapamide", "spironolactone"],
  "corticosteroid": ["prednisolone", "prednisone", "dexamethasone", "hydrocortisone", "methylprednisolone"],
};

/** "Do not take with", "should not be used together with", "avoid", "not recommended with" and the like. */
const PROHIBIT = /\b(do not (take|use|give|combine)|don't (take|use|give)|should not be (taken|used|given|combined)|must not be (taken|used|given)|must not (take|use)|avoid|not recommended|contraindicated|should not take)\b/i;

export type LeafletInteraction = { otherPackId: string | null; otherPack: string; ingredient: string; quote: string };

const sentences = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 15 && s.length <= 400);

const mentions = (sentence: string, word: string) => new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}s?\\b`, "i").test(sentence);

/**
 * Sentences in [leafletText] that warn against combining with an ingredient of one of [others].
 * [ownIngredients] are skipped (a leaflet naming its own ingredient is not an interaction).
 */
export function leafletInteractions(
  leafletText: string | null | undefined,
  ownIngredients: string[],
  others: { id?: string | null; name: string; ingredients: string[] }[],
): LeafletInteraction[] {
  if (!leafletText || !others.length) return [];
  const own = new Set(ownIngredients.map((i) => normalizeIngredient(i)).filter(Boolean) as string[]);
  const found: LeafletInteraction[] = [];
  for (const s of sentences(leafletText)) {
    if (!PROHIBIT.test(s)) continue;
    for (const o of others) {
      for (const raw of o.ingredients) {
        const ing = normalizeIngredient(raw);
        if (!ing || own.has(ing)) continue;
        const byName = mentions(s, ing);
        const byClass = Object.entries(LEAFLET_CLASS_WORDS).some(([word, members]) => members.includes(ing) && mentions(s, word));
        if ((byName || byClass) && !found.some((f) => f.otherPackId === (o.id ?? null) && f.ingredient === ing)) {
          found.push({ otherPackId: o.id ?? null, otherPack: o.name, ingredient: ing, quote: s });
        }
      }
    }
  }
  return found;
}

export function interactionText(person: string, f: LeafletInteraction): Record<"en" | "pcm", string> {
  return {
    en: `The leaflet says: "${f.quote}" ${person} also has ${f.otherPack} (${f.ingredient}). Ask your pharmacist before taking both.`,
    pcm: `The leaflet talk say: "${f.quote}" ${person} still get ${f.otherPack} (${f.ingredient}). Ask your pharmacist before you take the two.`,
  };
}
