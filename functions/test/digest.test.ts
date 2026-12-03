// HERALD's Monday email counted test checks as real ones (the verdict split, shares and new
// households). Every number in it now leaves test traffic out.
import { describe, expect, it } from "vitest";
import { setDb } from "../../api/src/lib/db.js";
import { fakeDb } from "../../api/test/fakeDb.js";
import { weeklyMetrics } from "../src/agents/digest.js";

describe("HERALD's weekly numbers", () => {
  it("leave out the review account, its households and test devices", async () => {
    const d = fakeDb();
    setDb(d as never);
    const real = await d.household.create({ data: {} as never });
    const review = await d.household.create({ data: {} as never });
    await d.member.create({ data: { householdId: review.id, isReviewer: true, role: "owner", identityHash: "r" } as never });
    await d.snap.create({ data: { householdId: real.id, deviceId: "phone-1", verdict: "green", status: "confirmed" } as never });
    await d.snap.create({ data: { householdId: null, deviceId: "phone-2", verdict: "amber", status: "confirmed" } as never });
    await d.snap.create({ data: { householdId: review.id, deviceId: "phone-3", verdict: "red", status: "confirmed" } as never });
    for (const dev of ["loadtest-1", "emulator-2", "e2e-3"]) await d.snap.create({ data: { householdId: null, deviceId: dev, verdict: "green", status: "confirmed" } as never });
    await d.event.create({ data: { householdId: real.id, deviceId: "phone-1", type: "share" } as never });
    await d.event.create({ data: { householdId: null, deviceId: "loadtest-9", type: "share" } as never });
    const m = await weeklyMetrics(d as never);
    expect(m.snaps).toBe(2);
    expect(m.verdicts).toEqual({ green: 1, amber: 1 });
    expect(m.shares).toBe(1);
    expect(m.newHouseholds).toBe(1);
  });
});
