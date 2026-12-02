import rules from "../rules/emergency.json" with { type: "json" };

// Emergency words anywhere (Ask Kabinet, the diary, support) bring up the fixed card "Go to a clinic
// or pharmacist now" with a call button. The words are in rules/emergency.json, in five languages;
// every language is always checked, because people mix languages in one message. The card text is
// fixed; nothing about an emergency is ever generated.

type Group = { en: string[]; pcm: string[]; yo: { phrases: string[] }; ha: { phrases: string[] }; ig: { phrases: string[] } };

/** Lower case, no accents or tone marks, no punctuation, single spaces, padded. */
export function normalizeForMatch(s: string): string {
  return ` ${s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()} `;
}

const PHRASES: { group: string; phrase: string }[] = Object.entries(rules.groups as Record<string, Group>).flatMap(([group, g]) =>
  [...g.en, ...g.pcm, ...g.yo.phrases, ...g.ha.phrases, ...g.ig.phrases].map((p) => ({ group, phrase: normalizeForMatch(p) })).filter((p) => p.phrase.trim().length >= 3),
);

/** The emergency groups a message touches (empty when none). */
export function emergencyGroups(text: string): string[] {
  const t = normalizeForMatch(text);
  return [...new Set(PHRASES.filter((p) => t.includes(p.phrase)).map((p) => p.group))];
}

export const isEmergency = (text: string) => emergencyGroups(text).length > 0;

/** The fixed card text (reviewed English and Pidgin; other languages show English beside). */
export const EMERGENCY_CARD = rules.card as { en: string; pcm: string };
