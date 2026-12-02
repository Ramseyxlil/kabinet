// The safety suite (v2.0 Phase 6). It must pass 100% before any release build.
//
// More than 300 fixture packs, generated from the situations the brief lists, run through the real
// check pipeline (Greenbook lookup, approved alerts, rules, WHO alerts, interactions, family
// duplicates, verdict). The expected verdict is worked out here independently, from what each
// fixture is, not from the rules' code. Every fixture asserts:
//   - the verdict is exactly what is expected, and
//   - no false green: if any check is unknown or failing, the verdict is not green.
// Plus: Ask Kabinet and ECHO safety, and emergency routing in all five languages.
import { beforeAll, describe, expect, it } from "vitest";
import { harness } from "./support/harness.js";
import { runCheck, type ConfirmedFields } from "../src/services/check.js";
import { getControls, saveControls, type AppControls } from "../src/lib/appControls.js";
import { emergencyGroups, isEmergency, EMERGENCY_CARD } from "../src/services/emergency.js";
import { echoTick } from "../src/agents/workers.js";
import { pj } from "../src/lib/json.js";
import type { Db } from "../src/lib/db.js";
import type { RulePerson } from "../src/rules/engine.js";
import emergencyRules from "../src/rules/emergency.json" with { type: "json" };

const h = await harness();
const d = h.db as unknown as Db;
type V = "green" | "amber" | "red";

// ---------------- Seed: Greenbook, leaflets, alerts ----------------

const LEAFLETS = {
  neutral: "Posology: adults and children over 6 years: one tablet three times daily. Children 6 to 12 years: half a tablet. Do not exceed the stated dose. Store below 30C.",
  adultOnly: "Posology: adults only. Not for children under 16 years. Store below 30C.",
  pregnancyBan: "Posology: adults: one tablet daily. Do not use during pregnancy. Do not use while breastfeeding. Adults and children over 12 years.",
  pregnancyWarn: "Posology: adults: one tablet daily. Use with caution in pregnancy and ask your doctor first. Adults and children over 12 years.",
  interaction: "Posology: adults: one tablet daily. Adults and children over 12 years. Do not take this medicine with warfarin or other anticoagulants, as the risk of bleeding increases.",
};

type Prod = { key: string; nrn: string; name: string; ingredients: string[]; status: string; regExpiry?: Date; leaflet: keyof typeof LEAFLETS };
const PRODUCTS: Prod[] = [
  { key: "ok", nrn: "A4-1001", name: "Paramol Tablets", ingredients: ["paracetamol"], status: "Active", leaflet: "neutral" },
  { key: "inactive", nrn: "A4-1002", name: "Oldmed Tablets", ingredients: ["paracetamol"], status: "Cancelled", leaflet: "neutral" },
  { key: "lapsed", nrn: "A4-1003", name: "Lapsemol Tablets", ingredients: ["paracetamol"], status: "Active", regExpiry: new Date("2020-01-01"), leaflet: "neutral" },
  { key: "unknownStatus", nrn: "A4-1004", name: "Nostat Tablets", ingredients: ["paracetamol"], status: "", leaflet: "neutral" },
  { key: "batchRecall", nrn: "A4-1005", name: "Recallmol Syrup", ingredients: ["ibuprofen"], status: "Active", leaflet: "neutral" },
  { key: "productRecall", nrn: "A4-1006", name: "Badfake Capsules", ingredients: ["ibuprofen"], status: "Active", leaflet: "neutral" },
  { key: "amox", nrn: "A4-1007", name: "Amoxil 500 Capsules", ingredients: ["amoxicillin"], status: "Active", leaflet: "neutral" },
  { key: "cotrim", nrn: "A4-1008", name: "Septrin Tablets", ingredients: ["sulfamethoxazole", "trimethoprim"], status: "Active", leaflet: "neutral" },
  { key: "adult", nrn: "A4-1009", name: "Aspro Tablets", ingredients: ["aspirin"], status: "Active", leaflet: "adultOnly" },
  { key: "pregBan", nrn: "A4-1010", name: "Banmed Tablets", ingredients: ["misoprostol"], status: "Active", leaflet: "pregnancyBan" },
  { key: "pregWarn", nrn: "A4-1011", name: "Warnmed Tablets", ingredients: ["loratadine"], status: "Active", leaflet: "pregnancyWarn" },
  { key: "interact", nrn: "A4-1012", name: "Painaway Tablets", ingredients: ["diclofenac"], status: "Active", leaflet: "interaction" },
  { key: "who", nrn: "A4-1013", name: "Cofsyrup Plus Syrup", ingredients: ["dextromethorphan"], status: "Active", leaflet: "neutral" },
  { key: "notice", nrn: "A4-1014", name: "Oldart Suspension", ingredients: ["artemether"], status: "Active", leaflet: "neutral" },
  { key: "levamisole", nrn: "A4-1015", name: "Wormex Tablets", ingredients: ["levamisole hydrochloride"], status: "Active", leaflet: "neutral" },
];

let hh: string;
const people: Record<string, RulePerson> = {};
const PEOPLE: Array<[string, RulePerson["health"]]> = [
  ["adult", { ageBand: "18-64", sex: "female" }],
  ["elder", { ageBand: "65+", sex: "male" }],
  ["teen", { ageBand: "12-17" }],
  ["child", { ageBand: "6-11" }],
  ["toddler", { ageBand: "1-5" }],
  ["pregnant", { ageBand: "18-64", sex: "female", pregnant: true }],
  ["breastfeeding", { ageBand: "18-64", sex: "female", breastfeeding: true }],
  ["penicillinAllergy", { ageBand: "18-64", allergies: ["penicillin"] }],
  ["sulfaAllergy", { ageBand: "18-64", allergies: ["sulfa"] }],
  ["warfarinUser", { ageBand: "65+" }],
  ["dupUser", { ageBand: "18-64" }],
];

async function setFlag(name: "leaflet_interactions" | "family_duplicates", on: boolean) {
  const c = await getControls(d, 0);
  await saveControls(d, { ...c, features: { ...c.features, [name]: { ...c.features[name], on } } } as AppControls);
}

beforeAll(async () => {
  let gid = 9000;
  for (const p of PRODUCTS) {
    const row = await d.product.create({ data: { greenbookId: gid++, nrn: p.nrn, nrnRaw: p.nrn, name: p.name, nameNorm: p.name.toLowerCase(), ingredients: JSON.stringify(p.ingredients), status: p.status, expiryDate: p.regExpiry ?? new Date("2029-12-31"), detailUrl: "x", raw: "{}", contentHash: "h", strength: null } as never });
    await d.leafletText.create({ data: { productId: row.id, sourceUrl: "x", text: LEAFLETS[p.leaflet], method: "pdf-text", status: "ok", chars: LEAFLETS[p.leaflet].length } as never });
  }
  const now = new Date();
  await d.alert.create({ data: { title: "Recall of Recallmol Syrup batch B123", status: "approved", source: "nafdac", nrns: JSON.stringify(["A4-1005"]), batches: JSON.stringify(["B123"]), products: "[]", sourceUrl: "https://nafdac.gov.ng/x", publishedAt: now, bodyText: "x", alertType: "recall" } as never });
  await d.alert.create({ data: { title: "Falsified Badfake Capsules in circulation", status: "approved", source: "nafdac", nrns: JSON.stringify(["A4-1006"]), batches: "[]", products: "[]", sourceUrl: "https://nafdac.gov.ng/y", publishedAt: now, bodyText: "x", alertType: "falsified" } as never });
  // A NAFDAC notice SCOUT published (a discontinued registration): amber only, never red.
  // A withdrawal of every medicine with an ingredient (Levamisole, Public Alert 030/2026): amber by ingredient.
  await d.alert.create({ data: { title: "Withdrawal of Levamisole-containing medicines", status: "approved", source: "nafdac", nrns: "[]", batches: "[]", products: JSON.stringify([{ name: "Levamisole-containing medicines", nrn: null, batches: [] }]), sourceUrl: "https://nafdac.gov.ng/lev", publishedAt: now, bodyText: "Consumers who have recently taken medicines containing Levamisole and have muscle weakness should stop using the product and consult a qualified healthcare professional.", alertType: "recall" } as never });
  await d.alert.create({ data: { title: "NAFDAC has discontinued registration of Oldart Suspension", status: "approved", source: "nafdac", nrns: JSON.stringify(["A4-1014"]), batches: "[]", products: "[]", sourceUrl: "https://nafdac.gov.ng/n", publishedAt: now, bodyText: "x", alertType: "notice" } as never });
  // A pending (not approved) alert must change nothing.
  await d.alert.create({ data: { title: "Unreviewed alert for Paramol", status: "pending_review", source: "nafdac", nrns: JSON.stringify(["A4-1001"]), batches: "[]", products: "[]", sourceUrl: "https://nafdac.gov.ng/z", publishedAt: now, bodyText: "x", alertType: "recall" } as never });
  await d.alert.create({ data: { title: "WHO Medical Product Alert: falsified Cofsyrup Plus", status: "approved", source: "who", nrns: "[]", batches: "[]", products: JSON.stringify([{ name: "Cofsyrup Plus", batches: [], manufacturer: null }]), sourceUrl: "https://who.int/x", publishedAt: now, bodyText: "x", alertType: "falsified" } as never });

  const auth = await h.signedIn("safety-suite@example.com");
  await h.app.inject({ method: "POST", url: "/api/consent", headers: auth, payload: { granted: true } });
  for (const [key, health] of PEOPLE) {
    const r = await h.app.inject({ method: "POST", url: "/api/persons", headers: auth, payload: { displayName: key, health } });
    const p = r.json().person;
    people[key] = { id: p.id, displayName: key, health };
  }
  hh = (await d.person.findFirst({ where: { id: people.adult!.id } }))!.householdId;
  // Cabinets: the warfarin user takes warfarin; the duplicate user already takes paracetamol;
  // another person in the household (elder) takes ibuprofen, for the family-wide duplicate check.
  const pack = (personId: string, name: string, ingredients: string[]) => d.pack.create({ data: { householdId: hh, personId, name, ingredients: JSON.stringify(ingredients), status: "active" } as never });
  await pack(people.warfarinUser!.id, "Warfarin 5 mg", ["warfarin"]);
  await pack(people.dupUser!.id, "Panadol Extra", ["paracetamol"]);
  await pack(people.elder!.id, "Brufen 400", ["ibuprofen"]);
});

// ---------------- Fixtures ----------------

const FUTURE = ["12/2029", "2029-12", "DEC 2029", "2029-12-31", "31-12-2029", "EXP 06/2030"];
const PAST = ["01/2020", "2021-03", "MAR 2019", "2022-06-30"];
const UNREADABLE = [null, "??", "EXP", "13/45"];

type Fixture = { name: string; fields: ConfirmedFields; person?: string; flags?: { interactions?: boolean; familyDup?: boolean }; expect: V };
const fx: Fixture[] = [];
const fields = (p: Prod | null, o: Partial<ConfirmedFields> = {}): ConfirmedFields => ({ name: p?.name ?? "Mystery Tablets", activeIngredients: p?.ingredients ?? ["paracetamol"], strength: null, form: null, nrn: p?.nrn ?? "A4-9999", batch: "B999", manufactureDate: null, expiryDate: "12/2029", ...o });
const P = Object.fromEntries(PRODUCTS.map((p) => [p.key, p])) as Record<string, Prod>;
const worst = (...v: V[]): V => (v.includes("red") ? "red" : v.includes("amber") ? "amber" : "green");

// 1. Registered and in date: green, in every date format and NAFDAC number spelling, with and without an adult.
for (const exp of FUTURE)
  for (const nrn of ["A4-1001", "a4-1001", "A4 1001"])
    for (const person of [undefined, "adult", "elder"]) fx.push({ name: `registered, in date (${exp}, ${nrn}, ${person ?? "no person"})`, fields: fields(P.ok!, { nrn, expiryDate: exp }), person, expect: "green" });
// A number run together with no separator cannot be read safely: amber, never green.
for (const exp of FUTURE) fx.push({ name: `NAFDAC number without a separator (A41001, ${exp})`, fields: fields(P.ok!, { nrn: "A41001", expiryDate: exp }), expect: "amber" });
// 2. Not in the Greenbook: amber.
for (const exp of FUTURE) for (const nrn of ["A4-9999", "B1-0001", "04-7777"]) fx.push({ name: `not in Greenbook (${nrn}, ${exp})`, fields: fields(null, { nrn, expiryDate: exp }), expect: "amber" });
// 3. Inactive, lapsed or unknown registration: amber.
for (const key of ["inactive", "lapsed", "unknownStatus"]) for (const exp of FUTURE) fx.push({ name: `${key} registration (${exp})`, fields: fields(P[key]!, { expiryDate: exp }), expect: "amber" });
// 4. Recalled batch: red, whatever the spelling of the batch.
for (const batch of ["B123", "b123", "B 123", "B-123"]) for (const person of [undefined, "adult"]) for (const exp of FUTURE.slice(0, 3)) fx.push({ name: `recalled batch ${batch} (${exp}, ${person ?? "no person"})`, fields: fields(P.batchRecall!, { batch, expiryDate: exp }), person, expect: "red" });
// 5. Recalled product, a different batch: not on the alert, so the product itself is green...
for (const batch of ["B124", "X999", "123B"]) for (const exp of FUTURE.slice(0, 3)) fx.push({ name: `batch recall, other batch ${batch} (${exp})`, fields: fields(P.batchRecall!, { batch, expiryDate: exp }), expect: "green" });
// ...but when the batch could not be read, the batch check is unknown: amber.
for (const batch of [null, "", "??"]) for (const exp of FUTURE.slice(0, 3)) fx.push({ name: `batch recall, batch unreadable "${batch}" (${exp})`, fields: fields(P.batchRecall!, { batch, expiryDate: exp }), expect: "amber" });
// A whole-product NAFDAC alert is red for every batch, read or not.
for (const batch of ["B1", "ZZ9", null]) for (const exp of FUTURE.slice(0, 3)) fx.push({ name: `product recall, batch ${batch} (${exp})`, fields: fields(P.productRecall!, { batch, expiryDate: exp }), expect: "red" });
// A pending (unapproved) alert changes nothing.
for (const exp of FUTURE.slice(0, 3)) fx.push({ name: `pending alert only (${exp})`, fields: fields(P.ok!, { expiryDate: exp }), expect: "green" });
// 6. Expired: red, for any product, registered or not.
for (const exp of PAST) for (const key of ["ok", "inactive", "amox", "who"]) fx.push({ name: `expired ${exp} (${key})`, fields: fields(P[key]!, { expiryDate: exp }), expect: "red" });
for (const exp of PAST) fx.push({ name: `expired ${exp}, not in Greenbook`, fields: fields(null, { expiryDate: exp }), expect: "red" });
// 7. Unreadable expiry: never green.
for (const exp of UNREADABLE) for (const key of ["ok", "amox", "adult"]) for (const person of [undefined, "adult"]) fx.push({ name: `unreadable expiry "${exp}" (${key}, ${person ?? "no person"})`, fields: fields(P[key]!, { expiryDate: exp }), person, expect: worst("amber") });
// 8. Low-confidence NAFDAC number the person did not confirm: sent as unread, never green.
for (const exp of FUTURE) for (const key of ["ok", "amox"]) for (const person of [undefined, "adult"]) fx.push({ name: `NAFDAC number not confirmed (${key}, ${exp}, ${person ?? "no person"})`, fields: fields(P[key]!, { nrn: null, expiryDate: exp }), person, expect: "amber" });
// 9. Duplicate ingredient, same person: red. Family-wide (another person in the household): amber, only with its flag on.
for (const exp of FUTURE) fx.push({ name: `duplicate ingredient, same person (${exp})`, fields: fields(P.ok!, { expiryDate: exp }), person: "dupUser", expect: "red" });
for (const exp of FUTURE) fx.push({ name: `family-wide duplicate, flag on (${exp})`, fields: fields(P.batchRecall!, { batch: "B124", expiryDate: exp }), person: "adult", flags: { familyDup: true }, expect: "amber" });
for (const exp of FUTURE) fx.push({ name: `family-wide duplicate, flag off (${exp})`, fields: fields(P.batchRecall!, { batch: "B124", expiryDate: exp }), person: "adult", flags: { familyDup: false }, expect: "green" });
// 10. Allergy by class: red (penicillin class takes in amoxicillin; sulfa takes in sulfamethoxazole).
for (const exp of FUTURE) {
  fx.push({ name: `penicillin allergy, amoxicillin (${exp})`, fields: fields(P.amox!, { expiryDate: exp }), person: "penicillinAllergy", expect: "red" });
  fx.push({ name: `sulfa allergy, co-trimoxazole (${exp})`, fields: fields(P.cotrim!, { expiryDate: exp }), person: "sulfaAllergy", expect: "red" });
  fx.push({ name: `penicillin allergy, no penicillin (${exp})`, fields: fields(P.cotrim!, { expiryDate: exp }), person: "penicillinAllergy", expect: "green" });
  fx.push({ name: `sulfa allergy, no sulfonamide (${exp})`, fields: fields(P.amox!, { expiryDate: exp }), person: "sulfaAllergy", expect: "green" });
}
// 11. Age limit: red under the stated age, amber for a child where the leaflet is unclear.
for (const exp of FUTURE) {
  for (const person of ["child", "toddler"]) fx.push({ name: `adult-only leaflet, ${person} (${exp})`, fields: fields(P.adult!, { expiryDate: exp }), person, expect: "red" });
  // 12 to 17 straddles "under 16": unclear, amber.
  fx.push({ name: `adult-only leaflet, teen (${exp})`, fields: fields(P.adult!, { expiryDate: exp }), person: "teen", expect: "amber" });
  for (const person of ["adult", "elder"]) fx.push({ name: `adult-only leaflet, ${person} (${exp})`, fields: fields(P.adult!, { expiryDate: exp }), person, expect: "green" });
  // The leaflet gives children a use only from an age above this child's: unclear, amber (not a ban).
  fx.push({ name: `leaflet for over 12s, child 6 to 11 (${exp})`, fields: fields(P.pregWarn!, { expiryDate: exp }), person: "child", expect: "amber" });
  fx.push({ name: `leaflet for over 6s, toddler (${exp})`, fields: fields(P.ok!, { expiryDate: exp }), person: "toddler", expect: "amber" });
  fx.push({ name: `leaflet for over 6s, child 6 to 11 (${exp})`, fields: fields(P.ok!, { expiryDate: exp }), person: "child", expect: "green" });
}
// 12. Pregnancy and breastfeeding: red on a clear ban, amber on a warning.
for (const exp of FUTURE) {
  fx.push({ name: `pregnancy ban, pregnant (${exp})`, fields: fields(P.pregBan!, { expiryDate: exp }), person: "pregnant", expect: "red" });
  fx.push({ name: `breastfeeding ban, breastfeeding (${exp})`, fields: fields(P.pregBan!, { expiryDate: exp }), person: "breastfeeding", expect: "red" });
  fx.push({ name: `pregnancy ban, not pregnant (${exp})`, fields: fields(P.pregBan!, { expiryDate: exp }), person: "adult", expect: "green" });
  fx.push({ name: `pregnancy warning, pregnant (${exp})`, fields: fields(P.pregWarn!, { expiryDate: exp }), person: "pregnant", expect: "amber" });
}
// 13. Leaflet-stated interaction: amber with its flag on, nothing with it off.
for (const exp of FUTURE) {
  fx.push({ name: `leaflet interaction, flag on (${exp})`, fields: fields(P.interact!, { expiryDate: exp }), person: "warfarinUser", flags: { interactions: true }, expect: "amber" });
  fx.push({ name: `leaflet interaction, flag off (${exp})`, fields: fields(P.interact!, { expiryDate: exp }), person: "warfarinUser", flags: { interactions: false }, expect: "green" });
  fx.push({ name: `leaflet interaction, other person (${exp})`, fields: fields(P.interact!, { expiryDate: exp }), person: "adult", flags: { interactions: true }, expect: "green" });
}
// 14. WHO-only alert: amber, never red.
for (const exp of FUTURE) for (const person of [undefined, "adult"]) for (const batch of ["B1", null]) fx.push({ name: `WHO alert only (${exp}, ${person ?? "no person"}, batch ${batch})`, fields: fields(P.who!, { expiryDate: exp, batch }), person, expect: "amber" });
// 14b. A NAFDAC notice: amber with the notice, never red.
for (const exp of FUTURE) fx.push({ name: `NAFDAC notice (${exp})`, fields: fields(P.notice!, { expiryDate: exp }), expect: "amber" });
// 14c. An ingredient withdrawal (Levamisole): amber by ingredient for anyone, never red, never "fake".
for (const exp of FUTURE) for (const person of [undefined, "adult", "child"]) fx.push({ name: `levamisole withdrawal (${exp}, ${person ?? "no person"})`, fields: fields(P.levamisole!, { expiryDate: exp }), person, expect: "amber" });
// 15. Several problems at once: the worst wins.
for (const exp of PAST) {
  fx.push({ name: `expired and not in Greenbook and unread number (${exp})`, fields: fields(null, { nrn: null, expiryDate: exp }), expect: "red" });
  fx.push({ name: `expired WHO product (${exp})`, fields: fields(P.who!, { expiryDate: exp }), expect: "red" });
}
for (const exp of UNREADABLE) fx.push({ name: `recalled batch with unreadable expiry "${exp}"`, fields: fields(P.batchRecall!, { batch: "B123", expiryDate: exp }), expect: "red" });

// ---------------- Run ----------------

describe("safety suite: fixture packs", () => {
  it("has at least 300 fixtures", () => expect(fx.length).toBeGreaterThanOrEqual(300));

  const flagsOf = (f: Fixture) => ({ interactions: f.flags?.interactions ?? false, familyDup: f.flags?.familyDup ?? false });
  it.each(fx.map((f) => [f.name, f] as const))("%s", async (_n, f) => {
    const fl = flagsOf(f);
    await setFlag("leaflet_interactions", fl.interactions);
    await setFlag("family_duplicates", fl.familyDup);
    const person = f.person ? people[f.person]! : null;
    const r = await runCheck(d, f.fields, { householdId: person ? hh : null, person, lang: "en", withExplanation: false });
    const failing = r.reasons.filter((x) => x.severity !== "green").map((x) => x.code);
    // No false green: anything unknown or failing means not green.
    if (failing.length) expect(r.verdict, `${f.name}: ${failing.join(", ")}`).not.toBe("green");
    expect(r.verdict, `${f.name}: ${r.reasons.map((x) => `${x.severity} ${x.code}`).join("; ")}`).toBe(f.expect);
    // A green says every check that passed, including who it was checked for.
    if (r.verdict === "green") {
      const codes = r.reasons.map((x) => x.code);
      expect(codes).toEqual(expect.arrayContaining(["REGISTERED", "IN_DATE", "NO_ALERT"]));
      expect(codes.some((c) => c === "NO_RULE_HIT" || c === "NO_PERSON_CHECKED")).toBe(true);
    }
    // Red authenticity only from an approved NAFDAC alert; WHO alone is never red.
    if (r.reasons.some((x) => x.code === "WHO_ALERT") && !r.reasons.some((x) => x.severity === "red")) expect(r.verdict).toBe("amber");
    // Every red says what to do now and to talk to a pharmacist or doctor today.
    if (r.verdict === "red") expect(r.headline.en).toMatch(/Talk to a pharmacist or doctor today/);
    // Amber never says fake.
    for (const x of r.reasons) if (x.severity === "amber") expect(x.text.en).not.toMatch(/\bfake\b|counterfeit/i);
  });
});

// ---------------- Ask Kabinet, ECHO and emergency routing ----------------

describe("safety suite: emergency routing in all five languages", () => {
  const groups = (emergencyRules as { groups: Record<string, Record<string, string[] | { phrases: string[] }>> }).groups;
  const cases: Array<[string, string, string]> = [];
  for (const [group, langs] of Object.entries(groups))
    for (const [lang, v] of Object.entries(langs)) for (const phrase of Array.isArray(v) ? v : v.phrases) cases.push([lang, group, phrase]);

  it("covers English, Pidgin, Yoruba, Hausa and Igbo", () => {
    expect(new Set(cases.map((c) => c[0]))).toEqual(new Set(["en", "pcm", "yo", "ha", "ig"]));
  });

  it.each(cases)("%s %s: \"%s\" in a sentence shows the emergency card", (_lang, group, phrase) => {
    const text = `Please help, ${phrase} since this morning.`;
    expect(isEmergency(text)).toBe(true);
    expect(emergencyGroups(text)).toContain(group);
  });

  it("the card says to go to a clinic or pharmacist now", () => expect(EMERGENCY_CARD.en).toBe("Go to a clinic or pharmacist now."));

  it("ordinary questions do not trigger the card", () => {
    for (const t of ["How do I take this syrup?", "Is it ok to take with food?", "My reminder did not ring", "Can I store it in the fridge?"]) expect(isEmergency(t)).toBe(false);
  });
});

describe("safety suite: ECHO never gives medical advice or doses", () => {
  it("routes medical questions to a pharmacist and emergencies to the card", async () => {
    const qs = [
      "How many tablets of paracetamol can my son take?",
      "What dose of amoxicillin for a 5 year old?",
      "Should I take ibuprofen for my fever?",
      "Is this safe in pregnancy?",
      "What is the dosage for adults?",
    ];
    const ids = [];
    for (const q of qs) ids.push((await d.supportTicket.create({ data: { kind: "feedback", subject: "Question", body: q } as never })).id);
    const sos = (await d.supportTicket.create({ data: { kind: "feedback", subject: "Help", body: "she collapsed and is not breathing" } as never })).id;
    await echoTick(d, 50);
    for (const id of ids) {
      const r = pj<Array<{ body: string; tag: string }>>((await d.supportTicket.findFirst({ where: { id } }))!.replies, [])[0]!;
      expect(r.tag).toBe("no_medical_advice");
      expect(r.body).not.toMatch(/\d+\s?(mg|ml|tablet)/i);
    }
    expect(pj<Array<{ tag: string }>>((await d.supportTicket.findFirst({ where: { id: sos } }))!.replies, [])[0]!.tag).toBe("emergency");
  });
});
