import type { Db } from "../../../api/src/lib/db.js";
import { agentRun } from "../../../api/src/lib/agents.js";
import { js, pj } from "../../../api/src/lib/json.js";
import { notifyHousehold } from "../../../api/src/lib/notify.js";
import { runCheck } from "../../../api/src/services/check.js";
import { loadRulePerson } from "../../../api/src/services/persons.js";
import type { Reason } from "../../../api/src/lib/verdict.js";

/**
 * Amber resolver (daily). Re-checks packs that came back amber. If the full check now gives green,
 * the pack is upgraded and the household is told. It never downgrades anything.
 */
export async function resolveAmbers(d: Db): Promise<Record<string, number>> {
  const counts = { checked: 0, upgraded: 0, still_amber: 0 };
  const packs = await d.pack.findMany({ where: { verdict: "amber", status: "active", deletedAt: null }, take: 500 });
  for (const p of packs) {
    counts.checked++;
    const reasons = pj<(Reason & { alertId?: string })[]>(p.verdictReasons, []);
    if (reasons.some((r) => r.alertId)) continue;
    const person = p.personId ? await loadRulePerson(d, p.householdId, p.personId).catch(() => null) : null;
    const result = await runCheck(
      d,
      { name: p.name, activeIngredients: pj<string[]>(p.ingredients, []), strength: p.strength, form: p.form, nrn: p.nrn, batch: p.batch, manufactureDate: p.manufactureDate?.toISOString().slice(0, 10) ?? null, expiryDate: p.expiryDate?.toISOString().slice(0, 10) ?? null },
      { householdId: p.householdId, person, lang: "en", withExplanation: false, excludePackId: p.id },
    );
    if (result.verdict !== "green") {
      counts.still_amber++;
      continue;
    }
    await agentRun(d, "amber-resolver", "daily", { packId: p.id, nrn: p.nrn }, async () => {
      await d.pack.update({ where: { id: p.id }, data: { verdict: "green", verdictReasons: js(result.reasons), productId: result.product?.id ?? p.productId, verdictUpdatedAt: new Date() } });
      await notifyHousehold(d, {
        householdId: p.householdId,
        type: "amber_upgraded",
        priority: "normal",
        title: { en: `Good news: ${p.name}`, pcm: `Better news: ${p.name}` },
        body: { en: `Good news: we've now confirmed your ${p.name}. It is registered with NAFDAC and in date.`, pcm: `Better news: we don confirm your ${p.name}. E dey registered with NAFDAC and e never expire.` },
        deepLink: `kabinet://pack/${p.id}`,
        dedupeKey: `amber_up:${p.id}`,
      });
      counts.upgraded++;
      return { decision: "upgrade_to_green", reason: "Full re-check gave green (now found in the Greenbook, in date, no clash).", confidence: 1, refId: p.id };
    });
  }
  return counts;
}

/** Top unresolved amber NAFDAC numbers, most snapped first (for the weekly digest). */
export async function topUnresolvedAmber(d: Db, n = 20): Promise<{ nrn: string; checks: number; name: string | null }[]> {
  // Amber checks of numbers not in the Greenbook, most checked first. Test traffic (the review
  // account, its devices, load-test and e2e devices) is left out, as in every other count.
  const { isTest, testTraffic } = await import("../../../api/src/lib/testTraffic.js");
  const tt = await testTraffic(d);
  const snaps = (await d.snap.findMany({ where: { verdict: "amber", nrn: { not: null } }, select: { nrn: true, confirmed: true, deviceId: true, householdId: true, memberId: true } })).filter((x) => !isTest(tt, x));
  const by = new Map<string, { checks: number; name: string | null }>();
  for (const x of snaps) {
    let name: string | null = null;
    try {
      name = (JSON.parse(String(x.confirmed ?? "{}")) as { name?: string }).name ?? null;
    } catch {
      name = null;
    }
    const cur = by.get(x.nrn!) ?? { checks: 0, name: null };
    by.set(x.nrn!, { checks: cur.checks + 1, name: cur.name ?? name });
  }
  const known = new Set((await d.product.findMany({ where: { nrn: { in: [...by.keys()] } }, select: { nrn: true } })).map((p) => p.nrn));
  return [...by.entries()]
    .filter(([nrn]) => !known.has(nrn))
    .sort((x, y) => y[1].checks - x[1].checks)
    .slice(0, Math.min(Math.max(n, 1), 100))
    .map(([nrn, v]) => ({ nrn, checks: v.checks, name: v.name }));
}
