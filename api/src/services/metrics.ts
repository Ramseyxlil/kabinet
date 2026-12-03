// The investor metrics, one definition used by Mission control's Home, PILOT and the Monday email.
// Counts only: no personal data leaves these functions.
import type { Db } from "../lib/db.js";
import { isTest, testTraffic, type TestTraffic } from "../lib/testTraffic.js";

const DAY = 86_400_000;
const ago = (n: number, now: Date) => new Date(now.getTime() - n * DAY);

/** Households with a snap or an app event in [from, to). */
/** Test traffic (the review account, its devices, load-test and e2e devices) never counts. */
let tt: TestTraffic | null = null;
async function activeHouseholds(d: Db, from: Date, to: Date): Promise<Set<string>> {
  tt ??= await testTraffic(d);
  const [snaps, events] = await Promise.all([
    d.snap.findMany({ where: { createdAt: { gte: from, lt: to }, householdId: { not: null } }, select: { householdId: true, deviceId: true, memberId: true } }),
    d.event.findMany({ where: { createdAt: { gte: from, lt: to }, householdId: { not: null } }, select: { householdId: true, deviceId: true, memberId: true } }),
  ]);
  return new Set([...snaps, ...events].filter((r) => !isTest(tt!, r)).map((r) => r.householdId!).filter(Boolean));
}

export type Cohort = { week: string; size: number; w1: number | null; w2: number | null; w3: number | null; w4: number | null };

export type YcMetrics = {
  weeklyActiveHouseholds: number;
  weekOnWeekGrowth: number | null;
  newHouseholds7d: number;
  packsChecked7d: number;
  verdicts7d: { green: number; amber: number; red: number };
  recallsDelivered7d: number;
  recallsDeliveredAll: number;
  familyCareFamilies: number;
  payingFamilies: number;
  paidConversion: number | null;
  cohorts: Cohort[];
  at: string;
};

export async function ycMetrics(d: Db, now = new Date()): Promise<YcMetrics> {
  tt = await testTraffic(d);
  const real = <T extends { deviceId?: string | null; householdId?: string | null; memberId?: string | null }>(rows: T[]) => rows.filter((r) => !isTest(tt!, r));
  const [thisWeek, lastWeek] = await Promise.all([activeHouseholds(d, ago(7, now), now), activeHouseholds(d, ago(14, now), ago(7, now))]);
  const snaps7 = real(await d.snap.findMany({ where: { createdAt: { gte: ago(7, now) }, verdict: { not: null } }, select: { verdict: true, deviceId: true, householdId: true, memberId: true } }));
  const verdicts7d = { green: 0, amber: 0, red: 0 };
  for (const s of snaps7) if (s.verdict === "green" || s.verdict === "amber" || s.verdict === "red") verdicts7d[s.verdict]++;
  const matches = real(await d.alertMatch.findMany({ select: { householdId: true, createdAt: true } }));
  const recent = matches.filter((m) => m.createdAt >= ago(7, now));
  const families = await d.family.findMany({ where: { deletedAt: null }, select: { id: true } });
  const paying = await d.entitlement.findMany({ where: { source: "play_subscription", revokedAt: null }, select: { familyId: true, endAt: true } });
  const payingFamilies = new Set(paying.filter((e) => e.familyId && (!e.endAt || e.endAt > now)).map((e) => e.familyId)).size;

  // Week 1 to 4 retention for the last six signup weeks: share of the cohort active in each later week.
  const cohorts: Cohort[] = [];
  for (let c = 6; c >= 1; c--) {
    const start = ago(7 * (c + 4), now);
    const end = ago(7 * (c + 3), now);
    const members = await d.household.findMany({ where: { createdAt: { gte: start, lt: end } }, select: { id: true } });
    const ids = new Set(members.map((m) => m.id).filter((id) => !tt!.households.has(id)));
    const row: Cohort = { week: start.toISOString().slice(0, 10), size: ids.size, w1: null, w2: null, w3: null, w4: null };
    for (let k = 1; k <= 4; k++) {
      const from = new Date(start.getTime() + 7 * k * DAY);
      const to = new Date(from.getTime() + 7 * DAY);
      if (to > now || !ids.size) continue;
      const active = await activeHouseholds(d, from, to);
      row[`w${k}` as "w1"] = [...ids].filter((id) => active.has(id)).length / ids.size;
    }
    cohorts.push(row);
  }

  return {
    weeklyActiveHouseholds: thisWeek.size,
    weekOnWeekGrowth: lastWeek.size ? (thisWeek.size - lastWeek.size) / lastWeek.size : null,
    newHouseholds7d: (await d.household.findMany({ where: { createdAt: { gte: ago(7, now) } }, select: { id: true } })).filter((h) => !tt!.households.has(h.id)).length,
    packsChecked7d: snaps7.length,
    verdicts7d,
    recallsDelivered7d: new Set(recent.map((m) => m.householdId)).size,
    recallsDeliveredAll: new Set(matches.map((m) => m.householdId)).size,
    familyCareFamilies: families.length,
    payingFamilies,
    paidConversion: families.length ? payingFamilies / families.length : null,
    cohorts,
    at: now.toISOString(),
  };
}

/** Share of active households with no crash report in the last 7 days (the app sends one code per crashed launch). */
export async function crashFreeRate(d: Db, now = new Date()): Promise<number | null> {
  const active = await activeHouseholds(d, ago(7, now), now);
  if (!active.size) return null;
  const crashes = await d.clientError.findMany({ where: { code: { startsWith: "K-CRASH-" }, createdAt: { gte: ago(7, now) }, householdId: { not: null } }, select: { householdId: true } });
  const crashed = new Set(crashes.map((c) => c.householdId));
  return [...active].filter((h) => !crashed.has(h)).length / active.size;
}

const pct = (n: number | null) => (n === null ? "n/a" : `${Math.round(n * 100)}%`);

/** The metrics as plain sentences, for PILOT and the Monday email. */
export function metricLines(m: YcMetrics): string[] {
  const last = m.cohorts.filter((c) => c.size).at(-1);
  return [
    `Weekly active households: ${m.weeklyActiveHouseholds} (${m.weekOnWeekGrowth === null ? "no week before to compare" : `${m.weekOnWeekGrowth >= 0 ? "+" : ""}${Math.round(m.weekOnWeekGrowth * 100)}% on last week`}), ${m.newHouseholds7d} new.`,
    `Packs checked this week: ${m.packsChecked7d}. Amber ${m.verdicts7d.amber}, red ${m.verdicts7d.red}.`,
    `Recalls delivered to a matching household: ${m.recallsDelivered7d} this week, ${m.recallsDeliveredAll} in all.`,
    `Family Care families: ${m.familyCareFamilies}. Paying: ${m.payingFamilies} (${pct(m.paidConversion)}).`,
    last ? `Retention for the ${last.week} signup week (${last.size} households): week 1 ${pct(last.w1)}, week 2 ${pct(last.w2)}, week 3 ${pct(last.w3)}, week 4 ${pct(last.w4)}.` : "Retention: no signup cohort old enough yet.",
  ];
}
