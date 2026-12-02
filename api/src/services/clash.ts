// Cabinet clash watch: re-checks a person's whole active cabinet with the rules file when a pack
// is added or edited, when their health details change, and when the rules change. Notes are
// stored on each pack; nothing comes from the model.
import type { Db } from "../lib/db.js";
import { js, pj } from "../lib/json.js";
import { getControls, flagOn } from "../lib/appControls.js";
import { clashWatch, type ClashNote } from "../rules/extras.js";
import { loadRulePerson } from "./persons.js";
import { approvedRule } from "./ruleGate.js";
import { interactionText, leafletInteractions } from "../rules/interactions.js";

export async function recheckPerson(d: Db, householdId: string, personId: string | null | undefined): Promise<ClashNote[]> {
  if (!personId) return [];
  const controls = await getControls(d);
  if (!controls.features.clash_watch.on) return [];
  const person = await loadRulePerson(d, householdId, personId).catch(() => null);
  if (!person) return [];
  const packs = await d.pack.findMany({ where: { householdId, personId, deletedAt: null, status: "active" } });
  const leaflets = new Map<number, string | null>();
  for (const p of packs) {
    if (p.productId && !leaflets.has(p.productId)) {
      const l = await d.leafletText.findUnique({ where: { productId: p.productId } }).catch(() => null);
      leaflets.set(p.productId, l?.status === "ok" ? l.text : null);
    }
  }
  const input = packs.map((p) => ({ id: p.id, name: p.name, ingredients: pj<string[]>(p.ingredients, []), nrn: p.nrn, batch: p.batch, expiryDate: p.expiryDate, leafletText: p.productId ? leaflets.get(p.productId) ?? null : null }));
  const g6pd = flagOn("pgx_checks", controls.features.pgx_checks, {});
  const all = clashWatch(person, input, { g6pd });
  // New v1.1.0 rules (G6PD) only show once signed off; the v1 rules are already live.
  const notes: ClashNote[] = [];
  for (const n of all) if (!n.ruleId.startsWith("G6PD_") || (await approvedRule(d, n.ruleId))) notes.push(n);
  // Leaflet-stated interactions: each pack's own leaflet against the person's other packs (off until switched on).
  if (flagOn("leaflet_interactions", controls.features.leaflet_interactions, {})) {
    for (const p of input) {
      const others = input.filter((o) => o.id !== p.id);
      for (const f of leafletInteractions(p.leafletText, p.ingredients, others)) {
        notes.push({ packId: p.id, ruleId: "LEAFLET_INTERACTION", severity: "amber", otherPackId: f.otherPackId, text: interactionText(person.displayName, f) } as ClashNote);
      }
    }
  }
  for (const p of packs) {
    const mine = notes.filter((n) => n.packId === p.id).map((n) => ({ ruleId: n.ruleId, severity: n.severity, otherPackId: n.otherPackId, text: n.text }));
    if (js(mine) !== (p.clashes ?? "[]")) await d.pack.update({ where: { id: p.id }, data: { clashes: js(mine) } });
  }
  return notes;
}

/** Re-checks every person with active packs, after a rules update. */
export async function recheckAll(d: Db): Promise<number> {
  const rows = await d.pack.findMany({ where: { deletedAt: null, status: "active", personId: { not: null } }, select: { householdId: true, personId: true } });
  const seen = new Set<string>();
  for (const r of rows) {
    const k = `${r.householdId}:${r.personId}`;
    if (seen.has(k)) continue;
    seen.add(k);
    await recheckPerson(d, r.householdId, r.personId);
  }
  return seen.size;
}
