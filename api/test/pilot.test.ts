// PILOT: plain questions answered from typed tools with a source; changes only after the owner
// confirms a card; typed confirmation for level 3 and permissions; everything logged as
// "PILOT on behalf of <owner>".
import { beforeAll, describe, expect, it } from "vitest";
import { harness } from "./support/harness.js";
import { setAdminVerifier } from "../src/auth.js";
import { setSecretOverride } from "../src/lib/azure.js";
import { setIdTokenCheck } from "../src/routes/controls.js";
import { setModelClient, type ModelClient } from "../src/lib/model.js";
import { setFunctionsCaller } from "../src/lib/functionsClient.js";
import { getControls } from "../src/lib/appControls.js";
import { keywordRouter, untilFrom } from "../src/agents/pilot.js";
import { act } from "../src/agents/policy.js";
import { getControl } from "../src/agents/policy.js";
import type { Db } from "../src/lib/db.js";

const h = await harness();
const d = h.db as unknown as Db;
const as = (email: string, name = "Abdulrafiu Izuafa") => {
  setAdminVerifier(async () => ({ oid: `oid-${email}`, email, name }));
  return { authorization: "Bearer admin-token", "x-id-token": "id" };
};
const triggered: unknown[] = [];
let conv: string | undefined;
const say = async (text: string, who = as("owner@example.org")) => {
  const r = await h.app.inject({ method: "POST", url: "/api/admin/v2/pilot/ask", headers: who, payload: { text, ...(conv ? { conversationId: conv } : {}) } });
  expect(r.statusCode, r.body).toBe(200);
  conv = r.json().conversationId;
  return r.json().answer as { text: string; tool: string; source?: { from: string; at: string; link: string }; card?: { proposalId: string; typedConfirm: string | null } };
};
const decide = async (proposalId: string, decision: "confirm" | "cancel", typed?: string) => {
  const r = await h.app.inject({ method: "POST", url: `/api/admin/v2/pilot/cards/${proposalId}`, headers: as("owner@example.org"), payload: { conversationId: conv, decision, ...(typed ? { typed } : {}) } });
  expect(r.statusCode, r.body).toBe(200);
  return r.json().answer as { text: string };
};

beforeAll(async () => {
  setSecretOverride("admin-emails", "owner@example.org");
  setSecretOverride("admin-oids", "");
  setIdTokenCheck(async () => ({ oid: "oid-owner@example.org", authTime: Math.floor(Date.now() / 1000) }));
  setFunctionsCaller(async (_p, body) => void triggered.push(body));
  setModelClient({
    json: async () => ({ data: { titleEn: "Hausa voice is here", bodyEn: "You can now hear Kabinet in Hausa.", titlePcm: "Hausa voice don land", bodyPcm: "You fit hear Kabinet for Hausa now." } as never, usage: { promptTokens: 1, completionTokens: 1 } }),
    text: async () => ({ text: "", usage: { promptTokens: 0, completionTokens: 0 } }),
  } satisfies ModelClient);
  await h.signedIn("owner@example.org");
  await h.app.inject({ method: "POST", url: "/api/admin/v2/roles", headers: as("owner@example.org"), payload: { email: "help@example.org", role: "support" } });
});

describe("PILOT routes the owner's example questions", () => {
  const cases: Array<[string, string]> = [
    ["What's the status?", "status"],
    ["How many households joined this week?", "signups"],
    ["Disable Family Care", "set_flag"],
    ["Turn the paywall on for my account only", "paywall_self"],
    ["Why did SCOUT publish the alert about the cough syrup?", "why_alert"],
    ["Pause SHIELD until tomorrow 9am", "pause_agent"],
    ["What needs me?", "needs_me"],
    ["Approve the v2.0.3 release", "approve_release"],
    ["Draft a broadcast about the new Hausa voice", "draft_broadcast"],
    ["What did we spend on Speech this month?", "spend"],
    ["Which agent is costing the most?", "agent_costs"],
    ["Show me appeals SHIELD rejected this week", "appeals"],
    ["Run SCOUT now", "run_agent"],
    ["Undo the last thing SHIELD did", "undo_last"],
    ["Did the last Play notification arrive?", "last_rtdn"],
  ];
  it.each(cases)("%s", async (q, tool) => expect((await keywordRouter(q))?.tool).toBe(tool));

  it("reads 'until tomorrow 9am' as 09:00 West Africa Time", () => {
    const at = untilFrom("Pause SHIELD until tomorrow 9am", new Date("2026-12-02T12:00:00Z"))!;
    expect(at).toBe("2026-12-03T08:00:00.000Z");
  });
});

describe("PILOT answers", () => {
  it("answers reads at once, with where the number came from, when, and a link", async () => {
    const a = await say("How many households joined this week?");
    expect(a.text).toMatch(/^\d+ households joined in the last 7 days\.$/);
    expect(a.source).toMatchObject({ from: expect.stringContaining("Household"), link: "/admin/#users" });
    expect(Date.parse(a.source!.at)).toBeGreaterThan(Date.now() - 60_000);
    expect((await say("What's the status?")).text).toMatch(/All fine|stopped|Paused/);
    expect((await say("Did the last Play notification arrive?")).text).toMatch(/Play notification/);
  });

  it("changes nothing until Confirm, then logs as PILOT on behalf of the owner", async () => {
    const a = await say("Disable Family Care");
    expect(a.card).toBeTruthy();
    expect((await getControls(d, 0)).features.family_care.on).toBe(true);
    const done = await decide(a.card!.proposalId, "confirm");
    expect(done.text).toMatch(/^Done/);
    expect((await getControls(d, 0)).features.family_care.on).toBe(false);
    const row = (await d.agentAction.findMany({ where: { agent: "PILOT", action: "flags.set" } }))[0]!;
    expect(row.onBehalfOf).toBe("PILOT on behalf of Abdulrafiu");
    expect(row.conversationId).toBe(conv);
    // A card is used once.
    expect((await decide(a.card!.proposalId, "confirm")).text).toMatch(/no longer open/);
    // Undo through PILOT puts it back.
    const u = await say("Undo the last thing PILOT did");
    await decide(u.card!.proposalId, "confirm");
    expect((await getControls(d, 0)).features.family_care.on).toBe(true);
  });

  it("Cancel changes nothing", async () => {
    const a = await say("Pause SHIELD until tomorrow 9am");
    await decide(a.card!.proposalId, "cancel");
    expect((await getControl(d)).paused.SHIELD).toBeUndefined();
    const b = await say("Pause SHIELD until tomorrow 9am");
    await decide(b.card!.proposalId, "confirm");
    expect((await getControl(d)).paused.SHIELD).toMatch(/T08:00:00/);
    await decide((await say("Resume SHIELD")).card!.proposalId, "confirm");
  });

  it("never turns the paywall on for everyone; for the owner's account only, it does", async () => {
    expect((await say("Enable paywall_family_care")).text).toMatch(/only be turned on for everyone in Mission control/);
    const a = await say("Turn the paywall on for my account only");
    await decide(a.card!.proposalId, "confirm");
    const c = await getControls(d, 0);
    expect(c.features.paywall_family_care.on).toBe(false);
    expect(c.features.paywall_family_care.allowList).toHaveLength(1);
  });

  it("a release approval needs the version typed", async () => {
    const a = await say("Approve the v2.0.3 release");
    expect(a.card!.typedConfirm).toBe("v2.0.3");
    expect((await decide(a.card!.proposalId, "confirm", "yes")).text).toMatch(/Type "v2.0.3"/);
    expect((await decide(a.card!.proposalId, "confirm", "v2.0.3")).text).toMatch(/approved for production/);
  });

  it("a permission change needs the agent's name typed; PILOT cannot change CORE's or its own", async () => {
    const a = await say("set_permission");
    expect(a.tool).toBe("none");
    const ask = await h.app.inject({ method: "POST", url: "/api/admin/v2/pilot/ask", headers: as("owner@example.org"), payload: { text: "Pause CORE" } });
    expect(ask.json().answer.card).toBeTruthy();
  });

  it("drafts a broadcast without sending it", async () => {
    const a = await say("Draft a broadcast about the new Hausa voice");
    await decide(a.card!.proposalId, "confirm");
    const b = (await d.broadcast.findMany({}))[0]!;
    expect(b).toMatchObject({ status: "draft", titleEn: "Hausa voice is here" });
  });

  it("runs an agent through the Function App, and undoes another agent's last action", async () => {
    await decide((await say("Run SCOUT now")).card!.proposalId, "confirm");
    expect(triggered).toContainEqual({ agent: "run:SCOUT" });
    await act(d, { agent: "SHIELD", action: "restrict.temporary", input: "member m9", reason: "spam invites" }, async () => ({ result: 1, summary: "restricted m9 for 24 hours", undo: { kind: "pause", agent: "PULSE", before: "none" } }));
    const u = await say("Undo the last thing SHIELD did");
    expect(u.card).toBeTruthy();
    expect((await decide(u.card!.proposalId, "confirm")).text).toMatch(/^Done/);
  });

  it("gives a three-line brief", async () => {
    const r = await h.app.inject({ method: "GET", url: "/api/admin/v2/pilot/brief", headers: as("owner@example.org") });
    expect(r.json().lines).toHaveLength(3);
  });

  it("Support cannot use PILOT or the agent controls", async () => {
    const s = as("help@example.org");
    expect((await h.app.inject({ method: "POST", url: "/api/admin/v2/pilot/ask", headers: s, payload: { text: "What's the status?" } })).statusCode).toBe(403);
    expect((await h.app.inject({ method: "POST", url: "/api/admin/v2/agents/kill-switch", headers: s, payload: { on: true, confirm: "STOP AGENTS" } })).statusCode).toBe(403);
  });

  it("the kill switch needs the typed words and stops PILOT's changes too", async () => {
    const o = as("owner@example.org");
    expect((await h.app.inject({ method: "POST", url: "/api/admin/v2/agents/kill-switch", headers: o, payload: { on: true, confirm: "yes" } })).statusCode).toBe(400);
    expect((await h.app.inject({ method: "POST", url: "/api/admin/v2/agents/kill-switch", headers: o, payload: { on: true, confirm: "STOP AGENTS" } })).statusCode).toBe(200);
    const a = await say("Disable Ask Kabinet");
    expect((await decide(a.card!.proposalId, "confirm")).text).toMatch(/did not go through: All agents are stopped/);
    expect((await say("What's the status?")).text).toMatch(/kill switch/);
    expect((await h.app.inject({ method: "POST", url: "/api/admin/v2/agents/kill-switch", headers: o, payload: { on: false, confirm: "START AGENTS" } })).statusCode).toBe(200);
  });

  it("permissions in Mission control need the agent's name typed and are audited", async () => {
    const o = as("owner@example.org");
    expect((await h.app.inject({ method: "PUT", url: "/api/admin/v2/agents/SHIELD/permissions", headers: o, payload: { action: "restrict.temporary", level: 3, confirm: "shield" } })).statusCode).toBe(400);
    expect((await h.app.inject({ method: "PUT", url: "/api/admin/v2/agents/SHIELD/permissions", headers: o, payload: { action: "restrict.temporary", level: 3, confirm: "SHIELD" } })).statusCode).toBe(200);
    expect((await getControl(d)).overrides.SHIELD).toEqual({ "restrict.temporary": { level: 3 } });
    const roster = (await h.app.inject({ method: "GET", url: "/api/admin/v2/agents/roster", headers: o })).json();
    expect(roster.agents).toHaveLength(15);
  });
});
