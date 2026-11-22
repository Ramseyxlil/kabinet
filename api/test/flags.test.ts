import { describe, expect, it } from "vitest";
import { DEFAULT_CONTROLS, flagOn, resolveFeatures, rolloutBucket, type Flag } from "../src/lib/appControls.js";

const f = (x: Partial<Flag>): Flag => ({ on: true, message: { en: "off", pcm: "off" }, ...x });

describe("feature flags", () => {
  it("master switch, minimum app version and allow list", () => {
    expect(flagOn("refill", f({ on: false }), { memberId: "m1" })).toBe(false);
    expect(flagOn("refill", f({ minAppVersion: "1.1.0" }), { memberId: "m1", appVersion: "1.0.4" })).toBe(false);
    expect(flagOn("refill", f({ minAppVersion: "1.1.0" }), { memberId: "m1", appVersion: "1.1.0" })).toBe(true);
    expect(flagOn("refill", f({ rolloutPct: 0, allowList: ["m1"] }), { memberId: "m1" })).toBe(true);
    expect(flagOn("refill", f({ rolloutPct: 0, allowList: ["m1"] }), { memberId: "m2" })).toBe(false);
  });

  it("percentage rollout is stable and close to the percentage", () => {
    let on = 0;
    for (let i = 0; i < 2000; i++) if (flagOn("clash_watch", f({ rolloutPct: 25 }), { memberId: `member-${i}` })) on++;
    expect(on / 2000).toBeGreaterThan(0.2);
    expect(on / 2000).toBeLessThan(0.3);
    expect(rolloutBucket("clash_watch", "member-7")).toBe(rolloutBucket("clash_watch", "member-7"));
    expect(flagOn("clash_watch", f({ rolloutPct: 25 }), {})).toBe(false);
  });

  it("defaults match the spec, and the resolved config never includes targeting", () => {
    const r = resolveFeatures(DEFAULT_CONTROLS, { memberId: "m1", appVersion: "1.1.0" });
    expect(r.clinic_qr.on).toBe(false);
    expect(r.fasting_mode.on).toBe(false);
    expect(r.pgx_checks.on).toBe(false);
    expect(r.pharmacy_check.on).toBe(false);
    expect(r.paywall_family_care.on).toBe(false);
    for (const k of ["refill", "clash_watch", "side_effect_diary", "doctor_card", "monthly_sweep", "home_widget", "weekly_voice_digest", "antibiotic_course", "malaria_nudge", "discharge_mode", "bp_sugar_log", "family_care"] as const) expect(r[k].on, k).toBe(true);
    expect(JSON.stringify(r)).not.toContain("allowList");
    expect(resolveFeatures(DEFAULT_CONTROLS, { appVersion: "1.0.4" }).family_care.on).toBe(false);
  });
});
