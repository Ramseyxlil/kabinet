import { normalizeBatch, normalizeNrn } from "./nrn.js";
import { pj } from "./json.js";
import type { Db } from "./db.js";

export type MatchAlert = { id: string; nrns: string[]; batches: string[]; names?: string[]; type?: string };
export type MatchPack = { id: string; householdId: string; nrn: string | null; batch: string | null; name?: string | null; ingredients?: string[] };
/** nrn and nrn+batch: the alert names this NAFDAC number. batch: an alert with no NAFDAC number lists
 * this exact batch and the product name agrees. name: an unregistered or falsified product with no
 * NAFDAC number and no batch, matched by name; it only ever gives amber. ingredient: an alert about every
 * medicine with an ingredient ("Levamisole-containing medicines"); amber only, never "fake". */
export type Match = { alertId: string; packId: string; householdId: string; matchedOn: "nrn" | "nrn+batch" | "batch" | "name" | "ingredient" };

const CLASS = "(?:medicines|medicinal products|products|drugs|preparations|formulations)";
const ING = "([a-z][a-z \-]*?[a-z])";
/** "Levamisole-containing medicines", "medicines containing levamisole": the ingredient the alert covers. */
export function ingredientOf(name: string): string | null {
  const s = name.toLowerCase().replace(/\s+/g, " ").trim();
  const m = s.match(new RegExp(`^(?:all )?${ING}[ -]containing ${CLASS}$`)) ?? s.match(new RegExp(`^(?:all )?${CLASS} containing ${ING}$`));
  return m ? m[1]!.replace(/-/g, " ").trim() : null;
}

/** The pack lists this ingredient as a whole word ("levamisole hydrochloride" counts, "xlevamisole" does not). */
export function hasIngredient(ingredients: string[] | undefined, ingredient: string): boolean {
  const re = new RegExp(`(^|[^a-z])${ingredient.replace(/[^a-z ]/g, "").replace(/ /g, "[ -]")}([^a-z]|$)`);
  return (ingredients ?? []).some((i) => re.test(i.toLowerCase()));
}

/** NAFDAC's own words for the person: the advice sentence that names the ingredient, else the first. */
export function nafdacQuote(body: string, ingredient: string): string {
  const sentences = body.replace(/\s+/g, " ").split(/(?<=[.!?])\s+(?=[A-Z])/).map((x) => x.trim()).filter((x) => x.length > 20);
  const has = (x: string) => x.toLowerCase().includes(ingredient);
  const toPerson = (x: string) => /\b(consumers?|patients?|members of the public)\b/i.test(x);
  const advice = (x: string) => /\b(stop|consult|seek|see a|report)\b/i.test(x);
  const pick =
    sentences.find((x) => has(x) && toPerson(x) && advice(x)) ??
    sentences.find((x) => has(x) && toPerson(x)) ??
    sentences.find((x) => has(x) && /\b(stop|withdraw|avoid|consult|caution)/i.test(x)) ??
    sentences.find(has) ??
    sentences[0] ??
    "";
  return pick.length > 320 ? `${pick.slice(0, 317).replace(/\s+\S*$/, "")}...` : pick;
}

/** An alert about every medicine with an ingredient: amber, NAFDAC's own words, and the pharmacist. Never "fake". */
export function ingredientAlertText(ingredient: string, title: string, body: string): { en: string; pcm: string } {
  const name = ingredient.replace(/\b\w/g, (c) => c.toUpperCase());
  const quote = nafdacQuote(body, ingredient);
  return {
    en: `This medicine contains ${name}. NAFDAC has an alert about medicines containing ${name} ("${title}").${quote ? ` NAFDAC says: "${quote}"` : ""} Talk to your pharmacist before you take it.`,
    pcm: `This medicine get ${name} inside. NAFDAC don put alert about medicine wey get ${name} ("${title}").${quote ? ` NAFDAC talk say: "${quote}"` : ""} Talk to your pharmacist before you take am.`,
  };
}

/** The ingredient of an approved ingredient alert that this pack contains (JSON columns as stored). */
export function ingredientMatched(products: string, packIngredients: string): string | null {
  const ings = pj<Array<{ name: string }>>(products, []).map((p) => ingredientOf(p.name ?? "")).filter((x): x is string => !!x);
  return ings.find((i) => hasIngredient(pj<string[]>(packIngredients, []), i)) ?? null;
}

/** Approved NAFDAC alerts as every check needs them. Under load the per-check reads (with each
 * alert's page text) kept SQL at 100%, so the list is kept in memory and read again only when it
 * changed: each call asks for the count and the latest review time (one small query), so an alert
 * approved or retracted anywhere, the Functions app included, counts at once. */
export type ApprovedAlert = { id: string; title: string; nrns: string; batches: string; products: string; alertType: string; bodyText: string };
let approvedCache: { key: string; rows: ApprovedAlert[] } | null = null;
export async function approvedNafdacAlerts(d: Db): Promise<ApprovedAlert[]> {
  const where = { status: "approved", source: "nafdac" };
  const [n, last] = await Promise.all([d.alert.count({ where }), d.alert.findFirst({ where, orderBy: { reviewedAt: "desc" }, select: { reviewedAt: true, id: true } })]);
  const key = `${n}|${last?.reviewedAt?.toISOString() ?? ""}|${last?.id ?? ""}`;
  if (approvedCache?.key === key) return approvedCache.rows;
  const rows = await d.alert.findMany({ where, select: { id: true, title: true, nrns: true, batches: true, products: true, alertType: true, bodyText: true } });
  approvedCache = { key, rows: rows as ApprovedAlert[] };
  return approvedCache.rows;
}
export function clearApprovedAlertsCache(): void {
  approvedCache = null;
}

const words = (s: string | null | undefined) => new Set((s ?? "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 2));
const GENERIC = new Set(["tablet", "tablets", "tab", "tabs", "capsule", "capsules", "syrup", "injection", "suspension", "cream", "drops", "nasal", "oral", "the", "and", "for", "drug", "medicine", "medicines", "containing"]);

/** The pack's name and the alert's product name share their distinctive words (not "tablets" or "syrup"). */
export function namesAgree(packName: string | null | undefined, alertName: string): boolean {
  const a = [...words(alertName)].filter((w) => !GENERIC.has(w) && !/^\d/.test(w));
  const p = words(packName);
  if (!a.length || !p.size) return false;
  return p.has(a[0]!) && a.filter((w) => p.has(w)).length / a.length >= 0.5;
}

const MARKED_TYPES = new Set(["unregistered", "counterfeit", "falsified"]);

/** Pure matching. */
export function matchPacks(alert: MatchAlert, packs: MatchPack[]): Match[] {
  const nrns = new Set(alert.nrns.map(normalizeNrn).filter((x): x is string => !!x));
  const batches = new Set(alert.batches.map(normalizeBatch).filter((x): x is string => !!x));
  const names = alert.names ?? [];
  const ingredients = names.map(ingredientOf).filter((x): x is string => !!x);
  const out: Match[] = [];
  for (const p of packs) {
    if (nrns.size) {
      // NRN must match; when the alert lists batches, the batch must match too.
      const n = normalizeNrn(p.nrn);
      if (!n || !nrns.has(n)) continue;
      if (batches.size) {
        const b = normalizeBatch(p.batch);
        if (!b || !batches.has(b)) continue;
        out.push({ alertId: alert.id, packId: p.id, householdId: p.householdId, matchedOn: "nrn+batch" });
      } else {
        out.push({ alertId: alert.id, packId: p.id, householdId: p.householdId, matchedOn: "nrn" });
      }
    } else if (batches.size) {
      // Batch-only alert: an exact batch, and the product name must agree.
      const b = normalizeBatch(p.batch);
      if (b && batches.has(b) && names.some((n) => namesAgree(p.name, n))) out.push({ alertId: alert.id, packId: p.id, householdId: p.householdId, matchedOn: "batch" });
    } else if (ingredients.length) {
      // An alert about every medicine with an ingredient: the pack's ingredients decide (amber only).
      if (ingredients.some((i) => hasIngredient(p.ingredients, i))) out.push({ alertId: alert.id, packId: p.id, householdId: p.householdId, matchedOn: "ingredient" });
    } else if (MARKED_TYPES.has(alert.type ?? "") && names.some((n) => namesAgree(p.name, n))) {
      out.push({ alertId: alert.id, packId: p.id, householdId: p.householdId, matchedOn: "name" });
    }
  }
  return out;
}

export function alertForMatching(a: { id: string; nrns: string; batches: string; products?: string; alertType?: string }): MatchAlert {
  return {
    id: a.id,
    nrns: pj<string[]>(a.nrns, []),
    batches: pj<string[]>(a.batches, []),
    names: pj<Array<{ name: string }>>(a.products ?? "[]", []).map((p) => p.name).filter(Boolean),
    type: a.alertType,
  };
}

/** Packs that an alert would match. Used for the admin preview and PILOT's approval cards. */
export async function previewMatches(d: Db, a: { id: string; nrns: string; batches: string; products?: string; alertType?: string }): Promise<Match[]> {
  const alert = alertForMatching(a);
  const nrns = alert.nrns.map(normalizeNrn).filter((x): x is string => !!x);
  const select = { id: true, householdId: true, nrn: true, batch: true, name: true };
  const ingredients = (alert.names ?? []).map(ingredientOf).filter((x): x is string => !!x);
  if (!nrns.length && !alert.batches.length && ingredients.length) {
    const rows = await d.pack.findMany({ where: { OR: ingredients.map((i) => ({ ingredients: { contains: i.split(" ")[0]! } })), deletedAt: null, status: "active" }, select: { ...select, ingredients: true } });
    return matchPacks(alert, rows.map((r) => ({ ...r, ingredients: pj<string[]>(r.ingredients, []) })));
  }
  if (nrns.length) {
    const packs = await d.pack.findMany({ where: { nrn: { in: nrns }, deletedAt: null, status: "active" }, select });
    return matchPacks(alert, packs);
  }
  // No NAFDAC number: candidates by the first distinctive word of each product name.
  const firsts = [...new Set((alert.names ?? []).map((n) => [...words(n)].find((w) => !GENERIC.has(w) && !/^\d/.test(w))).filter((w): w is string => !!w))];
  if (!firsts.length) return [];
  const packs = await d.pack.findMany({ where: { OR: firsts.map((w) => ({ name: { contains: w } })), deletedAt: null, status: "active" }, select });
  return matchPacks(alert, packs);
}

/** Writes AlertMatch rows for approved alerts. Returns how many new matches were created. */
export async function runAlertMatch(d: Db, alertIds?: string[]): Promise<{ alerts: number; newMatches: number }> {
  // NAFDAC alerts only. WHO alerts are matched in the checks only, by name and batch, and always amber.
  const alerts = await d.alert.findMany({
    where: { status: "approved", source: "nafdac", ...(alertIds ? { id: { in: alertIds } } : {}) },
    select: { id: true, nrns: true, batches: true, products: true, alertType: true },
  });
  let created = 0;
  for (const a of alerts) {
    const matches = await previewMatches(d, a);
    if (!matches.length) continue;
    const existing = await d.alertMatch.findMany({ where: { alertId: a.id }, select: { packId: true } });
    const have = new Set(existing.map((e) => e.packId));
    for (const m of matches) {
      if (have.has(m.packId)) continue;
      await d.alertMatch.create({ data: m });
      created++;
    }
  }
  return { alerts: alerts.length, newMatches: created };
}
