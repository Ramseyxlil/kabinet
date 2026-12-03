// What the 2 Dec 2026 load test found: SQL Basic was at 100% because two reads ran on every request.
// Recent alerts and today's token use are now served from memory for a short time.
import { beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { setSecretOverride } from "../src/lib/azure.js";
import { setDb } from "../src/lib/db.js";
import { LocalSigner, setSigner } from "../src/lib/jwt.js";
import { ChecksPausedError, ensureTokenBudget, resetUsageCache } from "../src/lib/model.js";
import { clearRecentAlertsCache } from "../src/routes/public.js";
import { approvedNafdacAlerts } from "../src/lib/match.js";
import { watDayKey } from "../src/lib/dates.js";
import { fakeDb } from "./fakeDb.js";

let d: ReturnType<typeof fakeDb>;
let app: FastifyInstance;

beforeAll(async () => {
  setSecretOverride("jwt-secret", "x".repeat(48));
  setSigner(new LocalSigner());
  d = fakeDb();
  setDb(d as never);
  app = await buildApp();
});

describe("reads that every app start makes", () => {
  it("recent alerts come from memory for 30 seconds, then from the database again", async () => {
    clearRecentAlertsCache();
    let reads = 0;
    const findMany = d.alert.findMany.bind(d.alert);
    d.alert.findMany = (async (a: never) => (reads++, findMany(a))) as never;
    await d.alert.create({ data: { sourceUrl: "https://nafdac.gov.ng/c1", title: "Cached alert", status: "approved", publishedAt: new Date(), bodyText: "x" } });
    for (let i = 0; i < 5; i++) {
      const r = await app.inject({ method: "GET", url: "/api/alerts/recent?source=nafdac", headers: { "x-device-id": `t-${i}` } });
      expect(r.json().alerts.map((a: { title: string }) => a.title)).toContain("Cached alert");
    }
    expect(reads).toBe(1);
    // A retraction shows once the cache turns over.
    await d.alert.updateMany({ where: { title: "Cached alert" }, data: { status: "retracted" } });
    clearRecentAlertsCache();
    const after = await app.inject({ method: "GET", url: "/api/alerts/recent?source=nafdac", headers: { "x-device-id": "t-x" } });
    expect(after.json().alerts.map((a: { title: string }) => a.title)).not.toContain("Cached alert");
    d.alert.findMany = findMany as never;
  });

  it("today's token use is read at most every 15 seconds, and the daily ceiling still stops checks", async () => {
    resetUsageCache();
    setSecretOverride("config-daily-token-ceiling", "1000");
    let reads = 0;
    const find = d.usageDay.findUnique.bind(d.usageDay);
    d.usageDay.findUnique = (async (a: never) => (reads++, find(a))) as never;
    for (let i = 0; i < 10; i++) await ensureTokenBudget();
    expect(reads).toBe(1);
    resetUsageCache();
    await d.usageDay.create({ data: { day: watDayKey(), promptTokens: 900, completionTokens: 200 } as never });
    await expect(ensureTokenBudget()).rejects.toBeInstanceOf(ChecksPausedError);
    d.usageDay.findUnique = find as never;
  });

  it("checks read the approved alerts once, and again the moment one is approved or retracted anywhere", async () => {
    let heavy = 0;
    const findMany = d.alert.findMany.bind(d.alert);
    d.alert.findMany = (async (a: { select?: { bodyText?: boolean } }) => (a?.select?.bodyText && heavy++, findMany(a as never))) as never;
    for (let i = 0; i < 5; i++) await approvedNafdacAlerts(d as never);
    expect(heavy).toBe(1);
    // Published by the Functions app (another process): seen by the very next check.
    const a = await d.alert.create({ data: { sourceUrl: "https://nafdac.gov.ng/new", title: "New recall", status: "approved", source: "nafdac", publishedAt: new Date(), bodyText: "x", reviewedAt: new Date() } });
    expect((await approvedNafdacAlerts(d as never)).map((x) => x.title)).toContain("New recall");
    await d.alert.update({ where: { id: a.id }, data: { status: "retracted", reviewedAt: new Date() } });
    expect((await approvedNafdacAlerts(d as never)).map((x) => x.title)).not.toContain("New recall");
    expect(heavy).toBe(3);
    d.alert.findMany = findMany as never;
  });

  it("crash reports carry the error type and a code location, and still never free text", async () => {
    const ok = await app.inject({ method: "POST", url: "/api/client-errors", headers: { "x-device-id": "3f2b7c1e-0d4a-4b8e-9a51-6c2d8e4f1a07" }, payload: { code: "K-CRASH-RANGEERROR", screen: "screens/tabs:540", action: "CRASH", appVersion: "2.0.0" } });
    expect(ok.statusCode, ok.body).toBe(200);
    const bad = await app.inject({ method: "POST", url: "/api/client-errors", headers: { "x-device-id": "3f2b7c1e-0d4a-4b8e-9a51-6c2d8e4f1a07" }, payload: { code: "K-CRASH-APP", screen: "Patient Ada took 2 tablets", action: "CRASH" } });
    expect(bad.statusCode).toBe(400);
  });

  it("the review account keeps only its newest push devices, so test runs never fill the hub's device limit", async () => {
    const { pruneReviewDevices } = await import("../src/routes/notifications.js");
    const deleted: string[] = [];
    const hub = { upsertInstallation: async () => undefined, deleteInstallation: async (id: string) => void deleted.push(id) };
    const m = "6a1b2c3d-0000-4000-8000-000000000001";
    for (let i = 0; i < 8; i++) await d.pushDevice.create({ data: { memberId: m, householdId: null, platform: "android", tokenHash: `t${i}`, installationId: `inst-${i}`, lastSeenAt: new Date(Date.now() - i * 60_000) } as never });
    expect(await pruneReviewDevices(d as never, hub, m)).toBe(3);
    expect(deleted.sort()).toEqual(["inst-5", "inst-6", "inst-7"]);
    expect(await d.pushDevice.count({ where: { memberId: m, disabledAt: null } })).toBe(5);
  });
});
