// Azure AI Translator, used only to find leaflet passages for questions in Yoruba, Hausa and Igbo:
// leaflets are in English, so the question is searched in English too. The answer itself is still
// written in the person's language and quotes the leaflet word for word. No question text is stored.
import { getSecret } from "./azure.js";

export type Translate = (text: string, from: "yo" | "ha" | "ig") => Promise<string | null>;
let override: Translate | undefined;
export function setTranslator(t: Translate | undefined): void {
  override = t;
}

export const toEnglish: Translate = async (text, from) => {
  if (override) return override(text, from);
  const key = await getSecret("translator-key").catch(() => "");
  if (!key) return null;
  const r = await fetch(`https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&from=${from}&to=en`, {
    method: "POST",
    headers: { "Ocp-Apim-Subscription-Key": key, "Ocp-Apim-Subscription-Region": process.env.TRANSLATOR_REGION ?? "southafricanorth", "Content-Type": "application/json" },
    body: JSON.stringify([{ Text: text.slice(0, 1000) }]),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!r?.ok) return null;
  const j = (await r.json()) as Array<{ translations: Array<{ text: string }> }>;
  return j[0]?.translations[0]?.text ?? null;
};
