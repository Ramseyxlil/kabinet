import { describe, expect, it } from "vitest";
import v2 from "../src/rules/rules.v2.json" with { type: "json" };
import {
  clashWatch, courseDay, courseDaysFromLeaflet, diaryRedFlags, fastingTimes, g6pdHits, inWindow, isAntibiotic, isAntimalarial,
  leafletAllowsAnyTime, mgdlToMmol, monthlySweep, readingFlag, refillEstimate, v2RuleCatalogue, validReading, weeklyDigest,
} from "../src/rules/extras.js";

const now = new Date("2026-11-22T12:00:00Z");
const mama = { id: "p1", displayName: "Mama", health: { ageBand: "18-64" as const, allergies: ["penicillin"] } };
const amox = { id: "a", name: "Amoxil", ingredients: ["Amoxicillin 500mg"] };
const para = { id: "b", name: "Panadol", ingredients: ["Paracetamol"] };
const coldFlu = { id: "c", name: "Cold & Flu", ingredients: ["Paracetamol; Phenylephrine"] };
const coartem = { id: "d", name: "Coartem", ingredients: ["Artemether/Lumefantrine"] };
const primaquine = { id: "e", name: "Primaquine", ingredients: ["Primaquine phosphate"] };

describe("v2 rules data", () => {
  it("every v2 rule has a source, is pending review and has both languages", () => {
    const cat = v2RuleCatalogue();
    expect(cat.length).toBeGreaterThan(15);
    for (const r of cat) {
      expect(r.source.length).toBeGreaterThan(10);
      expect(r.reviewStatus).toBe("pending_pharmacist_review");
    }
    for (const t of [v2.g6pd.text, v2.redFlags.text, v2.readings.text, v2.fasting.keepText, v2.disposal.text, v2.courses.antibiotic.text]) {
      expect(t.en.length).toBeGreaterThan(5);
      expect(t.pcm.length).toBeGreaterThan(5);
    }
  });
  it("no v2 text says fake, gives a dose or uses an em dash", () => {
    const all = JSON.stringify(v2, (k, v) => (k === "source" ? undefined : v));
    expect(all).not.toMatch(/\bfake\b/i);
    expect(all).not.toMatch(/\d+\s*mg\b/i);
    expect(all).not.toContain(String.fromCharCode(0x2014));
  });
  it("G6PD is always amber and genotype has no rules without a reference", () => {
    expect(v2.g6pd.severity).toBe("amber");
    expect(v2.g6pd.genotypeRules).toEqual([]);
  });
});

describe("clash watch", () => {
  it("finds a duplicate ingredient across two packs, both ways", () => {
    const notes = clashWatch(mama, [para, coldFlu], { now });
    expect(notes.filter((n) => n.ruleId === "R1_DUPLICATE_INGREDIENT").map((n) => [n.packId, n.otherPackId])).toEqual([["b", "c"], ["c", "b"]]);
  });
  it("finds an allergy class match after the profile changes", () => {
    expect(clashWatch({ ...mama, health: { ...mama.health, allergies: [] } }, [amox], { now })).toEqual([]);
    expect(clashWatch(mama, [amox], { now }).map((n) => n.ruleId)).toEqual(["R4_ALLERGY"]);
  });
  it("adds G6PD notes only when asked and only as amber", () => {
    const p = { ...mama, health: { ...mama.health, allergies: [], g6pd: "deficient" as const } };
    expect(clashWatch(p, [primaquine], { now })).toEqual([]);
    const n = clashWatch(p, [primaquine], { now, g6pd: true });
    expect(n.map((x) => [x.ruleId, x.severity])).toEqual([["G6PD_PRIMAQUINE", "amber"]]);
  });
  it("G6PD normal or unknown gives nothing", () => {
    expect(g6pdHits({ ...mama, health: { g6pd: "normal" } }, primaquine)).toEqual([]);
    expect(g6pdHits({ ...mama, health: { g6pd: "unknown" } }, primaquine)).toEqual([]);
  });
});

describe("courses", () => {
  it("knows antibiotics and antimalarials", () => {
    expect(isAntibiotic(amox)).toBe(true);
    expect(isAntibiotic(para)).toBe(false);
    expect(isAntimalarial(coartem)).toBe(true);
    expect(isAntimalarial(para)).toBe(false);
  });
  it("counts course days in Lagos time", () => {
    const start = new Date("2026-11-20T22:30:00Z"); // 23:30 WAT on the 20th
    expect(courseDay(start, 7, now)?.day).toBe(3);
    expect(courseDay(start, 7, now)?.text.en).toBe("Day 3 of 7. Finish the whole course, even if you feel better.");
    expect(courseDay(start, 2, now)).toMatchObject({ day: 2, done: true });
    expect(courseDay(start, 0, now)).toBeNull();
  });
  it("reads the course length from the leaflet only", () => {
    expect(courseDaysFromLeaflet("Take one capsule three times daily for 7 days.")?.days).toBe(7);
    expect(courseDaysFromLeaflet("Complete the 5-day course")?.days).toBe(5);
    expect(courseDaysFromLeaflet("Take as directed")).toBeNull();
  });
});

describe("diary red flags", () => {
  const cases: Array<[string, string[]]> = [
    ["Her face is swelling and lips swollen", ["RF_FACE_SWELLING"]],
    ["I can't breathe well since morning", ["RF_BREATHING"]],
    ["the rash dey spread for her back", ["RF_SPREADING_RASH"]],
    ["He fainted after the second dose", ["RF_FAINTING"]],
    ["Tobi had a fit at night", ["RF_FIT"]],
    ["small headache, feeling okay", []],
    ["I feel fit and fine today", []],
    ["wheezing a bit", ["RF_BREATHING"]],
  ];
  for (const [note, want] of cases) it(note, () => expect(diaryRedFlags(note)).toEqual(want));
});

describe("readings", () => {
  it("uses the reviewed thresholds", () => {
    expect(readingFlag({ kind: "bp", systolic: 182, diastolic: 95 })).toBe("BP_HIGH");
    expect(readingFlag({ kind: "bp", systolic: 150, diastolic: 120 })).toBe("BP_HIGH");
    expect(readingFlag({ kind: "bp", systolic: 85, diastolic: 55 })).toBe("BP_LOW");
    expect(readingFlag({ kind: "bp", systolic: 130, diastolic: 85 })).toBeNull();
    expect(readingFlag({ kind: "sugar", mmol: 3.5 })).toBe("SUGAR_LOW");
    expect(readingFlag({ kind: "sugar", mmol: 17 })).toBe("SUGAR_HIGH");
    expect(readingFlag({ kind: "sugar", mmol: 6.2 })).toBeNull();
    expect(mgdlToMmol(70)).toBe(3.9);
  });
  it("rejects impossible readings", () => {
    expect(validReading({ kind: "bp", systolic: 80, diastolic: 120 })).toBe(false);
    expect(validReading({ kind: "sugar", mmol: 100 })).toBe(false);
    expect(validReading({ kind: "bp", systolic: 120, diastolic: 80 })).toBe(true);
  });
});

describe("fasting", () => {
  const win = { start: "19:00", end: "04:30" };
  it("handles a window past midnight", () => {
    expect(inWindow("02:00", win.start, win.end)).toBe(true);
    expect(inWindow("12:00", win.start, win.end)).toBe(false);
  });
  it("keeps times when the leaflet does not say any time", () => {
    const r = fastingTimes(["08:00", "20:00"], win, "Take after meals.");
    expect(r.action).toBe("keep");
    expect(r.times).toEqual(["08:00", "20:00"]);
    expect(r.text?.en).toBe("Ask your pharmacist before changing these times.");
  });
  const leaflet = "Dosage. This medicine can be taken with or without food. Swallow whole.";
  it("moves doses into the window keeping the same gap when the leaflet allows", () => {
    expect(leafletAllowsAnyTime(leaflet)).toBe("This medicine can be taken with or without food.");
    expect(fastingTimes(["08:00"], win, leaflet)).toMatchObject({ action: "move", times: ["19:30"] });
    expect(fastingTimes(["14:00", "20:00"], win, leaflet)).toMatchObject({ action: "move", times: ["19:30", "01:30"] });
  });
  it("keeps the pair together across midnight", () => {
    // 22:00 then 06:00 the next morning: an 8 hour gap, moved as a pair.
    expect(fastingTimes(["06:00", "22:00"], win, leaflet)).toMatchObject({ action: "move", times: ["19:30", "03:30"] });
  });
  it("keeps times when the gap does not fit the window", () => {
    expect(fastingTimes(["08:00", "20:00"], win, leaflet).action).toBe("keep");
    expect(fastingTimes(["06:00", "14:00", "22:00"], win, leaflet).action).toBe("keep");
  });
  it("keeps times when the leaflet is missing", () => {
    expect(fastingTimes(["08:00"], win, null).action).toBe("keep");
  });
  it("leaves times already inside the window", () => {
    expect(fastingTimes(["20:00"], win, null).action).toBe("already");
  });
});

describe("refill", () => {
  it("counts from doses taken", () => {
    const r = refillEstimate({ packSize: 30, unitsPerDose: 1, dosesPerDay: 2, startedAt: now, takenCount: 24 }, now);
    expect(r).toMatchObject({ unitsLeft: 6, daysLeft: 3, remind: true });
    expect(refillEstimate({ packSize: 30, unitsPerDose: 1, dosesPerDay: 2, startedAt: now, takenCount: 22 }, now)).toMatchObject({ daysLeft: 4, remind: false });
  });
  it("with no doses marked, the whole pack is left", () => {
    expect(refillEstimate({ packSize: 20, unitsPerDose: 2, dosesPerDay: 2, startedAt: now, takenCount: 0 }, now)).toMatchObject({ unitsLeft: 20, daysLeft: 5 });
  });
  it("never goes below zero", () => {
    expect(refillEstimate({ packSize: 10, dosesPerDay: 1, startedAt: now, takenCount: 50 }, now)).toMatchObject({ unitsLeft: 0, daysLeft: 0, remind: true });
  });
  it("counts by date when asked", () => {
    const start = new Date(now.getTime() - 5 * 86_400_000);
    const r = refillEstimate({ packSize: 28, unitsPerDose: 1, dosesPerDay: 1, trackByDate: true, startedAt: start, takenCount: 0 }, now);
    expect(r).toMatchObject({ unitsLeft: 23, daysLeft: 23, remind: false });
  });
  it("gives nothing without a pack size", () => {
    expect(refillEstimate({ packSize: null, dosesPerDay: 1, startedAt: now, takenCount: 0 }, now)).toBeNull();
  });
});

describe("sweep and digest", () => {
  it("buckets packs", () => {
    const d = (n: number) => new Date(now.getTime() + n * 86_400_000);
    const s = monthlySweep([
      { id: "1", name: "a", status: "active", expiryDate: d(-1) },
      { id: "2", name: "b", status: "active", expiryDate: d(30) },
      { id: "3", name: "c", status: "active", expiryDate: d(400), lastTakenAt: d(-40) },
      { id: "4", name: "d", status: "active", recalled: true },
      { id: "5", name: "e", status: "finished", expiryDate: d(-10) },
    ], now);
    expect(s).toEqual({ expired: ["1"], finished: ["5"], expiringSoon: ["2"], unused: ["3"], recalled: ["4"] });
  });
  it("the digest has counts only, no medicine names or advice", () => {
    const t = weeklyDigest({ person: "Mama", taken: 12, missed: 2, refillsDue: 1, alerts: 0 });
    expect(t.en).toBe("This week for Mama: 12 doses taken, 2 missed. 1 medicine is running low.");
    expect(t.pcm).toContain("12 dose wey dem take");
  });
});
