// Voice-first commands: matched to a fixed list of intents in code. No free chat, no model.
export const INTENTS = ["snap", "what_now", "mark_taken", "read_cabinet"] as const;
export type Intent = (typeof INTENTS)[number];

const PHRASES: Record<Intent, string[]> = {
  snap: ["snap", "check medicine", "check a medicine", "check this medicine", "scan", "take photo", "check am", "snap am"],
  what_now: ["what do i take", "what should i take", "what to take", "which medicine now", "wetin i go take", "wetin i suppose take", "what now", "my medicine now"],
  mark_taken: ["mark taken", "i took it", "i have taken", "i don take", "i don take am", "taken", "done", "i took my medicine"],
  read_cabinet: ["read my cabinet", "my cabinet", "read cabinet", "what is in my cabinet", "wetin dey my cabinet", "list my medicines", "my medicines"],
};

/** The intent for a recognised phrase, or null. Longest matching phrase wins. */
export function matchIntent(text: string): Intent | null {
  const t = ` ${text.toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim()} `;
  let best: { intent: Intent; len: number } | null = null;
  for (const intent of INTENTS) {
    for (const p of PHRASES[intent]) {
      if (t.includes(` ${p} `) && (!best || p.length > best.len)) best = { intent, len: p.length };
    }
  }
  return best?.intent ?? null;
}
