import { parsePackDate } from "../lib/dates.js";
import type { Db } from "../lib/db.js";
import { lookupProduct } from "../lib/greenbook.js";
import { pj } from "../lib/json.js";
import { normalizeNrn } from "../lib/nrn.js";
import { decideVerdict, DISCLAIMER, HEADLINES, type Reason, type Verdict } from "../lib/verdict.js";
import { doseQuotes } from "../rules/leafletText.js";
import { evaluateRules, type Lang, type RuleAlert, type RulePack, type RulePerson } from "../rules/engine.js";
import { splitIngredients } from "../rules/ingredients.js";
import { explainProduct, type ExplainOut } from "./explain.js";

export type ConfirmedFields = {
  name: string | null;
  activeIngredients: string[];
  strength: string | null;
  form: string | null;
  nrn: string | null;
  batch: string | null;
  manufactureDate: string | null;
  expiryDate: string | null;
};

export type CheckResult = {
  verdict: Verdict;
  headline: Record<Lang, string>;
  reasons: Reason[];
  disclaimer: Record<Lang, string>;
  product: null | { id: number; name: string; nrn: string; genericName: string | null; strength: string | null; form: string | null; applicant: string | null; manufacturer: string | null; matchedBy: "nrn" | "name" };
  pack: { name: string; ingredients: string[]; nrn: string | null; batch: string | null; expiryDate: string | null; manufactureDate: string | null };
  explanation: ExplainOut | null;
  schedule: { times: string[]; sourceText: string } | null;
  courseType: "antimalarial" | "antibiotic" | null;
  alertIds: string[];
  timings: Record<string, number>;
};

const ANTIMALARIALS = ["artemether", "lumefantrine", "artesunate", "amodiaquine", "dihydroartemisinin", "piperaquine", "sulfadoxine", "pyrimethamine", "quinine", "chloroquine", "mefloquine", "proguanil", "atovaquone", "primaquine"];
const ANTIBIOTICS = ["amoxicillin", "ampicillin", "cloxacillin", "flucloxacillin", "clavulanic acid", "azithromycin", "erythromycin", "clarithromycin", "ciprofloxacin", "levofloxacin", "ofloxacin", "metronidazole", "tinidazole", "doxycycline", "tetracycline", "cefuroxime", "cefixime", "ceftriaxone", "cefalexin", "cephalexin", "cefpodoxime", "sulfamethoxazole", "trimethoprim", "nitrofurantoin", "gentamicin", "penicillin", "phenoxymethylpenicillin", "lincomycin", "clindamycin"];

export function courseTypeOf(ingredients: string[], atc: string | null): CheckResult["courseType"] {
  if (atc?.startsWith("P01B") || ingredients.some((i) => ANTIMALARIALS.includes(i))) return "antimalarial";
  if (atc?.startsWith("J01") || ingredients.some((i) => ANTIBIOTICS.includes(i))) return "antibiotic";
  return null;
}

/** Suggested reminder times from a verbatim dose line. Returns null unless the frequency is stated plainly. */
export function scheduleFromQuotes(quotes: string[]): CheckResult["schedule"] {
  const table: Array<[RegExp, string[]]> = [
    [/\b(four times (a|per|each) day|four times daily|6[- ]?hourly|every 6 hours|qds|qid)\b/i, ["07:00", "12:00", "17:00", "22:00"]],
    [/\b(three times (a|per|each) day|three times daily|8[- ]?hourly|every 8 hours|tds|tid)\b/i, ["07:00", "15:00", "22:00"]],
    [/\b(twice (a|per|each) day|twice daily|two times (a|per) day|12[- ]?hourly|every 12 hours|bd|bid)\b/i, ["08:00", "20:00"]],
    [/\b(once (a|per|each) day|once daily|every 24 hours|od)\b/i, ["08:00"]],
  ];
  for (const q of quotes) for (const [re, times] of table) if (re.test(q)) return { times, sourceText: q };
  return null;
}

export async function approvedAlertsFor(d: Db, nrn: string | null): Promise<RuleAlert[]> {
  if (!nrn) return [];
  // Alert NRN lists are small JSON arrays; LIKE narrows, the rules engine does the exact match.
  const rows = await d.alert.findMany({ where: { status: "approved", nrns: { contains: nrn } }, select: { id: true, title: true, nrns: true, batches: true } });
  return rows.map((a) => ({ id: a.id, title: a.title, nrns: pj<string[]>(a.nrns, []), batches: pj<string[]>(a.batches, []) }));
}

export async function activeCabinet(d: Db, householdId: string | null, personId: string | null, excludePackId?: string): Promise<RulePack[]> {
  if (!householdId || !personId) return [];
  const packs = await d.pack.findMany({ where: { householdId, personId, status: "active", deletedAt: null, ...(excludePackId ? { id: { not: excludePackId } } : {}) } });
  return packs.map((p) => ({ id: p.id, name: p.name, ingredients: pj<string[]>(p.ingredients, []), nrn: p.nrn, batch: p.batch, expiryDate: p.expiryDate }));
}

/** Steps 1 to 7 of the confirm pipeline. Verdicts come from code only. */
export async function runCheck(
  d: Db,
  fields: ConfirmedFields,
  ctx: { householdId: string | null; person: RulePerson | null; lang: Lang; withExplanation?: boolean; withAudio?: boolean; excludePackId?: string; guestCabinet?: RulePack[] },
): Promise<CheckResult> {
  const timings: Record<string, number> = {};
  const t = (k: string, start: number) => (timings[k] = Date.now() - start);

  let s = Date.now();
  const nrn = normalizeNrn(fields.nrn);
  const { product, matchedBy } = await lookupProduct(d, { nrn, name: fields.name, strength: fields.strength });
  t("greenbook", s);

  s = Date.now();
  const alerts = await approvedAlertsFor(d, nrn);
  t("alerts", s);

  s = Date.now();
  const expiry = parsePackDate(fields.expiryDate)?.date ?? null;
  const mfg = parsePackDate(fields.manufactureDate)?.date ?? null;
  t("expiry", s);

  s = Date.now();
  const ingredients = splitIngredients(fields.activeIngredients.length ? fields.activeIngredients : product ? pj<string[]>(product.ingredients, []) : []);
  // Leaflet text is only trusted for a product matched by its NAFDAC number.
  const leaflet = product && matchedBy === "nrn" ? await d.leafletText.findUnique({ where: { productId: product.id } }) : null;
  const leafletText = leaflet?.status === "ok" ? leaflet.text : null;
  // A guest's cabinet lives on the phone and is sent with the check; an account's comes from the server.
  const cabinet = ctx.householdId ? await activeCabinet(d, ctx.householdId, ctx.person?.id ?? null, ctx.excludePackId) : (ctx.guestCabinet ?? []);
  const hits = evaluateRules({
    person: ctx.person,
    pack: { name: fields.name ?? product?.name ?? "This medicine", ingredients, nrn, batch: fields.batch, expiryDate: expiry },
    cabinet,
    alerts,
    leafletText,
  });
  t("rules", s);

  const { verdict, reasons } = decideVerdict({
    nrnRead: !!nrn,
    product: product && matchedBy === "nrn" ? { nrn: product.nrn, name: product.name, status: product.status, expiryDate: product.expiryDate } : null,
    packExpiry: expiry,
    hits,
    personName: ctx.person?.displayName ?? null,
  });

  let explanation: ExplainOut | null = null;
  if (ctx.withExplanation !== false) {
    s = Date.now();
    explanation = await explainProduct(d, product && matchedBy === "nrn" ? product.id : null, ctx.lang, { withAudio: ctx.withAudio });
    t("explain", s);
  }
  const quotes = explanation?.quotes ?? doseQuotes(leafletText);

  return {
    verdict,
    headline: HEADLINES[verdict],
    reasons,
    disclaimer: DISCLAIMER,
    product: product
      ? { id: product.id, name: product.name, nrn: product.nrn, genericName: product.genericName, strength: product.strength, form: product.form, applicant: product.applicant, manufacturer: product.manufacturer, matchedBy: matchedBy! }
      : null,
    pack: { name: fields.name ?? product?.name ?? "Unknown medicine", ingredients, nrn, batch: fields.batch, expiryDate: expiry?.toISOString() ?? null, manufactureDate: mfg?.toISOString() ?? null },
    explanation,
    schedule: scheduleFromQuotes(quotes),
    courseType: courseTypeOf(ingredients, product?.atc ?? null),
    alertIds: hits.filter((h) => h.ruleId === "R3_NAFDAC_ALERT").map((h) => h.data.alertId!),
    timings,
  };
}
