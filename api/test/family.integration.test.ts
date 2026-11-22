// Family Care roles and permissions on the real API: what a caregiver can and cannot see, leaving
// ends access at once, two families stay separate, acting for someone is checked and recorded.
import { beforeAll, describe, expect, it } from "vitest";
import { harness } from "./support/harness.js";

const h = await harness();
type H = Record<string, string>;
const get = (url: string, headers: H) => h.app.inject({ method: "GET", url, headers });
const post = (url: string, headers: H, payload: unknown = {}) => h.app.inject({ method: "POST", url, headers, payload: payload as never });
const patch = (url: string, headers: H, payload: unknown) => h.app.inject({ method: "PATCH", url, headers, payload: payload as never });

async function consent(a: H) {
  expect((await post("/api/consent", a, { granted: true })).statusCode).toBe(200);
}
async function person(a: H, name: string, health: Record<string, unknown> = {}) {
  const r = await post("/api/persons", a, { displayName: name, health });
  expect(r.statusCode, r.body).toBe(200);
  return r.json().person.id as string;
}
async function invite(a: H, familyId: string, role = "member", claimFor?: string) {
  const r = await post(`/api/families/${familyId}/invites`, a, { role, ...(claimFor ? { claimFor } : {}) });
  expect(r.statusCode, r.body).toBe(200);
  return r.json().invite.token as string;
}

describe("Family Care", () => {
  let owner: H, kemi: H, dad: H, stranger: H;
  let familyId: string;
  let kemiRow: string, dadRow: string, tobiRow: string;
  let dadPerson: string, tobiPerson: string;

  beforeAll(async () => {
    owner = await h.signedIn("mama@example.com");
    kemi = await h.signedIn("kemi@example.com");
    dad = await h.signedIn("dad@example.com");
    stranger = await h.signedIn("stranger@example.com");
    for (const a of [owner, kemi, dad, stranger]) await consent(a);
    dadPerson = await person(dad, "Dad", { allergies: ["penicillin"], conditions: ["hypertension"] });
  });

  it("anyone can create a family and becomes owner, covered free at launch", async () => {
    const r = await post("/api/families", owner, { name: "Adeyemi family", displayName: "Mama" });
    expect(r.statusCode, r.body).toBe(200);
    const f = r.json().family;
    familyId = f.id;
    expect(f.myRole).toBe("owner");
    expect(f.coverage).toMatchObject({ covered: true, source: "launch_free", paywall: false });
  });

  it("invites by link: a caregiver and a member join", async () => {
    const t1 = await invite(owner, familyId, "caregiver");
    const info = await get(`/api/invites/${t1}`, kemi);
    expect(info.json()).toMatchObject({ family: { name: "Adeyemi family" }, role: "caregiver" });
    const j1 = await post(`/api/invites/${t1}/accept`, kemi, { displayName: "Kemi" });
    expect(j1.statusCode, j1.body).toBe(200);
    kemiRow = j1.json().family.myId;
    // An invite works once.
    expect((await post(`/api/invites/${t1}/accept`, stranger, { displayName: "X" })).statusCode).toBe(404);
    const t2 = await invite(owner, familyId, "member");
    const j2 = await post(`/api/invites/${t2}/accept`, dad, { displayName: "Dad", personId: dadPerson });
    expect(j2.statusCode, j2.body).toBe(200);
    dadRow = j2.json().family.myId;
  });

  it("a caregiver cannot create caregiver invites; a member cannot invite", async () => {
    expect((await post(`/api/families/${familyId}/invites`, kemi, { role: "caregiver" })).statusCode).toBe(403);
    expect((await post(`/api/families/${familyId}/invites`, dad, { role: "member" })).statusCode).toBe(403);
  });

  it("a caregiver adds a dependant with no account", async () => {
    const r = await post(`/api/families/${familyId}/dependants`, kemi, { displayName: "Tobi" });
    expect(r.statusCode, r.body).toBe(200);
    const tobi = r.json().family.people.find((p: { displayName: string }) => p.displayName === "Tobi");
    tobiRow = tobi.id;
    expect(tobi).toMatchObject({ role: "dependant", hasAccount: false });
    expect(tobi.canSee.cabinet).toBe(true);
  });

  it("nothing an adult has not shared is visible to a caregiver", async () => {
    for (const item of ["health", "alerts", "diary", "readings", "emergency"]) {
      expect((await get(`/api/families/${familyId}/people/${dadRow}/${item}`, kemi)).statusCode).toBe(404);
    }
    expect((await get("/api/cabinet", { ...kemi, "x-act-for": dadRow })).statusCode).toBe(404);
  });

  it("once Dad shares health, a caregiver sees it and the emergency card, but a member does not", async () => {
    const s = await patch(`/api/families/${familyId}/people/${dadRow}`, dad, { share: { health: true, cabinet: true } });
    expect(s.statusCode, s.body).toBe(200);
    const hr = await get(`/api/families/${familyId}/people/${dadRow}/health`, kemi);
    expect(hr.statusCode, hr.body).toBe(200);
    expect(hr.json().person.health.allergies).toEqual(["penicillin"]);
    const card = await get(`/api/families/${familyId}/people/${dadRow}/emergency`, owner);
    expect(card.json().card).toMatchObject({ name: "Dad", allergies: ["penicillin"], conditions: ["hypertension"] });
    // Diary was not shared.
    expect((await get(`/api/families/${familyId}/people/${dadRow}/diary`, kemi)).statusCode).toBe(404);
  });

  it("only the person changes their own sharing", async () => {
    expect((await patch(`/api/families/${familyId}/people/${dadRow}`, kemi, { share: { diary: true } })).statusCode).toBe(403);
    expect((await patch(`/api/families/${familyId}/people/${dadRow}`, owner, { share: { diary: true } })).statusCode).toBe(403);
  });

  it("a caregiver reads a shared cabinet but cannot add to it without act", async () => {
    const cab = await get("/api/cabinet", { ...kemi, "x-act-for": dadRow });
    expect(cab.statusCode, cab.body).toBe(200);
    const snapId = await h.confirmedSnap("green-front.png", kemi);
    expect((await post("/api/packs", { ...kemi, "x-act-for": dadRow }, { snapId })).statusCode).toBe(404);
  });

  it("a caregiver acts for a dependant: adds a pack, marks a dose, recorded as done by them", async () => {
    const snapId = await h.confirmedSnap("green-front.png", kemi);
    const actHeaders = { ...kemi, "x-act-for": tobiRow };
    const r = await post("/api/packs", actHeaders, { snapId, schedule: { times: ["08:00"] } });
    expect(r.statusCode, r.body).toBe(200);
    const pack = r.json().pack;
    expect(pack.addedByMemberId).not.toBeNull();
    tobiPerson = pack.personId;
    const dose = await post(`/api/packs/${pack.id}/doses`, actHeaders, { scheduledFor: new Date(Date.now() - 60_000).toISOString(), action: "taken" });
    expect(dose.statusCode, dose.body).toBe(200);
    const mine = await get("/api/cabinet", actHeaders);
    expect(mine.json().packs.map((p: { id: string }) => p.id)).toEqual([pack.id]);
    expect(mine.json().persons.map((p: { id: string }) => p.id)).toEqual([tobiPerson]);
    // Removing a pack for someone else is not allowed.
    expect((await h.app.inject({ method: "DELETE", url: `/api/packs/${pack.id}`, headers: actHeaders })).statusCode).toBe(403);
  });

  it("acting for someone cannot reach another person's pack", async () => {
    // Tobi was added by Kemi, so Tobi's records live in Kemi's household.
    const owners = await get("/api/cabinet", kemi);
    const tobiPack = owners.json().packs.find((p: { personId: string }) => p.personId === tobiPerson);
    expect(tobiPack).toBeTruthy();
    expect((await get(`/api/packs/${tobiPack.id}`, { ...kemi, "x-act-for": dadRow })).statusCode).toBe(404);
  });

  it("a stranger sees nothing and cannot probe the family", async () => {
    expect((await get(`/api/families/${familyId}`, stranger)).statusCode).toBe(404);
    expect((await get(`/api/families/${familyId}/people/${tobiRow}/health`, stranger)).statusCode).toBe(404);
    expect((await get("/api/cabinet", { ...stranger, "x-act-for": tobiRow })).statusCode).toBe(404);
  });

  it("someone in two families sees only what each shares", async () => {
    const other = await post("/api/families", stranger, { name: "Okafor family", displayName: "Ngozi" });
    const otherId = other.json().family.id;
    const t = await invite(stranger, otherId, "caregiver");
    expect((await post(`/api/invites/${t}/accept`, dad, { displayName: "Dad", personId: dadPerson })).statusCode).toBe(200);
    const fams = (await get("/api/families", dad)).json().families;
    expect(fams).toHaveLength(2);
    const dadInOther = fams.find((f: { id: string }) => f.id === otherId).myId;
    // Dad shared health with the Adeyemi family only.
    expect((await get(`/api/families/${otherId}/people/${dadInOther}/health`, stranger)).statusCode).toBe(404);
    expect((await get(`/api/families/${familyId}/people/${dadRow}/health`, kemi)).statusCode).toBe(200);
    // A third family is refused.
    const third = await post("/api/families", dad, { name: "Third", displayName: "Dad" });
    expect(third.statusCode).toBe(409);
  });

  it("leaving ends access at once", async () => {
    const r = await post(`/api/families/${familyId}/people/${kemiRow}/leave`, kemi);
    expect(r.statusCode, r.body).toBe(200);
    expect((await get(`/api/families/${familyId}/people/${dadRow}/health`, kemi)).statusCode).toBe(404);
    expect((await get("/api/cabinet", { ...kemi, "x-act-for": tobiRow })).statusCode).toBe(404);
  });

  it("a dependant is turned into a member who takes over their profile and records", async () => {
    const t = await invite(owner, familyId, "member", tobiRow);
    const tobi = await h.signedIn("tobi@example.com");
    await consent(tobi);
    const info = await get(`/api/invites/${t}`, tobi);
    expect(info.json().claimName).toBe("Tobi");
    const j = await post(`/api/invites/${t}/accept`, tobi, { displayName: "Tobi" });
    expect(j.statusCode, j.body).toBe(200);
    const fam = j.json().family;
    expect(fam.people.find((p: { id: string }) => p.id === tobiRow)).toMatchObject({ role: "member", hasAccount: true, isMe: true });
    const cab = await get("/api/cabinet", tobi);
    expect(cab.json().packs.length).toBe(1);
    expect(cab.json().persons.map((p: { id: string }) => p.id)).toEqual([tobiPerson]);
    // The owner no longer sees Tobi's things until Tobi shares them.
    expect((await get("/api/cabinet", { ...owner, "x-act-for": tobiRow })).statusCode).toBe(404);
  });

  it("the owner leaving hands the family to the next adult", async () => {
    const r = await post(`/api/families/${familyId}/people/${(await get(`/api/families/${familyId}`, owner)).json().family.myId}/leave`, owner);
    expect(r.json()).toMatchObject({ ok: true, familyDeleted: false });
    const f = (await get(`/api/families/${familyId}`, dad)).json().family;
    expect(f.people.find((p: { isMe: boolean }) => p.isMe).role).toBe("owner");
  });

  it("the family flag off stops changes but reading still works", async () => {
    const { saveControls, getControls } = await import("../src/lib/appControls.js");
    const c = await getControls(h.db as never, 0);
    await saveControls(h.db as never, { ...c, features: { ...c.features, family_care: { ...c.features.family_care, on: false } } });
    expect((await post("/api/families", stranger, { name: "X", displayName: "Y" })).statusCode).toBe(503);
    expect((await get("/api/families", dad)).statusCode).toBe(200);
    await saveControls(h.db as never, c);
  });
});
