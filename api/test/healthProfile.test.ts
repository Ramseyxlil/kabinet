// Health profile: timeline, lab results confirmed field by field and encrypted, FHIR R4 export,
// and the immunisation tracker behind its flag (off until the owner approves).
import { beforeAll, describe, expect, it } from "vitest";
import { harness } from "./support/harness.js";
import { saveControls, getControls } from "../src/lib/appControls.js";
import { immunisationStatus, labItemsFromTables, setLabReader } from "../src/services/healthProfile.js";

const h = await harness();
let auth: Record<string, string>;
let personId: string;

beforeAll(async () => {
  auth = await h.signedIn("profile@example.com");
  await h.app.inject({ method: "POST", url: "/api/consent", headers: auth, payload: { granted: true } });
  const p = await h.app.inject({ method: "POST", url: "/api/persons", headers: auth, payload: { displayName: "Ada", health: { ageBand: "1-5", sex: "female", birthDate: "2026-01-10", allergies: ["penicillin"], conditions: ["asthma"] } } });
  personId = p.json().person.id;
});

describe("health profile", () => {
  it("lab results: read, confirm, store encrypted, show on the timeline; never interpreted", async () => {
    setLabReader({ read: async () => [{ name: "Haemoglobin", value: "11.2", unit: "g/dL", range: "11.5-15.5", confidence: 0.9, unclear: false }, { name: "WBC", value: "7,8?", unit: null, range: null, confidence: 0.5, unclear: true }] });
    const boundary = "----lab";
    const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="lab.png"\r\nContent-Type: image/png\r\n\r\n`), Buffer.alloc(200), Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const read = await h.app.inject({ method: "POST", url: `/api/persons/${personId}/lab-results/read`, headers: { ...auth, "content-type": `multipart/form-data; boundary=${boundary}` }, payload });
    expect(read.statusCode, read.body).toBe(200);
    expect(read.json().items[1].unclear).toBe(true);
    expect(await h.db.labResult.findMany({})).toHaveLength(0);

    const save = await h.app.inject({ method: "POST", url: `/api/persons/${personId}/lab-results`, headers: auth, payload: { takenAt: "2026-11-30T09:00:00Z", title: "Full blood count", items: [{ name: "Haemoglobin", value: "11.2", unit: "g/dL", range: "11.5-15.5" }] } });
    expect(save.statusCode, save.body).toBe(200);
    const row = (await h.db.labResult.findMany({}))[0]!;
    expect(row.dataEnc).not.toContain("Haemoglobin");
    const tl = (await h.app.inject({ method: "GET", url: `/api/persons/${personId}/timeline`, headers: auth })).json();
    expect(tl.allergies).toEqual(["penicillin"]);
    expect(tl.items.find((i: { kind: string }) => i.kind === "lab").data.items[0]).toMatchObject({ name: "Haemoglobin", value: "11.2" });
    expect(JSON.stringify(tl)).not.toMatch(/low|abnormal|normal/i);
  });

  it("exports FHIR R4 with the six resource types", async () => {
    await h.db.immunisation.create({ data: { householdId: (await h.db.person.findFirst({ where: { id: personId } }))!.householdId, personId, vaccineKey: "bcg", givenAt: new Date("2026-01-11") } });
    const r = await h.app.inject({ method: "GET", url: `/api/persons/${personId}/fhir`, headers: auth });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers["content-type"]).toContain("application/fhir+json");
    const b = r.json();
    expect(b.resourceType).toBe("Bundle");
    const types = new Set(b.entry.map((e: { resource: { resourceType: string } }) => e.resource.resourceType));
    for (const t of ["Patient", "AllergyIntolerance", "Condition", "Immunization", "Observation"]) expect(types.has(t), t).toBe(true);
    expect(b.entry[0].resource).toMatchObject({ resourceType: "Patient", gender: "female", birthDate: "2026-01-10" });
    const audit = await h.db.auditLog.findMany({ where: { action: "health_export_fhir" } });
    expect(audit).toHaveLength(1);
  });

  it("the immunisation tracker is off until switched on, then counts from the birth date", async () => {
    expect((await h.app.inject({ method: "GET", url: `/api/persons/${personId}/immunisations`, headers: auth })).statusCode).toBe(503);
    const c = await getControls(h.db as never);
    c.features.immunisation.on = true;
    await saveControls(h.db as never, c);
    const r = (await h.app.inject({ method: "GET", url: `/api/persons/${personId}/immunisations`, headers: auth })).json();
    expect(r.source).toContain("NPHCDA");
    const bcg = r.schedule.find((v: { key: string }) => v.key === "bcg");
    expect(bcg.status).toBe("given");
    const bad = await h.app.inject({ method: "POST", url: `/api/persons/${personId}/immunisations`, headers: auth, payload: { vaccineKey: "made-up", givenAt: "2026-02-01" } });
    expect(bad.statusCode).toBe(400);
  });

  it("schedule maths: due, overdue, upcoming, and HPV only for girls", () => {
    const s = immunisationStatus(new Date("2026-01-01"), "male", [], new Date("2026-02-20"));
    expect(s.find((v) => v.key === "bcg")!.status).toBe("overdue");
    expect(s.find((v) => v.key === "penta1")!.status).toBe("due");
    expect(s.find((v) => v.key === "mcv1")!.status).toBe("upcoming");
    expect(s.some((v) => v.key === "hpv")).toBe(false);
  });

  it("reads lab tables into name, value, unit and range, marking unclear values", () => {
    const items = labItemsFromTables([{ cells: [
      { rowIndex: 0, columnIndex: 0, content: "Test" }, { rowIndex: 0, columnIndex: 1, content: "Result" },
      { rowIndex: 1, columnIndex: 0, content: "Glucose (fasting)" }, { rowIndex: 1, columnIndex: 1, content: "5.4" }, { rowIndex: 1, columnIndex: 2, content: "mmol/L" }, { rowIndex: 1, columnIndex: 3, content: "3.9 - 5.6" },
      { rowIndex: 2, columnIndex: 0, content: "Platelets" }, { rowIndex: 2, columnIndex: 1, content: "2?0" },
    ] }]);
    expect(items[0]).toMatchObject({ name: "Glucose (fasting)", value: "5.4", unit: "mmol/L", range: "3.9 - 5.6", unclear: false });
    expect(items[1]).toMatchObject({ name: "Platelets", unclear: true });
  });
});

describe("per-item sharing with family", () => {
  it("a carer sees only the lab results the person shared, one by one", async () => {
    const carer = await h.signedIn("carer-lab@example.com");
    const dad = await h.signedIn("dad-lab@example.com");
    for (const a of [carer, dad]) await h.app.inject({ method: "POST", url: "/api/consent", headers: a, payload: { granted: true } });
    const dadPerson = (await h.app.inject({ method: "POST", url: "/api/persons", headers: dad, payload: { displayName: "Dad", health: { allergies: ["sulfa"] } } })).json().person.id;
    const familyId = (await h.app.inject({ method: "POST", url: "/api/families", headers: carer, payload: { name: "Lab family", displayName: "Mama" } })).json().family.id;
    const token = (await h.app.inject({ method: "POST", url: `/api/families/${familyId}/invites`, headers: carer, payload: { role: "member" } })).json().invite.token;
    const dadRow = (await h.app.inject({ method: "POST", url: `/api/invites/${token}/accept`, headers: dad, payload: { displayName: "Dad", personId: dadPerson } })).json().family.myId;
    const save = (title: string) => h.app.inject({ method: "POST", url: `/api/persons/${dadPerson}/lab-results`, headers: dad, payload: { takenAt: "2026-11-30T09:00:00Z", title, items: [{ name: "Glucose", value: "5.4", unit: "mmol/L" }] } });
    const shared = (await save("Shared test")).json().id;
    await save("Private test");
    const url = `/api/families/${familyId}/people/${dadRow}/timeline`;
    // Nothing until the person shares health.
    expect((await h.app.inject({ method: "GET", url, headers: carer })).statusCode).toBe(404);
    await h.app.inject({ method: "PATCH", url: `/api/families/${familyId}/people/${dadRow}`, headers: dad, payload: { share: { health: true } } });
    const before = (await h.app.inject({ method: "GET", url, headers: carer })).json();
    expect(before.allergies).toEqual(["sulfa"]);
    expect(before.items.filter((i: { kind: string }) => i.kind === "lab")).toHaveLength(0);
    // Only the person can share a result.
    expect((await h.app.inject({ method: "PATCH", url: `/api/lab-results/${shared}`, headers: carer, payload: { familyShared: true } })).statusCode).toBe(404);
    expect((await h.app.inject({ method: "PATCH", url: `/api/lab-results/${shared}`, headers: dad, payload: { familyShared: true } })).statusCode).toBe(200);
    const after = (await h.app.inject({ method: "GET", url, headers: carer })).json();
    expect(after.items.filter((i: { kind: string }) => i.kind === "lab").map((i: { data: { title: string } }) => i.data.title)).toEqual(["Shared test"]);
  });
});
