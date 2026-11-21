import { describe, expect, it } from "vitest";
import { evaluateRules, RULES, type RuleInput } from "../src/rules/engine.js";
import { splitIngredients, allergyTargets, normalizeIngredient } from "../src/rules/ingredients.js";
import { doseQuotes, findAgeLimit, findPregnancyStatements } from "../src/rules/leafletText.js";

const now = new Date("2026-11-21T12:00:00Z");
const adult = { id: "p1", displayName: "Mama", health: { ageBand: "18-64" as const, allergies: [] } };
const child = { id: "p2", displayName: "Tobi", health: { ageBand: "1-5" as const, allergies: [] } };
const para = { id: "k1", name: "Emzor Paracetamol Syrup", ingredients: ["Paracetamol"], nrn: "04-1234", expiryDate: new Date("2027-12-31") };
const coldFlu = { id: "k2", name: "Cold & Flu Syrup", ingredients: ["Paracetamol; Phenylephrine; Chlorphenamine"], nrn: "B4-6718", expiryDate: new Date("2027-06-30") };
const ids = (i: RuleInput) => evaluateRules({ now, ...i }).map((h) => h.ruleId);

describe("rules data", () => {
  it("every rule has text in both languages and is pending pharmacist review", () => {
    for (const r of RULES) {
      expect(r.text.en.length).toBeGreaterThan(10);
      expect(r.text.pcm.length).toBeGreaterThan(10);
      expect(r.reviewStatus).toBe("pending_pharmacist_review");
      expect(["red", "amber"]).toContain(r.severity);
      expect(r.inputs.length).toBeGreaterThan(0);
    }
  });
  it("no rule text says fake", () => {
    for (const r of RULES) expect(`${r.text.en} ${r.text.pcm}`.toLowerCase()).not.toContain("fake");
  });
  it("every red rule tells the user to talk to a pharmacist or doctor today", () => {
    for (const r of RULES.filter((x) => x.severity === "red")) expect(r.text.en).toMatch(/pharmacist or doctor today/);
  });
});

describe("ingredients", () => {
  it("splits combinations and maps synonyms", () => {
    expect(splitIngredients("Paracetamol; Pseudoephedrine Hydrochloride; Chlorphenamine Maleate")).toEqual(["paracetamol", "pseudoephedrine", "chlorphenamine"]);
    expect(splitIngredients(["Acetaminophen USP 325 mg"])).toEqual(["paracetamol"]);
    expect(splitIngredients("Co-trimoxazole")).toEqual(["sulfamethoxazole", "trimethoprim"]);
    expect(splitIngredients("Artemether/Lumefantrine")).toEqual(["artemether", "lumefantrine"]);
  });
  it("keeps salts that are the active ingredient", () => {
    expect(normalizeIngredient("Sodium Chloride")).toBe("sodium chloride");
    expect(normalizeIngredient("Diclofenac Sodium BP")).toBe("diclofenac");
  });
  it("resolves allergy classes", () => {
    expect(allergyTargets("Penicillin").className).toBe("penicillins");
    expect(allergyTargets("sulfa drugs").members).toContain("sulfadoxine");
    expect(allergyTargets("aspirin").className).toBeNull();
  });
});

describe("R1 duplicate ingredient", () => {
  it("fires for paracetamol in two packs for the same child", () => {
    const hits = evaluateRules({ now, person: child, pack: coldFlu, cabinet: [para], leafletText: "Children 1 to 5 years: 5 ml three times a day." });
    const r1 = hits.find((h) => h.ruleId === "R1_DUPLICATE_INGREDIENT");
    expect(r1?.severity).toBe("red");
    expect(r1?.data.ingredient).toBe("paracetamol");
    expect(r1?.text.en).toContain("Tobi");
    expect(r1?.text.pcm).toContain("pharmacist");
  });
  it("does not fire when ingredients differ", () => {
    const amox = { id: "k3", name: "Amoxil", ingredients: ["Amoxicillin trihydrate"], expiryDate: new Date("2027-01-01") };
    expect(ids({ person: adult, pack: amox, cabinet: [para] })).not.toContain("R1_DUPLICATE_INGREDIENT");
  });
  it("does not count the same pack twice", () => {
    expect(ids({ person: adult, pack: para, cabinet: [para] })).not.toContain("R1_DUPLICATE_INGREDIENT");
  });
  it("does not fire without a person", () => {
    expect(ids({ pack: coldFlu, cabinet: [para] })).not.toContain("R1_DUPLICATE_INGREDIENT");
  });
});

describe("R2 expired", () => {
  it("fires when expiry has passed", () => {
    expect(ids({ pack: { ...para, expiryDate: new Date("2026-10-31T23:59:59Z") } })).toContain("R2_EXPIRED");
  });
  it("does not fire when in date or unknown", () => {
    expect(ids({ pack: para })).not.toContain("R2_EXPIRED");
    expect(ids({ pack: { ...para, expiryDate: null } })).not.toContain("R2_EXPIRED");
  });
});

describe("R3 NAFDAC alert", () => {
  const alert = { id: "a1", title: "Public Alert No. 042/2026", nrns: ["A4-5555"], batches: [] as string[] };
  it("fires on NRN match when the alert lists no batches", () => {
    expect(ids({ pack: { ...para, nrn: "NAFDAC REG NO: A4 5555" }, alerts: [alert] })).toContain("R3_NAFDAC_ALERT");
  });
  it("needs the batch when the alert lists batches", () => {
    const withBatch = { ...alert, batches: ["BX-2201"] };
    expect(ids({ pack: { ...para, nrn: "A4-5555", batch: "bx2201" }, alerts: [withBatch] })).toContain("R3_NAFDAC_ALERT");
    expect(ids({ pack: { ...para, nrn: "A4-5555", batch: "ZZ9" }, alerts: [withBatch] })).not.toContain("R3_NAFDAC_ALERT");
  });
  it("does not fire for a different NRN", () => {
    expect(ids({ pack: para, alerts: [alert] })).not.toContain("R3_NAFDAC_ALERT");
  });
});

describe("R4 allergy", () => {
  const amoxiclav = { id: "k4", name: "Augmentin", ingredients: ["Amoxicillin; Clavulanic Acid"], expiryDate: new Date("2027-01-01") };
  const sp = { id: "k5", name: "Fansidar", ingredients: ["Sulfadoxine; Pyrimethamine"], expiryDate: new Date("2027-01-01") };
  it("fires for a penicillin allergy and amoxicillin", () => {
    const p = { ...adult, health: { ...adult.health, allergies: ["penicillin"] } };
    expect(ids({ person: p, pack: amoxiclav })).toContain("R4_ALLERGY");
  });
  it("fires for a sulfa allergy and SP", () => {
    const p = { ...adult, health: { ...adult.health, allergies: ["Sulfa drugs"] } };
    expect(ids({ person: p, pack: sp })).toContain("R4_ALLERGY");
  });
  it("fires for a direct ingredient allergy", () => {
    const p = { ...adult, health: { ...adult.health, allergies: ["paracetamol"] } };
    expect(ids({ person: p, pack: para })).toContain("R4_ALLERGY");
  });
  it("does not fire for unrelated allergies", () => {
    const p = { ...adult, health: { ...adult.health, allergies: ["penicillin"] } };
    expect(ids({ person: p, pack: sp })).not.toContain("R4_ALLERGY");
  });
});

describe("R5 age", () => {
  const leaflet = "Posology. Adults: 1 tablet twice daily. This medicine is not recommended for children under 12 years.";
  it("fires red when the text clearly excludes the band", () => {
    expect(ids({ person: child, pack: para, leafletText: leaflet })).toContain("R5_AGE_NOT_FOR_BAND");
  });
  it("is amber when the band straddles the limit", () => {
    const teen = { ...child, health: { ageBand: "6-11" as const } };
    const h = ids({ person: teen, pack: para, leafletText: "Do not give to children under 8 years." });
    expect(h).toContain("R5B_AGE_UNCLEAR_CHILD");
    expect(h).not.toContain("R5_AGE_NOT_FOR_BAND");
  });
  it("is amber for a child when there is no leaflet", () => {
    expect(ids({ person: child, pack: para, leafletText: null })).toContain("R5B_AGE_UNCLEAR_CHILD");
  });
  it("does not fire for a child when the leaflet gives child dosing", () => {
    expect(ids({ person: child, pack: para, leafletText: "Children 1 to 5 years: 5 ml three times daily." })).toEqual([]);
  });
  it("does not fire for adults", () => {
    expect(ids({ person: adult, pack: para, leafletText: leaflet })).toEqual([]);
  });
  it("parses month limits", () => {
    expect(findAgeLimit("Contraindicated in infants under 6 months.")?.minAgeYears).toBe(0.5);
  });
});

describe("R6 pregnancy and breastfeeding", () => {
  const pregnant = { ...adult, health: { ...adult.health, pregnant: true } };
  it("fires red on a clear contraindication", () => {
    const t = "Pregnancy: Artemether must not be used during the first trimester of pregnancy.";
    expect(ids({ person: pregnant, pack: para, leafletText: t })).toContain("R6_PREGNANCY_CONTRAINDICATED");
  });
  it("fires amber on a warning", () => {
    const t = "Use in pregnancy: use only if clearly needed and the benefit outweighs the risk.";
    expect(ids({ person: pregnant, pack: para, leafletText: t })).toContain("R6B_PREGNANCY_WARNING");
  });
  it("skips when the text is not clear or is reassuring", () => {
    expect(ids({ person: pregnant, pack: para, leafletText: "Paracetamol is not contraindicated in pregnancy." })).toEqual([]);
    expect(ids({ person: pregnant, pack: para, leafletText: "Store below 30C." })).toEqual([]);
  });
  it("covers breastfeeding separately", () => {
    const bf = { ...adult, health: { ...adult.health, breastfeeding: true } };
    const t = "Do not use while breast-feeding.";
    expect(ids({ person: bf, pack: para, leafletText: t })).toContain("R6_PREGNANCY_CONTRAINDICATED");
    expect(ids({ person: pregnant, pack: para, leafletText: t })).toEqual([]);
  });
  it("finds statements", () => {
    expect(findPregnancyStatements("Contraindicated in pregnancy and lactation.")).toHaveLength(2);
  });
});

describe("dose quotes", () => {
  it("returns verbatim dose sentences only", () => {
    const t = "Description. White tablet. Posology and method of administration. Adults: take 2 tablets every 6 hours. Do not exceed 8 tablets in 24 hours. Storage: keep dry.";
    const q = doseQuotes(t);
    expect(q).toContain("Adults: take 2 tablets every 6 hours.");
    expect(q.every((s) => t.includes(s))).toBe(true);
  });
});
