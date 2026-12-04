// Kabinet runs on its own (owner's decision, 4 Dec 2026): FORGE releases and rolls back, SHIELD bans
// with CORE checking, PATCH holds spend inside the budget, every queue is cleared by a maker and a
// checker, ECHO answers everything, and the two owner kinds close themselves with the safe default.
import { beforeEach, describe, expect, it } from "vitest";
import { harness } from "./support/harness.js";
import { setControl, undoAction } from "../src/agents/policy.js";
import { forgeRelease, forgeWatch, runIsGreen, type GithubJob } from "../src/agents/forge.js";
import { broadcastChecker, clearQueues, quotesInLeaflet, translationChecker } from "../src/agents/queues.js";
import { budgetGuard, NON_ESSENTIAL_COSTS } from "../src/agents/budget.js";
import { BAN_AFTER, BAN_UNTIL, shieldAppeals, shieldBans } from "../src/agents/workers.js";
import { echoRespond } from "../src/agents/echo.js";
import { requestApproval } from "../src/lib/approvals.js";
import { decide } from "../src/lib/approvalEffects.js";
import { getControls, resolveFeatures, saveControls, type AppControls } from "../src/lib/appControls.js";
import { getState, setState } from "../src/lib/agents.js";
import { takeMondayNotes } from "../src/lib/mondayNotes.js";
import type { Db } from "../src/lib/db.js";

const h = await harness();
const d = h.db as unknown as Db;
beforeEach(async () => {
  await setControl(d, { kind: "owner", who: "test" }, () => ({ killed: false, paused: {}, overrides: {} }), "permissions");
});

const job = (name: string, conclusion = "success"): GithubJob => ({ name, status: "completed", conclusion });
const GREEN = [job("android test"), job("tap every control on every screen"), job("safety suite"), job("signed build"), job("pick emulator jobs"), ...Array.from({ length: 12 }, (_, i) => job(`emulator api3${i % 2 ? 3 : 5} phone ${i}`)), job("forge release", "in_progress")];

describe("FORGE", () => {
  it("CORE reads the run itself: every job green and the gate jobs really ran", () => {
    expect(runIsGreen(GREEN, false).agree).toBe(true);
    expect(runIsGreen([...GREEN.slice(0, -1), job("emulator acceptance", "failure")], false)).toMatchObject({ agree: false });
    expect(runIsGreen(GREEN.filter((j) => j.name !== "safety suite"), false).why).toMatch(/safety suite/);
    expect(runIsGreen(GREEN.filter((j) => !j.name.startsWith("emulator")), false).why).toMatch(/phone jobs/);
    expect(runIsGreen([job("android test"), job("signed build")], true).agree).toBe(true);
  });

  it("releases a green build on internal testing to production at 100%, watches 48 hours and rolls back under 99.5%", async () => {
    const promoted: number[] = [];
    const deps = {
      jobs: async () => ({ headSha: "abc", headBranch: "main", event: "workflow_dispatch", jobs: GREEN }),
      tracks: async () => [{ track: "internal", versionCodes: [10] }, { track: "production", versionCodes: [6] }],
      promote: async (v: number) => void promoted.push(v),
    };
    // Not on internal testing: CORE refuses.
    expect((await forgeRelease(d, deps, { versionCode: 11, versionName: "2.0.1", runId: 1, sha: "abc" })).released).toBe(false);
    // A different commit than the run: CORE refuses.
    expect((await forgeRelease(d, deps, { versionCode: 10, versionName: "2.0.1", runId: 1, sha: "zzz" })).released).toBe(false);
    expect(promoted).toEqual([]);
    expect((await forgeRelease(d, deps, { versionCode: 10, versionName: "2.0.1", runId: 1, sha: "abc" })).released).toBe(true);
    expect(promoted).toEqual([10]);
    const act = await d.agentAction.findFirst({ where: { agent: "FORGE", action: "release.production", status: "done" } });
    expect(act?.secondCheck).toMatch(/^CORE: agreed/);

    // Few households: noise, keep watching.
    expect((await forgeWatch(d, async () => ({ households: 5, crashed: 2 }))).status).toBe("watching");
    // Healthy: keep watching.
    expect((await forgeWatch(d, async () => ({ households: 400, crashed: 1 }))).status).toBe("watching");
    // 98% crash-free across 100 households: roll back to the version before.
    const w = await forgeWatch(d, async () => ({ households: 100, crashed: 2 }));
    expect(w).toMatchObject({ status: "rolling_back", rollbackTo: { versionCode: 6, branch: "rollback/10", newVersionCode: 11 } });

    // The rollback build (the last good code, version 11) comes back from GitHub and goes out.
    const rb = { ...deps, jobs: async () => ({ headSha: "good", headBranch: "rollback/10", event: "workflow_dispatch", jobs: [job("android test"), job("signed build")] }), tracks: async () => [{ track: "internal", versionCodes: [11] }, { track: "production", versionCodes: [10] }] };
    expect((await forgeRelease(d, rb, { versionCode: 11, versionName: "1.1.0", runId: 2, sha: "good", rollback: true })).released).toBe(true);
    expect(promoted).toEqual([10, 11]);
    expect((await forgeWatch(d, async () => ({ households: 100, crashed: 50 }))).status).toBe("rolled_back");
    const notes = await takeMondayNotes(d);
    expect(notes.map((n) => n.subject)).toEqual(["Released to production", "Rolling back a release", "Rolled back"]);
  });

  it("keeps a release that passes its 48 hours", async () => {
    await setState(d, "forge-release", { versionCode: 12, versionName: "2.0.2", sha: "x", runId: 3, releasedAt: new Date(Date.now() - 49 * 3_600_000).toISOString(), previous: { versionCode: 11, sha: null }, status: "watching" });
    expect((await forgeWatch(d, async () => ({ households: 300, crashed: 0 }))).status).toBe("kept");
  });
});

describe("queues cleared by agents", () => {
  it("checkers: quotes word for word, broadcasts in both languages with Kabinet links only, translations that say the same", () => {
    expect(quotesInLeaflet(["Take with food."], "Directions:  take with food. Store cool.").agree).toBe(true);
    expect(quotesInLeaflet(["Take twice a day."], "Take with food.").agree).toBe(false);
    expect(broadcastChecker({ titleEn: "Update", titlePcm: "Update", bodyEn: "See https://kabinet.ng/news", bodyPcm: "Check am" }).agree).toBe(true);
    expect(broadcastChecker({ titleEn: "Update", titlePcm: "", bodyEn: "x", bodyPcm: "y" }).agree).toBe(false);
    expect(broadcastChecker({ titleEn: "Win", titlePcm: "Win", bodyEn: "Go to https://evil.example", bodyPcm: "x" }).agree).toBe(false);
    expect(translationChecker("Take {name}'s medicine with food", "Mu oogun {name} pelu ounje", "Take {name}'s medicine with food", false).agree).toBe(true);
    expect(translationChecker("Take 2 tablets", "Mu tabulẹti 3", "Take 3 tablets", true).why).toBe("numbers differ");
    expect(translationChecker("Do not take with alcohol", "x", "Drink water often", true).agree).toBe(false);
  });

  it("closes broadcasts, held alerts and output reports with maker and checker, with Undo; never the owner's two kinds", async () => {
    const bc = await d.broadcast.create({ data: { createdBy: "owner", segment: "{}", channels: "[]", priority: "normal", titleEn: "Hello", titlePcm: "Hello", bodyEn: "News", bodyPcm: "News", audience: 2000, status: "awaiting_approval" } });
    await requestApproval(d, { kind: "broadcast", title: "big", summary: "s", evidence: [], onApprove: "send", onReject: "cancel", safeDefault: "reject", refType: "broadcast", refId: bc.id, dedupeKey: `b:${bc.id}` });
    const al = await requestApproval(d, { kind: "alert_approve", title: "alert", summary: "s", evidence: [], onApprove: "a", onReject: "r", safeDefault: "reject", dedupeKey: "al:1" });
    await d.approval.update({ where: { id: al.approval.id }, data: { createdAt: new Date(Date.now() - 7 * 3_600_000) } });
    await requestApproval(d, { kind: "legal_request", title: "court order", summary: "s", evidence: [], onApprove: "a", onReject: "r", safeDefault: "reject", dedupeKey: "legal:1", silent: true });
    let retriaged = 0;
    const c = await clearQueues(d, { retriage: async () => void retriaged++ });
    expect(retriaged).toBe(1);
    expect(c).toMatchObject({ broadcasts_sent: 1, alerts_not_published: 1 });
    expect((await d.broadcast.findUnique({ where: { id: bc.id } }))!.status).toBe("approved");
    expect((await d.approval.findUnique({ where: { id: al.approval.id } }))!.status).toBe("rejected");
    expect((await d.approval.findFirst({ where: { kind: "legal_request" } }))!.status).toBe("pending");
    // Undo puts the held alert back in the queue.
    const row = await d.agentAction.findFirst({ where: { action: "alerts.decide", status: "done" } });
    expect((await undoAction(d, BigInt(row!.id), { agent: "PILOT" })).ok).toBe(true);
    expect((await d.approval.findUnique({ where: { id: al.approval.id } }))!.status).toBe("pending");
  });

  it("the owner's items close themselves at the deadline with the safe default", async () => {
    const a = await requestApproval(d, { kind: "safety_rule_change", title: "rule", summary: "s", evidence: [], onApprove: "a", onReject: "Keep the current rule.", safeDefault: "reject", dedupeKey: "rule:1", silent: true });
    const r = await decide(d, a.approval.id, "defaulted_reject", "agent:deadline");
    expect(r.effect).toBe("safe default: the current rule stays");
    const l = await requestApproval(d, { kind: "legal_request", title: "req", summary: "s", evidence: [], onApprove: "a", onReject: "r", safeDefault: "reject", dedupeKey: "legal:2", silent: true });
    expect((await decide(d, l.approval.id, "defaulted_reject", "agent:deadline")).effect).toBe("safe default: no data shared, request closed");
  });
});

describe("PATCH and the budget", () => {
  it("over budget pauses only non-essential paid features, and turns them back on next month", async () => {
    const c = await getControls(d, 0);
    const features = { ...c.features };
    for (const f of [...NON_ESSENTIAL_COSTS, "snaps", "who_alerts"] as const) features[f] = { ...features[f], on: true };
    await saveControls(d, { ...c, features } as AppControls);
    expect(await budgetGuard(d, 60, 70)).toEqual({ paused: [], restored: [] });
    const r = await budgetGuard(d, 95, 70);
    expect(r.paused.sort()).toEqual([...NON_ESSENTIAL_COSTS].sort());
    const after = await getControls(d, 0);
    expect(after.features.snaps.on && after.features.who_alerts.on).toBe(true);
    for (const f of NON_ESSENTIAL_COSTS) expect(after.features[f].on).toBe(false);
    // Already held this month: nothing more.
    expect((await budgetGuard(d, 120, 70)).paused).toEqual([]);
    // A new month: back on.
    await setState(d, "patch-budget-held", { month: "2000-01", flags: [...NON_ESSENTIAL_COSTS] });
    expect((await budgetGuard(d, 120, 70)).restored.length).toBe(NON_ESSENTIAL_COSTS.length);
    for (const f of NON_ESSENTIAL_COSTS) expect((await getControls(d, 0)).features[f].on).toBe(true);
    expect(await getState(d, "patch-budget-held", "x")).toBeNull();
  });
});

describe("SHIELD bans and appeals", () => {
  it("bans after repeated restrictions with CORE recounting, never touches medicines, and reviews the appeal itself", async () => {
    const m = await h.signedIn("repeat@example.com");
    void m;
    const me = (await d.member.findMany({})).at(-1)!;
    for (let i = 0; i < BAN_AFTER; i++) await d.restriction.create({ data: { memberId: me.id, kind: "invites", reason: "flood", until: new Date(Date.now() - 1000), createdBy: "SHIELD", createdAt: new Date(Date.now() - (i + 1) * 86_400_000) } });
    expect((await shieldBans(d)).banned).toBe(1);
    expect((await shieldBans(d)).banned).toBe(0);
    const bans = await d.restriction.findMany({ where: { memberId: me.id, until: { gte: BAN_UNTIL } } });
    expect(bans.map((b) => b.kind).sort()).toEqual(["invites", "support"]);
    expect(bans[0]!.reason).toMatch(/medicines, checks, reminders and recall alerts are not affected/);
    expect((await d.agentAction.findFirst({ where: { action: "ban.permanent" } }))!.secondCheck).toMatch(/^CORE: agreed/);
    // Appeal: looked at once 7 days have passed; a first ban is lifted.
    await d.restriction.updateMany({ where: { id: bans[0]!.id }, data: { appealStatus: "pending", appealText: "sorry" } });
    expect((await shieldAppeals(d)).upheld).toBe(0);
    await d.restriction.updateMany({ where: { memberId: me.id, until: { gte: BAN_UNTIL } }, data: { createdAt: new Date(Date.now() - 8 * 86_400_000) } });
    expect(await shieldAppeals(d)).toEqual({ upheld: 1, declined: 0, toOwner: 0 });
    expect(await d.restriction.count({ where: { memberId: me.id, until: { gte: BAN_UNTIL }, liftedAt: null } })).toBe(0);
  });
});

describe("ECHO answers everything", () => {
  it("never hands a message to a person: what it cannot place, it still answers honestly", async () => {
    const r = await echoRespond(d, { text: "qwerty zxcvb plover", history: [], who: { memberId: null, householdId: null, deviceId: "echo-auto-1" } });
    expect(r.body.length).toBeGreaterThan(20);
    expect(r.body).not.toMatch(/Here is where|Thank you for writing/);
    expect(r.needsTeam).toBe(true);
    expect((await echoRespond(d, { text: "how much paracetamol should i take", history: [], who: { memberId: null, householdId: null, deviceId: "echo-auto-1" } })).tag).toBe("no_medical_advice");
  });

  it("the support chat answers a request for a person too", async () => {
    const a = await h.signedIn("chat@example.com");
    const r = await h.app.inject({ method: "POST", url: "/api/support/chat", headers: a, payload: { text: "I want to talk to a person" } });
    expect(r.statusCode).toBe(200);
    const msgs = r.json().messages as { by: string; body: string }[];
    expect(msgs.at(-1)!.by).toBe("ECHO");
    expect(r.json().status ?? "answered").toBe("answered");
  });
});

describe("the paywall allow list", () => {
  it("is on for the owner's account and the owner's device while off for everyone else", async () => {
    const c = await getControls(d, 0);
    const f = { ...c.features.paywall_family_care, on: false, allowList: ["11111111-1111-1111-1111-111111111111", "device-owner-1"] };
    const cc = { ...c, features: { ...c.features, paywall_family_care: f } } as AppControls;
    expect(resolveFeatures(cc, { memberId: "11111111-1111-1111-1111-111111111111", deviceId: null, appVersion: "2.0.1" }).paywall_family_care.on).toBe(true);
    expect(resolveFeatures(cc, { memberId: null, deviceId: "device-owner-1", appVersion: "2.0.1" }).paywall_family_care.on).toBe(true);
    expect(resolveFeatures(cc, { memberId: null, deviceId: "someone-else", appVersion: "2.0.1" }).paywall_family_care.on).toBe(false);
    expect(resolveFeatures(cc, { memberId: null, deviceId: "x", appVersion: "2.0.1", allowIds: ["11111111-1111-1111-1111-111111111111"] }).paywall_family_care.on).toBe(true);
  });
});
