// Test traffic never counts: a review account marks the phone it signs in on, and PROBE's verdict
// watch and the investor metrics ignore that phone, the review household and load-test devices.
import { describe, expect, it } from "vitest";
import { harness } from "./support/harness.js";
import { isTest, testTraffic } from "../src/lib/testTraffic.js";
import { verdictShift } from "../src/agents/workers.js";
import type { Db } from "../src/lib/db.js";

const h = await harness();
const d = h.db as unknown as Db;

describe("test traffic", () => {
  it("a review account marks its phone; load-test and e2e devices are always test traffic", async () => {
    await d.member.create({ data: { householdId: (await d.household.create({ data: {} } as never)).id, identityHash: "rev", identityEnc: "x", channel: "email", isReviewer: true } as never });
    const { markTestDevice } = await import("../src/lib/testTraffic.js");
    await markTestDevice(d, "phone-of-reviewer-1");
    const t = await testTraffic(d);
    expect(isTest(t, { deviceId: "phone-of-reviewer-1" })).toBe(true);
    expect(isTest(t, { deviceId: "loadtest-abc-1-0001" })).toBe(true);
    expect(isTest(t, { deviceId: "e2e-recall-check-01" })).toBe(true);
    expect(isTest(t, { deviceId: "real-phone-0001" })).toBe(false);
  });

  it("PROBE's verdict watch ignores test traffic", async () => {
    for (let i = 0; i < 120; i++) await d.snap.create({ data: { verdict: "amber", deviceId: `real-${i % 9}`, createdAt: new Date(Date.now() - (2 + (i % 25)) * 86_400_000) } as never });
    for (let i = 0; i < 300; i++) await d.snap.create({ data: { verdict: "green", deviceId: i % 2 ? "phone-of-reviewer-1" : `loadtest-z-${i}` } as never });
    for (let i = 0; i < 40; i++) await d.snap.create({ data: { verdict: "amber", deviceId: `real-${i % 9}` } as never });
    expect((await verdictShift(d)).odd).toEqual([]);
  });
});
