// Mission control (Phase 5): Home with the brief, status, KPI cards, investor metrics and a plain
// activity feed; live updates; restrictions and appeals; Play notifications; rule versions with
// diff, approval and rollback; the audit export; PILOT knowing which page the owner is on.
import { beforeAll, describe, expect, it } from "vitest";
import { harness } from "./support/harness.js";
import { setAdminVerifier } from "../src/auth.js";
import { setSecretOverride } from "../src/lib/azure.js";
import { setIdTokenCheck } from "../src/routes/controls.js";
import { setLivePublisher, type LiveEvent } from "../src/lib/live.js";
import { act } from "../src/agents/policy.js";
import { sentence } from "../src/agents/activity.js";
import { withContext } from "../src/agents/pilot.js";
import { diffRules } from "../src/routes/missionControl.js";
import { metricLines, ycMetrics } from "../src/services/metrics.js";
import type { Db } from "../src/lib/db.js";

const h = await harness();
const d = h.db as unknown as Db;
const owner = () => {
  setAdminVerifier(async () => ({ oid: "oid-owner", email: "owner@example.org", name: "Abdulrafiu Izuafa" }));
  return { authorization: "Bearer t", "x-id-token": "id" };
};
const get = (url: string) => h.app.inject({ method: "GET", url, headers: owner() });
const post = (url: string, payload: unknown) => h.app.inject({ method: "POST", url, headers: owner(), payload: payload as never });
const live: LiveEvent[] = [];

beforeAll(async () => {
  setSecretOverride("admin-emails", "owner@example.org");
  setSecretOverride("admin-oids", "");
  setIdTokenCheck(async () => ({ oid: "oid-owner", authTime: Math.floor(Date.now() / 1000) }));
  setLivePublisher(async (e) => void live.push(e));
});

describe("Home", () => {
  it("has the brief, a status banner, KPI cards, investor metrics and a plain activity feed", async () => {
    const a = await h.signedIn("home1@example.com");
    await h.app.inject({ method: "POST", url: "/api/consent", headers: a, payload: { granted: true } });
    await act(d, { agent: "SCOUT", action: "alerts.auto_approve", input: "alert 3f2b1c4d-1111-2222-3333-444455556666", reason: "official, exact number" }, async () => ({ result: 1, summary: "published; 3 packs matched, 2 households told" }));
    const r = await get("/api/admin/v2/home");
    expect(r.statusCode, r.body).toBe(200);
    const j = r.json();
    expect(j.brief).toHaveLength(3);
    expect(j.status).toHaveProperty("ok");
    expect(j.kpis).toMatchObject({ households: expect.any(Object), checks: expect.any(Object), verdicts: expect.any(Object), spend: { budgetUsd: 70 }, support: expect.any(Object), revenue: { paywallOn: false } });
    expect(j.metrics).toMatchObject({ weeklyActiveHouseholds: expect.any(Number), cohorts: expect.any(Array), paidConversion: null });
    const feed = j.activity.find((x: { agent: string }) => x.agent === "SCOUT").text as string;
    expect(feed).toBe("SCOUT published a NAFDAC alert (published; 3 packs matched, 2 households told).");
    expect(JSON.stringify(j.activity)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
  });

  it("publishes a live event when an agent acts", async () => {
    live.length = 0;
    await act(d, { agent: "LEDGER", action: "greenbook.sync", input: "x", reason: "y" }, async () => ({ result: 1, summary: "synced" }));
    expect(live).toContainEqual({ type: "agent_action", agent: "LEDGER", action: "greenbook.sync", status: "done" });
    expect((await get("/api/admin/v2/live")).json()).toEqual({ url: null });
  });

  it("writes plain sentences for refusals and owner approvals", () => {
    expect(sentence({ agent: "PROBE", action: "rules.propose", status: "needs_owner", result: null, reason: "x", onBehalfOf: null })).toBe("PROBE filed for you (nothing waits on it; the safe default applies in 14 days): proposed a safety rule change.");
    expect(sentence({ agent: "PILOT", action: "flags.set", status: "done", result: "family_care turned off", reason: "", onBehalfOf: "PILOT on behalf of A" })).toBe("PILOT (for you) changed a feature flag (family_care turned off).");
  });

  it("metrics read as sentences for PILOT and the Monday email", async () => {
    const lines = metricLines(await ycMetrics(d));
    expect(lines[0]).toMatch(/^Weekly active households: \d+/);
    expect(lines.join(" ")).toMatch(/Recalls delivered to a matching household/);
  });
});

describe("People and Data", () => {
  it("lists restrictions and lets the owner decide an appeal, audited", async () => {
    const a = await h.signedIn("appeal-owner@example.com");
    const m = (await d.member.findMany({})).at(-1)!;
    const r = await d.restriction.create({ data: { memberId: m.id, kind: "support", reason: "9 support messages in 24 hours.", until: new Date(Date.now() + 86_400_000), createdBy: "SHIELD", appealText: "Sorry", appealStatus: "pending" } });
    void a;
    expect((await get("/api/admin/v2/restrictions")).json().restrictions.find((x: { id: string }) => x.id === r.id)).toMatchObject({ active: true, appealStatus: "pending" });
    expect((await post(`/api/admin/v2/restrictions/${r.id}`, { decision: "uphold_appeal" })).statusCode).toBe(200);
    expect((await d.restriction.findFirst({ where: { id: r.id } }))!.liftedAt).toBeTruthy();
    expect((await d.auditLog.findMany({ where: { action: "restriction.uphold_appeal" } })).length).toBe(1);
  });

  it("rule versions: diff against the last approved version, approve with typed words, roll back optional rules", async () => {
    const v = (await get("/api/admin/v2/rules/versions")).json();
    expect(v.approved).toBeNull();
    expect(v.diff.length).toBe(v.current.rules.length);
    expect((await post("/api/admin/v2/rules/versions/approve", { confirm: "yes" })).statusCode).toBe(400);
    expect((await post("/api/admin/v2/rules/versions/approve", { confirm: "APPROVE RULES" })).statusCode).toBe(200);
    const after = (await get("/api/admin/v2/rules/versions")).json();
    expect(after).toMatchObject({ upToDate: true, diff: [] });
    const rb = (await post("/api/admin/v2/rules/versions/rollback", { ruleIds: ["READING_BP", "R2_EXPIRED"], confirm: "ROLL BACK" })).json();
    expect(rb).toEqual({ ok: true, rolledBack: ["READING_BP"], needsCodeRevert: ["R2_EXPIRED"] });
    expect((await d.ruleSignoff.findFirst({ where: { ruleId: "READING_BP" } }))!.status).toBe("rejected");
  });

  it("shows how a rule changed", () => {
    expect(diffRules([{ id: "A", severity: "amber" }, { id: "B" }], [{ id: "A", severity: "red" }, { id: "C" }])).toEqual([
      { id: "A", change: "changed", before: { id: "A", severity: "amber" }, after: { id: "A", severity: "red" } },
      { id: "C", change: "added", before: null, after: { id: "C" } },
      { id: "B", change: "removed", before: { id: "B" }, after: null },
    ]);
  });

  it("lists recent Play notifications and exports the audit log as CSV", async () => {
    expect((await get("/api/admin/v2/rtdn")).json()).toHaveProperty("notifications");
    const csv = await get("/api/admin/v2/audit/export?days=30");
    expect(csv.headers["content-type"]).toMatch(/text\/csv/);
    expect(csv.body.split("\n")[0]).toBe("source,at,actor,action,target,status,detail");
    expect(csv.body).toMatch(/rules.version_approve/);
  });
});

describe("PILOT knows the page", () => {
  it("reads 'this agent' as the agent whose page is open", () => {
    expect(withContext("Pause this agent", { page: "agents", agent: "SHIELD" })).toBe("Pause SHIELD");
    expect(withContext("pause", { agent: "echo" })).toBe("pause ECHO");
    expect(withContext("Pause this agent", { page: "home" })).toBe("Pause this agent");
  });

  it("answers metrics questions from the metrics tool", async () => {
    const r = await post("/api/admin/v2/pilot/ask", { text: "How is retention looking?" });
    expect(r.json().answer.tool).toBe("metrics");
    const p = await post("/api/admin/v2/pilot/ask", { text: "Pause this agent", context: { page: "agents", agent: "PROBE" } });
    expect(p.json().answer.card.title).toBe("Pause PROBE");
  });
});
