import { beforeEach, describe, expect, it } from "vitest";
import { setDb } from "../../api/src/lib/db.js";
import { setSecretOverride } from "../../api/src/lib/azure.js";
import { clearControlsCache } from "../../api/src/lib/appControls.js";
import { fakeDb } from "../../api/test/fakeDb.js";
import { isFirstSaturday, missedDoseChain, monthlySweepPush, refillReminders, slotsOn } from "../src/agents/care.js";

type D = ReturnType<typeof fakeDb>;
let d: D;

async function family(opts: { consent: boolean; window: number; second?: number; sharesDoses: boolean }) {
  const hhWatched = (await d.household.create({ data: {} })).id;
  const hhCarer1 = (await d.household.create({ data: {} })).id;
  const hhCarer2 = (await d.household.create({ data: {} })).id;
  const m1 = (await d.member.create({ data: { householdId: hhCarer1, identityHash: "a", identityEnc: "x", channel: "email" } })).id;
  const m2 = (await d.member.create({ data: { householdId: hhCarer2, identityHash: "b", identityEnc: "x", channel: "email" } })).id;
  const mw = (await d.member.create({ data: { householdId: hhWatched, identityHash: "c", identityEnc: "x", channel: "email" } })).id;
  const person = (await d.person.create({ data: { householdId: hhWatched, displayName: "Papa", healthEnc: "x" } })).id;
  const fam = (await d.family.create({ data: { name: "F", ownerMemberId: m1 } })).id;
  const t0 = new Date("2026-01-01");
  await d.familyMember.create({ data: { familyId: fam, role: "owner", memberId: m1, householdId: hhCarer1, displayName: "Kemi", joinedAt: t0 } });
  await d.familyMember.create({ data: { familyId: fam, role: "caregiver", memberId: m2, householdId: hhCarer2, displayName: "Bayo", joinedAt: new Date("2026-01-02") } });
  await d.familyMember.create({ data: { familyId: fam, role: "member", memberId: mw, householdId: hhWatched, personId: person, displayName: "Papa", share: JSON.stringify({ doses: opts.sharesDoses }), missedWindowMin: opts.window, secondWindowMin: opts.second ?? 0, missedConsentAt: opts.consent ? t0 : null, joinedAt: new Date("2026-01-03") } });
  const pack = (await d.pack.create({ data: { householdId: hhWatched, personId: person, name: "Amlodipine", ingredients: "[]", addedAt: t0 } })).id;
  await d.schedule.create({ data: { packId: pack, times: JSON.stringify(["08:00"]), startDate: t0 } });
  return { hhCarer1, hhCarer2, pack };
}

beforeEach(() => {
  d = fakeDb();
  setDb(d as never);
  clearControlsCache();
  setSecretOverride("field-encryption-key", Buffer.alloc(32, 7).toString("base64"));
});

describe("missed dose chain", () => {
  // 08:00 WAT is 07:00 UTC.
  const at = (hhmm: string) => new Date(`2026-11-22T${hhmm}:00Z`);

  it("uses Lagos time for slots", () => {
    expect(slotsOn(["08:00", "20:00"], at("12:00")).map((x) => x.toISOString())).toEqual(["2026-11-22T07:00:00.000Z", "2026-11-22T19:00:00.000Z"]);
  });

  it("waits for the window, then alerts the first caregiver once, then the next", async () => {
    const f = await family({ consent: true, window: 30, second: 60, sharesDoses: true });
    expect((await missedDoseChain(d as never, at("07:20"))).alerts).toBe(0);
    expect((await missedDoseChain(d as never, at("07:31"))).alerts).toBe(1);
    expect((await missedDoseChain(d as never, at("07:50"))).alerts).toBe(0);
    expect((await missedDoseChain(d as never, at("08:31"))).alerts).toBe(1);
    const notes = await d.notification.findMany({ where: { type: "missed_dose" } });
    // Caregiver first, then the owner.
    expect(notes.map((n) => n.householdId)).toEqual([f.hhCarer2, f.hhCarer1]);
    // Lock screen safe: no medicine name, no person name.
    for (const n of notes) {
      expect(n.titleEn).toBe("Kabinet reminder");
      expect(n.bodyEn).not.toMatch(/Amlodipine|Papa/);
    }
  });

  it("does nothing once the dose is marked taken", async () => {
    const f = await family({ consent: true, window: 30, sharesDoses: true });
    await d.doseLog.create({ data: { packId: f.pack, householdId: "x", scheduledFor: new Date("2026-11-22T07:00:00Z"), action: "taken" } });
    expect((await missedDoseChain(d as never, at("07:45"))).alerts).toBe(0);
  });

  it("needs consent and shared doses", async () => {
    await family({ consent: false, window: 30, sharesDoses: true });
    await family({ consent: true, window: 30, sharesDoses: false });
    expect((await missedDoseChain(d as never, at("07:45"))).alerts).toBe(0);
  });
});

describe("refill and sweep", () => {
  it("reminds 3 days before running out, once per run-out date", async () => {
    const hh = (await d.household.create({ data: {} })).id;
    const p = (await d.pack.create({ data: { householdId: hh, name: "X", ingredients: "[]", packSize: 10, unitsPerDose: 1, addedAt: new Date("2026-11-01") } })).id;
    await d.schedule.create({ data: { packId: p, times: JSON.stringify(["08:00", "20:00"]), startDate: new Date() } });
    for (let i = 0; i < 4; i++) await d.doseLog.create({ data: { packId: p, householdId: hh, scheduledFor: new Date(Date.now() - i * 3600_000), action: "taken" } });
    expect((await refillReminders(d as never)).reminded).toBe(1);
    expect((await refillReminders(d as never)).reminded).toBe(0);
  });

  it("only runs on the first Saturday, Lagos time", async () => {
    expect(isFirstSaturday(new Date("2026-12-05T09:00:00Z"))).toBe(true);
    expect(isFirstSaturday(new Date("2026-12-12T09:00:00Z"))).toBe(false);
    expect(isFirstSaturday(new Date("2026-11-22T09:00:00Z"))).toBe(false);
    const hh = (await d.household.create({ data: {} })).id;
    await d.pack.create({ data: { householdId: hh, name: "Old", ingredients: "[]", expiryDate: new Date("2026-01-01") } });
    expect((await monthlySweepPush(d as never, new Date("2026-12-12T09:00:00Z"))).households).toBe(0);
    expect((await monthlySweepPush(d as never, new Date("2026-12-05T09:00:00Z"))).households).toBe(1);
  });
});
