import rulesData from "./rules.v1.json" with { type: "json" };

const SALT_WORDS = new Set([
  "hydrochloride", "hcl", "sodium", "potassium", "maleate", "sulphate", "sulfate", "trihydrate", "dihydrate",
  "monohydrate", "phosphate", "hydrobromide", "besylate", "besilate", "mesylate", "mesilate", "tartrate", "succinate",
  "acetate", "citrate", "fumarate", "bp", "usp", "eur", "ph", "anhydrous", "base", "magnesium", "calcium", "hyclate",
  "dipropionate", "propionate", "micronized", "micronised", "ip",
]);

const synonyms = rulesData.ingredientSynonyms as Record<string, string | string[]>;
const classes = rulesData.ingredientClasses as Record<string, string[]>;

/** Lower case, drop dose numbers and trailing salt words: "Diclofenac Sodium BP 50mg" -> "diclofenac". */
export function normalizeIngredient(raw: string): string {
  let s = raw
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/\d+(\.\d+)?\s*(mg|g|mcg|µg|iu|ml|%)(\s*\/\s*\d*\s*(ml|g))?/g, " ")
    .replace(/[^a-z\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  let words = s.split(" ").filter(Boolean);
  while (words.length > 1 && SALT_WORDS.has(words[words.length - 1]!)) words = words.slice(0, -1);
  s = words.join(" ");
  return s;
}

/** Splits a combined ingredient string ("Paracetamol; Caffeine", "Artemether/Lumefantrine") and normalises each. */
export function splitIngredients(raw: string | string[] | null | undefined): string[] {
  if (!raw) return [];
  const parts = (Array.isArray(raw) ? raw : [raw]).flatMap((r) => r.split(/;|\+|,|\/|\band\b|\bwith\b/i));
  const out = new Set<string>();
  for (const p of parts) {
    const n = normalizeIngredient(p);
    if (!n || n.length < 3) continue;
    const syn = synonyms[n];
    if (Array.isArray(syn)) syn.forEach((x) => out.add(x));
    else out.add(syn ?? n);
  }
  return [...out];
}

const CLASS_ALIASES: Record<string, string> = {
  penicillin: "penicillins",
  penicillins: "penicillins",
  pcn: "penicillins",
  "penicillin antibiotics": "penicillins",
  sulfa: "sulfonamides",
  sulpha: "sulfonamides",
  "sulfa drugs": "sulfonamides",
  "sulpha drugs": "sulfonamides",
  sulfonamide: "sulfonamides",
  sulfonamides: "sulfonamides",
  sulphonamide: "sulfonamides",
  sulphonamides: "sulfonamides",
};

/** For an allergy string, returns the class name (if any) and the ingredient names it covers. */
export function allergyTargets(allergy: string): { className: string | null; members: string[] } {
  const a = allergy.toLowerCase().trim().replace(/\s+/g, " ");
  const cls = CLASS_ALIASES[a];
  if (cls) return { className: cls, members: classes[cls] ?? [] };
  return { className: null, members: splitIngredients(a) };
}

/** The drug class an ingredient belongs to, if it is one we track. */
export function classOf(ingredient: string): string | null {
  for (const [name, members] of Object.entries(classes)) if (members.includes(ingredient)) return name;
  return null;
}
