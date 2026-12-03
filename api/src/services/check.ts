import { parsePackDate } from "../lib/dates.js";
import type { Db } from "../lib/db.js";
import { lookupProduct } from "../lib/greenbook.js";
import { pj } from "../lib/json.js";
import { normalizeBatch, normalizeNrn } from "../lib/nrn.js";
import { decideVerdict, DISCLAIMER, HEADLINES, type Reason, type Verdict } from "../lib/verdict.js";
import { doseQuotes } from "../rules/leafletText.js";
import { evaluateRules, type Lang, type RuleAlert, type RuleHit, type RulePack, type RulePerson } from "../rules/engine.js";
import { interactionText, leafletInteractions } from "../rules/interactions.js";
import { whoMatch, whoReasonText, type WhoProduct } from "../lib/who.js";
import { flagOn, getControls } from "../lib/appControls.js";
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

export async function approvedAlertsFor(d: Db, nrn: string | null): Promise<Array<RuleAlert & { notice?: boolean }>> {
  if (!nrn) return [];
  // Alert NRN lists are small JSON arrays; LIKE narrows, the rules engine does the exact match.
  // NAFDAC alerts only: red authenticity comes only from an approved NAFDAC alert. WHO alerts are amber (whoReasons).
  const { approvedNafdacAlerts } = await import("../lib/match.js");
  // Alert NRN lists are small JSON arrays: a case-insensitive contains narrows (as SQL LIKE did), the
  // rules engine does the exact match.
  const rows = (await approvedNafdacAlerts(d)).filter((a) => a.nrns.toUpperCase().includes(nrn.toUpperCase()));
  // A NAFDAC notice (not a recall or counterfeit alert) only ever gives amber; see runCheck.
  return rows.map((a) => ({ id: a.id, title: a.title, nrns: pj<string[]>(a.nrns, []), batches: pj<string[]>(a.batches, []), notice: a.alertType === "notice" }));
}

/** Amber reasons for WHO alerts naming this product (and batch, when the alert lists batches). */
export async function whoReasons(d: Db, name: string | null, batch: string | null): Promise<RuleHit[]> {
  if (!name) return [];
  const rows = await d.alert.findMany({ where: { status: "approved", source: "who" }, select: { id: true, title: true, products: true }, take: 300 });
  const out: RuleHit[] = [];
  for (const a of rows) {
    for (const p of pj<WhoProduct[]>(a.products, [])) {
      const m = whoMatch(p, { name, batch });
      if (m) {
        out.push({ ruleId: "WHO_ALERT", severity: "amber", text: whoReasonText(a.title, m), data: { alertId: a.id, matchedOn: m } });
        break;
      }
    }
  }
  return out;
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
  // NAFDAC alerts with no NAFDAC number: a batch-only alert matches on the exact batch (red); an
  // unregistered or falsified product with no number and no batch matches on its name (amber only).
  {
    const { matchPacks, alertForMatching, ingredientOf, hasIngredient, ingredientAlertText, approvedNafdacAlerts } = await import("../lib/match.js");
    const noNrn = (await approvedNafdacAlerts(d)).filter((a) => a.nrns === "[]");
    const packName = fields.name ?? product?.name ?? null;
    for (const a of noNrn) {
      const [m] = matchPacks(alertForMatching(a), [{ id: "this", householdId: "", nrn: null, batch: fields.batch, name: packName, ingredients }]);
      if (!m) continue;
      if (m.matchedOn === "ingredient") {
        const names = alertForMatching(a).names ?? [];
        const ing = names.map(ingredientOf).find((i): i is string => !!i && hasIngredient(ingredients, i))!;
        hits.push({ ruleId: "NAFDAC_INGREDIENT_ALERT", severity: "amber", text: ingredientAlertText(ing, a.title, a.bodyText), data: { alertId: a.id, matchedOn: "ingredient", ingredient: ing } });
      } else if (m.matchedOn === "batch") {
        hits.push({ ruleId: "R3_NAFDAC_ALERT", severity: "red", text: { en: `NAFDAC has issued an alert that names this batch ("${a.title}"). Stop using it. Talk to a pharmacist or doctor today.`, pcm: `NAFDAC don put alert wey name this batch ("${a.title}"). Stop to use am. Talk to pharmacist or doctor today.` }, data: { alertId: a.id, matchedOn: "batch" } });
      } else {
        hits.push({ ruleId: "NAFDAC_NAME_ALERT", severity: "amber", text: { en: `NAFDAC has warned about an ${a.alertType === "unregistered" ? "unregistered" : "falsified"} product with this name: "${a.title}". Check the pack with your pharmacist before you take it.`, pcm: `NAFDAC don warn about ${a.alertType === "unregistered" ? "unregistered" : "fake"} product wey get this name: "${a.title}". Make your pharmacist check the pack before you take am.` }, data: { alertId: a.id, matchedOn: "name" } });
      }
    }
  }
  // A NAFDAC recall that names some batches of this product, when the pack's batch was not read:
  // the batch check is unknown, so it can never pass as green (safety principle 1).
  if (!normalizeBatch(fields.batch)) {
    for (const a of alerts) {
      if (a.batches.some((b) => normalizeBatch(b)) && a.nrns.some((x) => normalizeNrn(x) === nrn)) {
        hits.push({
          ruleId: "ALERT_BATCH_UNREAD",
          severity: "amber",
          text: {
            en: `NAFDAC has an alert for some batches of this product ("${a.title}"). We could not read the batch on your pack. Check the batch number on the pack, or ask your pharmacist before you take it.`,
            pcm: `NAFDAC get alert for some batch of this product ("${a.title}"). We no fit read the batch for your pack. Check the batch number for the pack, or ask your pharmacist before you take am.`,
          },
          data: { alertId: a.id },
        });
        break;
      }
    }
  }
  // A NAFDAC notice (a discontinued registration, a poisoning warning) matched by number is amber, never red.
  const notices = new Set(alerts.filter((x) => x.notice).map((x) => x.id));
  for (const h of hits) {
    if (h.ruleId === "R3_NAFDAC_ALERT" && notices.has(h.data.alertId!)) {
      h.ruleId = "NAFDAC_NOTICE";
      h.severity = "amber";
      h.text = { en: `NAFDAC has a notice about this product ("${h.data.alertTitle}"). Ask your pharmacist about it before you take it.`, pcm: `NAFDAC get notice about this product ("${h.data.alertTitle}"). Ask your pharmacist before you take am.` };
    }
  }
  // WHO Medical Product Alerts: by name and batch, always amber.
  for (const r of await whoReasons(d, fields.name ?? product?.name ?? null, fields.batch ?? null)) hits.push(r);
  // Family-wide duplicates (safety principle 6): the same ingredient in someone else's active pack in
  // this household, so doses are not mixed up between people. Amber, behind its flag until approved.
  if (ctx.householdId && ctx.person && ingredients.length) {
    const controls = await getControls(d);
    if (flagOn("family_duplicates", controls.features.family_duplicates, {})) {
      const others = await d.pack.findMany({ where: { householdId: ctx.householdId, status: "active", deletedAt: null, personId: { not: ctx.person.id } } });
      const mine = new Set(ingredients.map((i) => i.toLowerCase().trim()));
      const seen = new Set<string>();
      for (const o of others) {
        const shared = pj<string[]>(o.ingredients, []).find((i) => mine.has(i.toLowerCase().trim()));
        if (!shared || seen.has(o.id) || o.id === ctx.excludePackId) continue;
        seen.add(o.id);
        const owner = o.personId ? (await d.person.findFirst({ where: { id: o.personId } }))?.displayName ?? "someone else" : "someone else";
        hits.push({
          ruleId: "FAMILY_DUPLICATE",
          severity: "amber",
          text: {
            en: `${owner} also has ${shared} (${o.name}). Keep the packs apart and check the label before each dose, so the medicines are not mixed up.`,
            pcm: `${owner} sef get ${shared} (${o.name}). Keep the packs separate and check the label before every dose, make una no mix am up.`,
          },
          data: { otherPack: o.name, ingredient: shared },
        });
      }
    }
  }
  // Leaflet-stated interactions (safety principle 7): off until the owner switches them on.
  if (ctx.person && cabinet.length && leafletText) {
    const controls = await getControls(d);
    if (flagOn("leaflet_interactions", controls.features.leaflet_interactions, {})) {
      for (const f of leafletInteractions(leafletText, ingredients, cabinet)) {
        hits.push({ ruleId: "LEAFLET_INTERACTION", severity: "amber", text: interactionText(ctx.person.displayName, f), data: { otherPack: f.otherPack, ingredient: f.ingredient, quote: f.quote } });
      }
    }
  }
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
    alertIds: hits.filter((h) => h.ruleId === "R3_NAFDAC_ALERT" || h.ruleId === "NAFDAC_NAME_ALERT" || h.ruleId === "NAFDAC_NOTICE").map((h) => h.data.alertId!),
    timings,
  };
}
