import { describe, expect, it } from "vitest";
import { nameSimilarity, normalizeBatch, normalizeNrn, sameNrn, strengthTokens } from "../src/lib/nrn.js";
import { isExpired, parsePackDate } from "../src/lib/dates.js";
import { decideVerdict } from "../src/lib/verdict.js";

describe("normalizeNrn", () => {
  it.each([
    ["A4-1234", "A4-1234"],
    ["NAFDAC REG. NO: A4-1234", "A4-1234"],
    ["Nafdac No. a4 1234", "A4-1234"],
    ["A4/1234", "A4-1234"],
    ["A4–1234", "A4-1234"],
    ["04-5678", "04-5678"],
    ["NRN: B4-4561", "B4-4561"],
    ["A11-100263", "A11-100263"],
    ["A4-1O34", "A4-1034"],
  ])("%s -> %s", (input, out) => {
    expect(normalizeNrn(input)).toBe(out);
  });
  it("returns null when there is no NRN", () => {
    expect(normalizeNrn("Paracetamol 500mg")).toBeNull();
    expect(normalizeNrn("")).toBeNull();
    expect(normalizeNrn(undefined)).toBeNull();
  });
  it("compares", () => {
    expect(sameNrn("a4 1234", "A4-1234")).toBe(true);
    expect(sameNrn("A4-1234", "A4-1235")).toBe(false);
  });
});

describe("batch and names", () => {
  it("normalises batches", () => {
    expect(normalizeBatch("Batch No: BX-2201")).toBe("BX2201");
    expect(normalizeBatch("lot bx 2201")).toBe("BX2201");
  });
  it("scores similar names high", () => {
    expect(nameSimilarity("Emzor Paracetamol Tablets", "EMZOR PARACETAMOL")).toBeGreaterThan(0.9);
    expect(nameSimilarity("Amoxil", "Coartem")).toBeLessThan(0.4);
  });
  it("reads strengths", () => {
    expect(strengthTokens("125 mg/5 mL; 2.5mg")).toEqual(["125mg", "5ml", "2.5mg"]);
  });
});

describe("parsePackDate", () => {
  const iso = (s: string) => parsePackDate(s)?.date.toISOString().slice(0, 10);
  it.each([
    ["EXP 12/2026", "2026-12-31"],
    ["Exp: 2026-12", "2026-12-31"],
    ["EXP. DEC 2026", "2026-12-31"],
    ["DEC.26", "2026-12-31"],
    ["12/26", "2026-12-31"],
    ["31/12/2026", "2026-12-31"],
    ["05-03-2027", "2027-03-05"],
    ["2027/03/05", "2027-03-05"],
    ["MFG: 03 JAN 2025", "2025-01-03"],
    ["02/2028", "2028-02-29"],
  ])("%s -> %s", (input, out) => {
    expect(iso(input)).toBe(out);
  });
  it("marks month precision", () => {
    expect(parsePackDate("EXP 12/2026")?.precision).toBe("month");
    expect(parsePackDate("31/12/2026")?.precision).toBe("day");
  });
  it("rejects junk", () => {
    expect(parsePackDate("no date here")).toBeNull();
    expect(parsePackDate("13/2026")).toBeNull();
    expect(parsePackDate("31/02/2026")).toBeNull();
  });
  it("expiry compares against now", () => {
    const now = new Date("2026-11-21T00:00:00Z");
    expect(isExpired(parsePackDate("10/2026")!.date, now)).toBe(true);
    expect(isExpired(parsePackDate("11/2026")!.date, now)).toBe(false);
  });
});

describe("decideVerdict", () => {
  const now = new Date("2026-11-21T00:00:00Z");
  const product = { nrn: "A4-1234", name: "Emzor Paracetamol", status: "Active", expiryDate: new Date("2029-01-01") };
  it("green when registered, in date, no hits", () => {
    expect(decideVerdict({ nrnRead: true, product, packExpiry: new Date("2027-01-01"), hits: [], now }).verdict).toBe("green");
  });
  it("amber when not found, never says fake", () => {
    const v = decideVerdict({ nrnRead: true, product: null, packExpiry: new Date("2027-01-01"), hits: [], now });
    expect(v.verdict).toBe("amber");
    expect(JSON.stringify(v).toLowerCase()).not.toContain("fake");
  });
  it("amber when unreadable", () => {
    expect(decideVerdict({ nrnRead: false, product: null, packExpiry: null, hits: [], now }).verdict).toBe("amber");
  });
  it("red beats everything", () => {
    const hit = { ruleId: "R2_EXPIRED", severity: "red" as const, text: { en: "x", pcm: "y" }, data: {} };
    const v = decideVerdict({ nrnRead: true, product: null, packExpiry: new Date("2025-01-01"), hits: [hit], now });
    expect(v.verdict).toBe("red");
    expect(v.reasons[0]!.severity).toBe("red");
  });
});

import { adminEmailFromClaims } from "../src/auth.js";
describe("admin email from Entra claims", () => {
  it("handles plain, live.com and guest UPN forms", () => {
    expect(adminEmailFromClaims({ email: "owner.person@example.org" })).toBe("owner.person@example.org");
    expect(adminEmailFromClaims({ preferred_username: "live.com#owner.person@example.org" })).toBe("owner.person@example.org");
    expect(adminEmailFromClaims({ upn: "owner.person_example.org#EXT#@exampletenant.onmicrosoft.com" })).toBe("owner.person@example.org");
    expect(adminEmailFromClaims({})).toBeNull();
  });
});
