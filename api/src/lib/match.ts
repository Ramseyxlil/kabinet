import { normalizeBatch, normalizeNrn } from "./nrn.js";
import { pj } from "./json.js";
import type { Db } from "./db.js";

export type MatchAlert = { id: string; nrns: string[]; batches: string[] };
export type MatchPack = { id: string; householdId: string; nrn: string | null; batch: string | null };
export type Match = { alertId: string; packId: string; householdId: string; matchedOn: "nrn" | "nrn+batch" };

/** Pure matching: NRN must match; when the alert lists batches, the batch must match too. */
export function matchPacks(alert: MatchAlert, packs: MatchPack[]): Match[] {
  const nrns = new Set(alert.nrns.map(normalizeNrn).filter((x): x is string => !!x));
  const batches = new Set(alert.batches.map(normalizeBatch).filter((x): x is string => !!x));
  const out: Match[] = [];
  for (const p of packs) {
    const n = normalizeNrn(p.nrn);
    if (!n || !nrns.has(n)) continue;
    if (batches.size) {
      const b = normalizeBatch(p.batch);
      if (!b || !batches.has(b)) continue;
      out.push({ alertId: alert.id, packId: p.id, householdId: p.householdId, matchedOn: "nrn+batch" });
    } else {
      out.push({ alertId: alert.id, packId: p.id, householdId: p.householdId, matchedOn: "nrn" });
    }
  }
  return out;
}

export function alertForMatching(a: { id: string; nrns: string; batches: string }): MatchAlert {
  return { id: a.id, nrns: pj<string[]>(a.nrns, []), batches: pj<string[]>(a.batches, []) };
}

/** Packs that an alert would match. Used for the admin preview before approval. */
export async function previewMatches(d: Db, a: { id: string; nrns: string; batches: string }): Promise<Match[]> {
  const alert = alertForMatching(a);
  const nrns = alert.nrns.map(normalizeNrn).filter((x): x is string => !!x);
  if (!nrns.length) return [];
  const packs = await d.pack.findMany({
    where: { nrn: { in: nrns }, deletedAt: null, status: "active" },
    select: { id: true, householdId: true, nrn: true, batch: true },
  });
  return matchPacks(alert, packs);
}

/** Writes AlertMatch rows for approved alerts. Returns how many new matches were created. */
export async function runAlertMatch(d: Db, alertIds?: string[]): Promise<{ alerts: number; newMatches: number }> {
  // NAFDAC alerts match by NAFDAC number (and batch). WHO alerts are matched in the checks only,
  // by name and batch, and always amber; they never create a recall match.
  const alerts = await d.alert.findMany({
    where: { status: "approved", source: "nafdac", ...(alertIds ? { id: { in: alertIds } } : {}) },
    select: { id: true, nrns: true, batches: true },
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
