// v1.1.0 scheduled care agents: missed dose chain, refill reminders, the monthly sweep and the
// weekly voice digest. Push text never names a medicine or a person's health: the lock screen
// shows "Kabinet reminder" and the app shows the detail once opened.
import type { Db } from "../../../api/src/lib/db.js";
import { pj } from "../../../api/src/lib/json.js";
import { notifyHousehold } from "../../../api/src/lib/notify.js";
import { getControls } from "../../../api/src/lib/appControls.js";
import { refillEstimate, monthlySweep } from "../../../api/src/rules/extras.js";
import { can, type FamilyMemberRow } from "../../../api/src/services/family.js";
import { revertEndedFasting } from "../../../api/src/routes/care.js";

const MIN = 60_000;
const LAGOS_OFFSET_MIN = 60;
const REMINDER = { en: "Kabinet reminder", pcm: "Kabinet reminder" };

/** Today's reminder slots for a schedule, in UTC, from "HH:mm" Lagos times. */
export function slotsOn(times: string[], day: Date): Date[] {
  const local = new Date(day.getTime() + LAGOS_OFFSET_MIN * MIN);
  const y = local.getUTCFullYear(), m = local.getUTCMonth(), dd = local.getUTCDate();
  return times.map((t) => {
    const [hh, mm] = t.split(":").map(Number);
    return new Date(Date.UTC(y, m, dd, hh!, mm!) - LAGOS_OFFSET_MIN * MIN);
  });
}

/**
 * Missed dose chain, every 10 minutes. For each watched person (with consent), a dose not marked
 * taken within the first window alerts the first caregiver; after the second window, the next one.
 * Quiet hours are kept by notifyHousehold (normal priority waits until morning).
 */
export async function missedDoseChain(d: Db, now = new Date()): Promise<{ alerts: number }> {
  const c = await getControls(d);
  if (!c.features.family_care.on) return { alerts: 0 };
  const watched = (await d.familyMember.findMany({ where: { leftAt: null, missedConsentAt: { not: null }, missedWindowMin: { gt: 0 } } })) as FamilyMemberRow[];
  let alerts = 0;
  for (const w of watched) {
    if (!w.personId) continue;
    const fam = await d.family.findFirst({ where: { id: w.familyId, deletedAt: null } });
    if (!fam) continue;
    const rows = (await d.familyMember.findMany({ where: { familyId: w.familyId, leftAt: null }, orderBy: { joinedAt: "asc" } })) as FamilyMemberRow[];
    const chain = rows.filter((r) => r.id !== w.id && r.memberId && (r.role === "owner" || r.role === "caregiver") && can(r, w, "doses")).sort((a, b) => (a.role === "caregiver" ? 0 : 1) - (b.role === "caregiver" ? 0 : 1));
    if (!chain.length) continue;
    const packs = await d.pack.findMany({ where: { householdId: w.householdId, personId: w.personId, deletedAt: null, status: "active" } });
    for (const p of packs) {
      const sched = await d.schedule.findFirst({ where: { packId: p.id } });
      const times = pj<string[]>(sched?.times, []);
      for (const slot of [...slotsOn(times, now), ...slotsOn(times, new Date(now.getTime() - 86_400_000))]) {
        if (slot.getTime() < p.addedAt.getTime()) continue;
        const late = now.getTime() - slot.getTime();
        const first = w.missedWindowMin * MIN;
        if (late < first || late > 12 * 60 * MIN) continue;
        const log = await d.doseLog.findFirst({ where: { packId: p.id, scheduledFor: slot } });
        if (log && log.action === "taken") continue;
        const steps: Array<{ who: FamilyMemberRow; key: string }> = [{ who: chain[0]!, key: "1" }];
        if (w.secondWindowMin > 0 && late >= first + w.secondWindowMin * MIN && chain[1]) steps.push({ who: chain[1], key: "2" });
        for (const s of steps) {
          const hh = (await d.member.findUnique({ where: { id: s.who.memberId! }, select: { householdId: true } }))?.householdId;
          if (!hh) continue;
          const r = await notifyHousehold(d, {
            householdId: hh,
            type: "missed_dose",
            priority: "normal",
            title: REMINDER,
            // No name and no medicine: this can show on a lock screen. The app shows who once opened.
            body: { en: "A dose in your family is not marked taken yet. Open Kabinet to check.", pcm: "One dose for your family never dey marked as taken. Open Kabinet make you check." },
            deepLink: `kabinet://family/${w.familyId}/person/${w.id}`,
            dedupeKey: `missed:${p.id}:${slot.toISOString()}:${s.key}`,
          }, now).catch(() => null);
          if (r?.notificationId && r.sends.length) alerts++;
        }
      }
    }
  }
  return { alerts };
}

/** Refill reminders, daily 09:00 WAT: 3 days before a pack runs out. */
export async function refillReminders(d: Db, now = new Date()): Promise<{ reminded: number }> {
  const c = await getControls(d);
  if (!c.features.refill.on) return { reminded: 0 };
  const packs = await d.pack.findMany({ where: { deletedAt: null, status: "active", packSize: { not: null } } });
  let reminded = 0;
  for (const p of packs) {
    const times = pj<string[]>((await d.schedule.findFirst({ where: { packId: p.id } }))?.times, []);
    if (!times.length) continue;
    const taken = await d.doseLog.count({ where: { packId: p.id, action: "taken" } });
    const r = refillEstimate({ packSize: p.packSize, unitsPerDose: p.unitsPerDose, dosesPerDay: times.length, trackByDate: p.trackByDate, startedAt: p.addedAt, takenCount: taken }, now);
    if (!r?.remind) continue;
    const res = await notifyHousehold(d, { householdId: p.householdId, type: "refill", priority: "normal", title: REMINDER, body: { en: "A medicine is running low. Open Kabinet to see your refill list.", pcm: "One medicine dey near finish. Open Kabinet make you see your refill list." }, deepLink: `kabinet://pack/${p.id}`, dedupeKey: `refill:${p.id}:${r.runOutOn}` }, now).catch(() => null);
    if (res?.notificationId && res.sends.length) reminded++;
  }
  return { reminded };
}

export const isFirstSaturday = (now: Date): boolean => {
  const local = new Date(now.getTime() + LAGOS_OFFSET_MIN * MIN);
  return local.getUTCDay() === 6 && local.getUTCDate() <= 7;
};

/** Monthly sweep, first Saturday 10:00 WAT: a checklist when something needs sorting. */
export async function monthlySweepPush(d: Db, now = new Date()): Promise<{ households: number }> {
  if (!isFirstSaturday(now)) return { households: 0 };
  const c = await getControls(d);
  if (!c.features.monthly_sweep.on) return { households: 0 };
  const packs = await d.pack.findMany({ where: { deletedAt: null, status: { in: ["active", "finished"] } } });
  const recalled = new Set((await d.alertMatch.findMany({})).map((m) => m.packId));
  const byHh = new Map<string, typeof packs>();
  for (const p of packs) byHh.set(p.householdId, [...(byHh.get(p.householdId) ?? []), p]);
  let households = 0;
  const month = now.toISOString().slice(0, 7);
  for (const [hh, list] of byHh) {
    const s = monthlySweep(list.map((p) => ({ id: p.id, name: p.name, status: p.status, expiryDate: p.expiryDate, recalled: recalled.has(p.id) })), now);
    if (!s.expired.length && !s.finished.length && !s.recalled.length) continue;
    const r = await notifyHousehold(d, { householdId: hh, type: "monthly_sweep", priority: "normal", title: REMINDER, body: { en: "Time for your monthly cabinet check. Some packs may need to go.", pcm: "Time don reach for your monthly cabinet check. Some pack fit need to comot." }, deepLink: "kabinet://sweep", dedupeKey: `sweep:${month}` }, now).catch(() => null);
    if (r?.notificationId && r.sends.length) households++;
  }
  return { households };
}

/** Weekly voice digest, Sunday 18:00 WAT: a note in the inbox; the app plays the audio. */
export async function weeklyVoiceDigest(d: Db, now = new Date()): Promise<{ households: number }> {
  const c = await getControls(d);
  if (!c.features.weekly_voice_digest.on) return { households: 0 };
  const hhs = [...new Set((await d.pack.findMany({ where: { deletedAt: null, status: "active", personId: { not: null } }, select: { householdId: true } })).map((p) => p.householdId))];
  const week = now.toISOString().slice(0, 10);
  let households = 0;
  for (const hh of hhs) {
    const r = await notifyHousehold(d, { householdId: hh, type: "weekly_digest", priority: "normal", title: REMINDER, body: { en: "Your weekly Kabinet summary is ready to listen to.", pcm: "Your weekly Kabinet summary don ready. Make you listen." }, deepLink: "kabinet://digest", dedupeKey: `digest:${week}` }, now).catch(() => null);
    if (r?.notificationId && r.sends.length) households++;
  }
  return { households };
}

export async function fastingTick(d: Db, now = new Date()): Promise<{ reverted: number }> {
  return { reverted: await revertEndedFasting(d, now) };
}
