import { normalizeBatch, normalizeNrn } from "./nrn.js";
import { pj } from "./json.js";
import type { Db } from "./db.js";

export type MatchAlert = { id: string; nrns: string[]; batches: string[]; names?: string[]; type?: string };
export type MatchPack = { id: string; householdId: string; nrn: string | null; batch: string | null; name?: string | null };
/** nrn and nrn+batch: the alert names this NAFDAC number. batch: an alert with no NAFDAC number lists
 * this exact batch and the product name agrees. name: an unregistered or falsified product with no
 * NAFDAC number and no batch, matched by name; it only ever gives amber. */
export type Match = { alertId: string; packId: string; householdId: string; matchedOn: "nrn" | "nrn+batch" | "batch" | "name" };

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
