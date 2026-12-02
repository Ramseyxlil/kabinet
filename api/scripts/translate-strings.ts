// Makes Yoruba, Hausa and Igbo drafts of every app string with Azure Translator.
//
//   cd app && dart run tool/export_strings.dart > strings.json
//   TRANSLATOR_KEY=... TRANSLATOR_REGION=southafricanorth tsx api/scripts/translate-strings.ts app/strings.json
//
// Writes app/assets/l10n/{yo,ha,ig}.json (bundled with the app as unreviewed drafts) and
// api/src/l10n/drafts.json (seeded into the review queue in Mission control). Placeholders such
// as {name}, and the words Kabinet and NAFDAC, are kept out of translation.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const LANGS = ["yo", "ha", "ig"] as const;

/**
 * Safety text: red and emergency cards, recall instructions and "talk to a pharmacist". These
 * show in a language only after a reviewer approves them; until then the app shows English.
 */
export const SAFETY_KEYS = new Set([
  "disclaimer",
  "callPharmacist",
  "stopUsing",
  "stopUsingBody",
  "escalateTitle",
  "escalateBody",
  "dangerTitle",
  "redFlagTitle",
  "callNafdac",
  "expiringBody",
  "askPharmacist",
  "clashTitle",
  "sweepRecalled",
  "callContact",
  "whatToDoNow",
  "redStep1",
  "redStep2",
  "redStep3",
]);

const KEEP = /(\{[a-zA-Z0-9_]+\}|Kabinet|NAFDAC|Greenbook|WhatsApp|Google|abdulrafiu@izusoft\.tech)/g;
const protect = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(KEEP, (m) => `<span class="notranslate">${m}</span>`);
const unprotect = (s: string) =>
  s
    .replace(/<span class="notranslate">\s*(.*?)\s*<\/span>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

async function translate(texts: string[], key: string, region: string): Promise<Record<string, string>[]> {
  const out: Record<string, string>[] = [];
  for (let i = 0; i < texts.length; i += 100) {
    const batch = texts.slice(i, i + 100);
    const url = `https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&from=en&textType=html&${LANGS.map((l) => `to=${l}`).join("&")}`;
    const r = await fetch(url, {
      method: "POST",
      headers: { "Ocp-Apim-Subscription-Key": key, "Ocp-Apim-Subscription-Region": region, "Content-Type": "application/json" },
      body: JSON.stringify(batch.map((t) => ({ Text: protect(t) }))),
    });
    if (!r.ok) throw new Error(`translator ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const j = (await r.json()) as { translations: { to: string; text: string }[] }[];
    for (const row of j) out.push(Object.fromEntries(row.translations.map((t) => [t.to, unprotect(t.text)])));
  }
  return out;
}

async function main() {
  const [input] = process.argv.slice(2);
  const key = process.env.TRANSLATOR_KEY;
  const region = process.env.TRANSLATOR_REGION ?? "southafricanorth";
  if (!input || !key) throw new Error("usage: TRANSLATOR_KEY=... tsx translate-strings.ts strings.json");
  const strings = JSON.parse(readFileSync(input, "utf8")) as Record<string, { en: string; pcm: string }>;
  const keys = Object.keys(strings);
  const results = await translate(keys.map((k) => strings[k]!.en), key, region);

  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  mkdirSync(join(root, "app", "assets", "l10n"), { recursive: true });
  mkdirSync(join(root, "api", "src", "l10n"), { recursive: true });
  const drafts: { lang: string; key: string; source: string; draft: string; safety: boolean }[] = [];
  for (const lang of LANGS) {
    const table: Record<string, { text: string; reviewed: boolean; safety: boolean }> = {};
    keys.forEach((k, i) => {
      const safety = SAFETY_KEYS.has(k);
      table[k] = { text: results[i]![lang] ?? strings[k]!.en, reviewed: false, safety };
      drafts.push({ lang, key: k, source: strings[k]!.en, draft: table[k]!.text, safety });
    });
    writeFileSync(join(root, "app", "assets", "l10n", `${lang}.json`), JSON.stringify(table, null, 1) + "\n");
  }
  writeFileSync(join(root, "api", "src", "l10n", "drafts.json"), JSON.stringify(drafts) + "\n");
  console.log(`${keys.length} strings x ${LANGS.length} languages, ${keys.reduce((a, k) => a + strings[k]!.en.length, 0) * LANGS.length} characters sent`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) void main();
