import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { setSecretOverride } from "../src/lib/azure.js";
import { setDb } from "../src/lib/db.js";
import { MemoryMailer, setMailer } from "../src/lib/mailer.js";
import { LocalSigner, setSigner, signJwt } from "../src/lib/jwt.js";
import { encryptField, hmac } from "../src/lib/crypto.js";
import { clearControlsCache, cmpVersion, DEFAULT_CONTROLS, maskIdentity } from "../src/lib/appControls.js";
import { setAdminVerifier, clearMemberStatusCache } from "../src/auth.js";
import { setIdTokenCheck } from "../src/routes/controls.js";
import { setFunctionsCaller } from "../src/lib/functionsClient.js";
import { setOtpProvider } from "../src/lib/otp.js";
import { setPushSender } from "../src/lib/notify.js";
import { encryptHealth } from "../src/services/persons.js";
import { fakeDb } from "./fakeDb.js";

let app: FastifyInstance;
let d: ReturnType<typeof fakeDb>;
let mailer: MemoryMailer;
const codes: string[] = [];
const admin = { authorization: "Bearer admin", "x-id-token": "id" };
let authTime = Math.floor(Date.now() / 1000);

beforeAll(async () => {
  for (const [k, v] of Object.entries({
    "field-encryption-key": Buffer.alloc(32, 5).toString("base64"),
    "approval-signing-key": "k",
    "otp-pepper": "p",
    "refresh-pepper": "r",
    "admin-emails": "",
    "admin-oids": "oid-owner",
    "config-snaps-per-day": "20",
    "config-daily-token-ceiling": "1000000",
    "reviewer-email": "none@example.org",
    "reviewer-phone": "+2340000000001",
    "reviewer-otp-code": "123456",
  })) setSecretOverride(k, v);
  setSigner(new LocalSigner());
  setFunctionsCaller(async () => undefined);
  setAdminVerifier(async (t) => (t === "admin" ? { oid: "oid-owner", email: "owner@example.org", name: "Owner" } : Promise.reject(new Error("no"))));
  setIdTokenCheck(async () => ({ oid: "oid-owner", authTime }));
  setOtpProvider({ channel: "email", send: async (_to, code) => void codes.push(code) });
  setPushSender({ enabled: async () => false, send: async () => ({ id: "" }) });
  app = await buildApp();
});

beforeEach(() => {
  d = fakeDb();
  setDb(d);
  mailer = new MemoryMailer();
  setMailer(mailer);
  clearControlsCache();
  clearMemberStatusCache();
  authTime = Math.floor(Date.now() / 1000);
});

async function member(email = "user@example.org") {
  const hh = await d.household.create({ data: {} });
  const m = await d.member.create({ data: { householdId: hh.id, identityHash: await hmac("otp-pepper", `email:${email}`), identityEnc: await encryptField(email), channel: "email" } });
  const token = await signJwt({ sub: m.id, hh: hh.id, role: "owner", sv: 0 });
  return { hh, m, auth: { authorization: `Bearer ${token}`, "x-device-id": "device-op-0001" } };
}

async function setControls(patch: Record<string, unknown>) {
  const body = { ...DEFAULT_CONTROLS, ...patch, reason: "testing controls" };
  const r = await app.inject({ method: "PUT", url: "/api/admin/controls", headers: admin, payload: body });
  expect(r.statusCode, r.body).toBe(200);
}

describe("app control panel", () => {
  it("maintenance mode returns 503 everywhere except config, health and admin", async () => {
    await setControls({ maintenance: { on: true, message: { en: "Back soon", pcm: "We go soon return" }, until: null } });
    const snap = await app.inject({ method: "POST", url: "/api/snaps/manual", headers: { "x-device-id": "device-op-0001" }, payload: { fields: { name: "x", nrn: null } } });
    expect(snap.statusCode).toBe(503);
    expect(snap.json().code).toBe("maintenance");
    expect((await app.inject({ method: "GET", url: "/api/health" })).statusCode).toBe(200);
    const cfg = await app.inject({ method: "GET", url: "/api/config" });
    expect(cfg.statusCode).toBe(200);
    expect(cfg.json().controls.maintenance.on).toBe(true);
    expect((await app.inject({ method: "GET", url: "/api/admin/controls", headers: admin })).statusCode).toBe(200);
  });

  it("a maintenance window with an end time switches itself off", async () => {
    await setControls({ maintenance: { on: true, message: DEFAULT_CONTROLS.maintenance.message, until: new Date(Date.now() - 1000).toISOString() } });
    clearControlsCache();
    expect((await app.inject({ method: "GET", url: "/api/config" })).json().controls.maintenance.on).toBe(false);
  });

  it("feature switches turn single features off with a user-facing message", async () => {
    await setControls({ features: { ...DEFAULT_CONTROLS.features, snaps: { on: false, message: { en: "Checks are off today", pcm: "Check don off today" } } } });
    const r = await app.inject({ method: "POST", url: "/api/snaps/manual", headers: { "x-device-id": "device-op-0001" }, payload: { fields: { name: "x", nrn: null } } });
    expect(r.statusCode).toBe(503);
    expect(r.json()).toMatchObject({ code: "feature_off", message: "Checks are off today" });
  });

  it("sign-ups off blocks new accounts but not existing ones", async () => {
    await setControls({ features: { ...DEFAULT_CONTROLS.features, signups: { on: false, message: DEFAULT_CONTROLS.features.signups.message } } });
    await app.inject({ method: "POST", url: "/api/auth/otp/start", payload: { channel: "email", identity: "new@example.org" } });
    const r = await app.inject({ method: "POST", url: "/api/auth/otp/verify", payload: { channel: "email", identity: "new@example.org", code: codes.pop() } });
    expect(r.statusCode).toBe(503);
    await member("old@example.org");
    await app.inject({ method: "POST", url: "/api/auth/otp/start", payload: { channel: "email", identity: "old@example.org" } });
    const ok = await app.inject({ method: "POST", url: "/api/auth/otp/verify", payload: { channel: "email", identity: "old@example.org", code: codes.pop() } });
    expect(ok.statusCode, ok.body).toBe(200);
  });

  it("publishes the minimum and latest versions and a banner that expires", async () => {
    await setControls({ minVersion: "1.0.1", latestVersion: "1.0.2", banner: { level: "warning", text: { en: "Heads up", pcm: "Hear this" }, link: null, expiresAt: new Date(Date.now() + 60_000).toISOString() } });
    const c = (await app.inject({ method: "GET", url: "/api/config" })).json().controls;
    expect(c.minVersion).toBe("1.0.1");
    expect(c.banner.level).toBe("warning");
    expect(cmpVersion("1.0.0", "1.0.1")).toBe(-1);
    expect(cmpVersion("1.0.10", "1.0.2")).toBe(1);
  });

  it("control changes need a recent sign-in and are written to the audit log with the reason", async () => {
    authTime = Math.floor(Date.now() / 1000) - 3600;
    const r = await app.inject({ method: "PUT", url: "/api/admin/controls", headers: admin, payload: { ...DEFAULT_CONTROLS, reason: "x" } });
    expect(r.statusCode).toBe(401);
    authTime = Math.floor(Date.now() / 1000);
    await setControls({ maintenance: { on: true, message: DEFAULT_CONTROLS.maintenance.message, until: null } });
    const log = await d.auditLog.findMany({ where: { action: "controls_update" } });
    expect(log[0]).toMatchObject({ actor: "owner@example.org", reason: "testing controls" });
    expect(log[0]!.target).toContain("maintenance on");
  });
});

describe("users", () => {
  it("finds a user by email and shows a masked identity and the summary", async () => {
    const { m } = await member("amina@example.org");
    const list = await app.inject({ method: "GET", url: "/api/admin/users?q=Amina@Example.org", headers: admin });
    expect(list.json().users[0]).toMatchObject({ id: m.id, identity: "a***@e***.org" });
    const page = await app.inject({ method: "GET", url: `/api/admin/users/${m.id}`, headers: admin });
    expect(page.json().user).toMatchObject({ householdSize: { members: 1, persons: 0 }, packs: 0, snaps: 0 });
    expect(maskIdentity("+2348031234567")).toBe("+234***4567");
  });

  it("health details are hidden until revealed with a reason, and every reveal is logged", async () => {
    const { m, hh } = await member();
    await d.person.create({ data: { householdId: hh.id, displayName: "Tobi", healthEnc: await encryptHealth({ ageBand: "1-5", allergies: ["Penicillin"] }) } });
    const page = await app.inject({ method: "GET", url: `/api/admin/users/${m.id}`, headers: admin });
    expect(page.body).not.toContain("Penicillin");
    const noReason = await app.inject({ method: "POST", url: `/api/admin/users/${m.id}/reveal-health`, headers: admin, payload: {} });
    expect(noReason.statusCode).toBe(400);
    const r = await app.inject({ method: "POST", url: `/api/admin/users/${m.id}/reveal-health`, headers: admin, payload: { reason: "User asked for help by email" } });
    expect(r.json().persons[0].health.allergies).toEqual(["Penicillin"]);
    expect((await d.auditLog.findMany({ where: { action: "health_reveal" } }))[0]!.reason).toBe("User asked for help by email");
  });

  it("suspend shows the paused message; unsuspend restores access", async () => {
    const { m, auth } = await member();
    const bad = await app.inject({ method: "POST", url: `/api/admin/users/${m.id}/suspend`, headers: admin, payload: { reason: "abuse report", confirm: "yes" } });
    expect(bad.statusCode).toBe(400);
    await app.inject({ method: "POST", url: `/api/admin/users/${m.id}/suspend`, headers: admin, payload: { reason: "abuse report", confirm: "SUSPEND" } });
    clearMemberStatusCache();
    const me = await app.inject({ method: "GET", url: "/api/me", headers: auth });
    expect(me.statusCode).toBe(403);
    expect(me.json()).toMatchObject({ code: "account_suspended" });
    expect(me.json().message).toContain("abdulrafiu@izusoft.tech");
    await app.inject({ method: "POST", url: `/api/admin/users/${m.id}/unsuspend`, headers: admin, payload: { reason: "resolved now" } });
    clearMemberStatusCache();
    // Suspending also signed every device out, so the old token stays invalid.
    expect((await app.inject({ method: "GET", url: "/api/me", headers: auth })).statusCode).toBe(401);
  });

  it("sign out everywhere invalidates existing tokens", async () => {
    const { m, auth } = await member();
    expect((await app.inject({ method: "GET", url: "/api/me", headers: auth })).statusCode).toBe(200);
    await app.inject({ method: "POST", url: `/api/admin/users/${m.id}/sign-out-everywhere`, headers: admin, payload: { reason: "lost phone", confirm: "SIGN OUT" } });
    clearMemberStatusCache();
    expect((await app.inject({ method: "GET", url: "/api/me", headers: auth })).statusCode).toBe(401);
  });

  it("reset snap limit lets the household snap again today", async () => {
    setSecretOverride("config-snaps-per-day", "1");
    const { m, hh, auth } = await member();
    await d.snap.create({ data: { householdId: hh.id, memberId: m.id, status: "confirmed" } });
    const blocked = await app.inject({ method: "POST", url: "/api/snaps/manual", headers: auth, payload: { fields: { name: "x", nrn: null } } });
    expect(blocked.statusCode).toBe(429);
    await app.inject({ method: "POST", url: `/api/admin/users/${m.id}/reset-snap-limit`, headers: admin, payload: { reason: "support request" } });
    const ok = await app.inject({ method: "POST", url: "/api/snaps/manual", headers: auth, payload: { fields: { name: "x", nrn: null } } });
    expect(ok.statusCode, ok.body).toBe(200);
    setSecretOverride("config-snaps-per-day", "20");
  });

  it("delete needs the typed word, then runs the privacy flow", async () => {
    const { m, hh } = await member();
    expect((await app.inject({ method: "POST", url: `/api/admin/users/${m.id}/delete`, headers: admin, payload: { reason: "user asked", confirm: "delete" } })).statusCode).toBe(400);
    const r = await app.inject({ method: "POST", url: `/api/admin/users/${m.id}/delete`, headers: admin, payload: { reason: "user asked", confirm: "DELETE" } });
    expect(r.statusCode).toBe(200);
    expect((await d.household.findUnique({ where: { id: hh.id } }))!.deletedAt).toBeTruthy();
    expect(await d.deletionRequest.count({ where: { source: "admin" } })).toBe(1);
  });

  it("export queues a request for the privacy agent; resend re-sends a message", async () => {
    const { m, hh } = await member();
    await app.inject({ method: "POST", url: `/api/admin/users/${m.id}/export`, headers: admin, payload: { reason: "user asked" } });
    expect(await d.exportRequest.count()).toBe(1);
    const n = await d.notification.create({ data: { householdId: hh.id, type: "alert_match", priority: "critical", titleEn: "T", titlePcm: "T", bodyEn: "B", bodyPcm: "B", dedupeKey: "k" } });
    const r = await app.inject({ method: "POST", url: `/api/admin/users/${m.id}/resend`, headers: admin, payload: { reason: "did not get it", notificationId: n.id } });
    expect(r.statusCode, r.body).toBe(200);
    expect(mailer.sent).toHaveLength(1);
  });
});

describe("broadcasts", () => {
  const body = { segment: { lang: "en" }, channels: ["inapp", "push"], priority: "normal", title: { en: "Hello", pcm: "How far" }, body: { en: "News", pcm: "News" } };

  it("previews the audience, and a small send goes out at once", async () => {
    await member("a@example.org");
    await member("b@example.org");
    const p = await app.inject({ method: "POST", url: "/api/admin/broadcasts/preview", headers: admin, payload: body });
    expect(p.json()).toMatchObject({ audience: 2, needsApproval: false });
    const r = await app.inject({ method: "POST", url: "/api/admin/broadcasts", headers: admin, payload: { ...body, reason: "launch news" } });
    expect(r.json()).toMatchObject({ status: "sent", sent: 2 });
    expect(await d.notification.count({ where: { type: "broadcast" } })).toBe(2);
  });

  it("more than 1,000 households waits for HERALD and CORE's check first, with no email", async () => {
    for (let i = 0; i < 1001; i++) {
      const hh = await d.household.create({ data: {} });
      await d.member.create({ data: { householdId: hh.id, identityHash: `h${i}`, identityEnc: "x", channel: "email", lang: "en" } });
    }
    const r = await app.inject({ method: "POST", url: "/api/admin/broadcasts", headers: admin, payload: { ...body, reason: "big news" } });
    expect(r.json()).toMatchObject({ status: "awaiting_approval", audience: 1001 });
    expect(await d.notification.count()).toBe(0);
    expect(mailer.sent).toHaveLength(0);
    expect((await d.approval.findFirst({ where: { kind: "broadcast" } }))!.title).toContain("Send a broadcast to 1001 households?");
  });
});
