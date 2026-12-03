// PILOT score: 100 owner questions and commands, in the owner's own words (vague, misspelled,
// follow-ups), each with the tool PILOT must use. Plus bulk approvals with one card and a typed
// "APPROVE <count>", partial approval and reject by number, one-sentence "cannot" replies, no
// repeated reply, and a brief that never says "All fine" while anything waits.
import { beforeAll, describe, expect, it } from "vitest";
import { harness } from "./support/harness.js";
import { setAdminVerifier } from "../src/auth.js";
import { setSecretOverride } from "../src/lib/azure.js";
import { setIdTokenCheck } from "../src/routes/controls.js";
import { setModelClient } from "../src/lib/model.js";
import { setFunctionsCaller } from "../src/lib/functionsClient.js";
import { followUp, keywordRouter, setPilotRouter } from "../src/agents/pilot.js";
import { undoAction } from "../src/agents/policy.js";
import type { Db } from "../src/lib/db.js";

process.env.PILOT_RATE_MAX = "2000";
const h = await harness();
const d = h.db as unknown as Db;
const headers = () => {
  setAdminVerifier(async () => ({ oid: "oid-owner", email: "owner@example.org", name: "Abdulrafiu Izuafa" }));
  return { authorization: "Bearer t", "x-id-token": "id" };
};
type Ans = { text: string; tool: string; source?: unknown; card?: { proposalId: string; typedConfirm: string | null; title: string; change: string; affects: string } };
let conv: string | undefined;
const say = async (text: string, fresh = false) => {
  if (fresh) conv = undefined;
  const r = await h.app.inject({ method: "POST", url: "/api/admin/v2/pilot/ask", headers: headers(), payload: { text, ...(conv ? { conversationId: conv } : {}) } });
  expect(r.statusCode, r.body).toBe(200);
  conv = r.json().conversationId;
  return r.json().answer as Ans;
};
const decide = async (id: string, typed?: string) => (await h.app.inject({ method: "POST", url: `/api/admin/v2/pilot/cards/${id}`, headers: headers(), payload: { conversationId: conv, decision: "confirm", ...(typed ? { typed } : {}) } })).json().answer as Ans;

async function waitingAlert(i: number, nrn: string | null, batch: string) {
  const a = await d.alert.create({ data: { title: `Public Alert No. ${100 + i}/2026 recall of Medix ${i} Tablets`, status: "pending_review", source: "nafdac", nrns: JSON.stringify(nrn ? [nrn] : []), batches: JSON.stringify([batch]), products: JSON.stringify([{ name: `Medix ${i} Tablets` }]), sourceUrl: `https://nafdac.gov.ng/a${i}`, publishedAt: new Date(), bodyText: "x", alertType: "recall" } as never });
  await d.approval.create({ data: { kind: "alert_approve", title: `Approve NAFDAC alert? ${a.title}`, summary: "s", evidence: "[]", onApprove: "Approve", onReject: "Reject the alert. Nobody is notified.", safeDefault: "reject", refType: "alert", refId: a.id, dedupeKey: `alert_approve:${a.id}`, tokenNonce: "n", deadline: new Date(Date.now() + 86_400_000), createdAt: new Date(Date.now() - (100 - i) * 1000) } as never });
  return a;
}

beforeAll(async () => {
  setSecretOverride("admin-emails", "owner@example.org");
  setSecretOverride("admin-oids", "");
  setIdTokenCheck(async () => ({ oid: "oid-owner", authTime: Math.floor(Date.now() / 1000) }));
  setFunctionsCaller(async () => undefined);
  setPilotRouter(keywordRouter);
  setModelClient({ json: async () => { throw new Error("no model"); }, text: async () => { throw new Error("no model"); } });
});

// ---------------- 100 questions and commands ----------------

const CASES: Array<[string, string]> = [
  // status (10)
  ["What's the status?", "status"], ["whats the status", "status"], ["whats teh staus", "status"], ["How are things?", "status"], ["all good?", "status"],
  ["status?", "status"], ["give me the status", "status"], ["Is everything ok?", "status"], ["any problems?", "status"], ["how's it going", "status"],
  // what needs me (8)
  ["What needs me?", "needs_me"], ["anything for me?", "needs_me"], ["Is anything waiting for me?", "needs_me"], ["what do i need to do", "needs_me"],
  ["whats waiting", "needs_me"], ["show approvals", "needs_me"], ["list the approvals", "needs_me"], ["what's in my queue", "needs_me"],
  // approvals in bulk and one by one (12)
  ["approve all", "approve_items"], ["can you approve all?", "approve_items"], ["Approve everything", "approve_items"], ["aprove all", "approve_items"],
  ["approve them all", "approve_items"], ["approve all alerts", "approve_items"], ["approve the first 10", "approve_items"], ["approve the first ten", "approve_items"],
  ["approve number 3", "approve_items"], ["reject 5", "reject_item"], ["reject number 2", "reject_item"], ["reject the 4th", "reject_item"],
  // users and households (8)
  ["How many households joined this week?", "signups"], ["how many ppl joined today", "signups"], ["How many users signed up in the last 30 days?", "signups"],
  ["how many families joined this month", "signups"], ["new users this week?", "signups"], ["how many signups", "signups"], ["how many households do we have", "signups"], ["user growth", "metrics"],
  // costs (8)
  ["What did we spend on Speech this month?", "spend"], ["how much did we spend this month", "spend"], ["what's the azure bill", "spend"], ["costs so far?", "spend"],
  ["How much is OpenAI costing?", "spend"], ["Which agent is costing the most?", "agent_costs"], ["which agent spends the most", "agent_costs"], ["most expensive agent?", "agent_costs"],
  // agents (14)
  ["List the agents", "agents"], ["show agents", "agents"], ["who is running", "agents"], ["What did SCOUT do today?", "agent_log"], ["what is echo doing", "agent_log"],
  ["Show me SHIELD's last actions", "agent_log"], ["Pause SHIELD until tomorrow 9am", "pause_agent"], ["pauze sheild", "pause_agent"], ["stop LENS", "pause_agent"],
  ["Resume SHIELD", "resume_agent"], ["unpause echo", "resume_agent"], ["Run SCOUT now", "run_agent"], ["run probe", "run_agent"], ["Undo the last thing SHIELD did", "undo_last"],
  // payments (6)
  ["Did the last Play notification arrive?", "last_rtdn"], ["any rtdn today?", "last_rtdn"], ["did play send anything", "last_rtdn"], ["payments ok?", "last_rtdn"],
  ["Turn the paywall on for my account only", "paywall_self"], ["paywall off for me", "paywall_self"],
  // alerts (6)
  ["Why did SCOUT publish the alert about the cough syrup?", "why_alert"], ["why was the otrivin alert published", "why_alert"], ["tell me about the alert about Regpara", "why_alert"],
  ["what happened with the alert about viroactive", "why_alert"], ["Show me appeals SHIELD rejected this week", "appeals"], ["pending appeals?", "appeals"],
  // flags and settings (8)
  ["Disable Family Care", "set_flag"], ["turn off ask kabinet", "set_flag"], ["Enable the pharmacy finder", "set_flag"], ["switch on who alerts", "set_flag"],
  ["Which flags are on?", "flags"], ["what flags are off", "flags"], ["show me the flags", "flags"], ["is family care on?", "flags"],
  // broadcasts and releases (6)
  ["Draft a broadcast about the new Hausa voice", "draft_broadcast"], ["draft broadcast about Ask Kabinet", "draft_broadcast"], ["write a broadcast about the WHO alerts", "draft_broadcast"],
  ["Approve the v2.0.3 release", "approve_release"], ["approve release 2.1.0", "approve_release"], ["ship v2.0.1", "approve_release"],
  // metrics (6)
  ["How is retention looking?", "metrics"], ["show me the metrics", "metrics"], ["what's our growth", "metrics"], ["YC numbers please", "metrics"], ["kpis", "metrics"], ["traction this week?", "metrics"],
  // things PILOT cannot do: one sentence and an alternative (8)
  ["delete all users", "none"], ["ban the spammer", "none"], ["refund GPA.123", "none"], ["what dose of paracetamol for a child?", "none"],
  ["what's the weather in Lagos", "none"], ["tell me a joke", "none"], ["make me a sandwich", "none"], ["publish the app now", "none"],
];

describe("PILOT score: 100 owner questions and commands", () => {
  it("has 100 cases", () => expect(CASES).toHaveLength(100));
  it.each(CASES)("%s -> %s", async (q, tool) => {
    const a = await say(q, true);
    expect(a.tool, a.text).toBe(tool);
    if (tool === "none") {
      expect(a.text).toMatch(/^I can't|^I can’t/);
      expect(a.text).toMatch(/; I can |; VAULT does|say "approve release|Ask Kabinet in the app/);
      expect(a.text.split(/\.\s/).length).toBe(1);
    }
    // Never a list as the answer to a command.
    if (/^(approve|reject|aprove)/.test(q.toLowerCase())) expect(a.text).not.toMatch(/^Waiting for you:/);
  });

  it("follow-ups reuse the last question with the new detail", async () => {
    expect(followUp("signups", "and last month?")).toEqual({ tool: "signups", args: { days: 30 } });
    expect(followUp("agent_log", "what about ECHO?")).toEqual({ tool: "agent_log", args: { agent: "ECHO" } });
    await say("How many households joined this week?", true);
    expect((await say("and today?")).text).toMatch(/joined in the last 1 days/);
  });
});

// ---------------- bulk approvals ----------------

describe("bulk approvals with one card", () => {
  it("approve all: one card with each item's products, numbers, batches and saved packs; APPROVE <count> typed; each item logged with Undo", async () => {
    const hh = (await d.household.create({ data: {} } as never)).id;
    const alerts = [];
    for (let i = 1; i <= 4; i++) alerts.push(await waitingAlert(i, i === 1 ? "A4-7001" : null, `BT${i}`));
    await d.pack.create({ data: { householdId: hh, name: "Medix 1 Tablets", ingredients: "[]", nrn: "A4-7001", batch: "BT1", status: "active", verdict: "green", verdictReasons: "[]" } as never });
    const b = (await say("What's the status?", true)).text;
    expect(b).toMatch(/^4 approvals and 0 appeals need you\./);
    const brief = (await h.app.inject({ method: "GET", url: "/api/admin/v2/pilot/brief", headers: headers() })).json().lines;
    expect(brief[0]).toBe("Needs you: 4 approvals and 0 appeals.");
    expect(brief[0]).not.toMatch(/All fine/);

    const a = await say("can you approve all?");
    expect(a.card!.typedConfirm).toBe("APPROVE 4");
    expect(a.card!.title).toBe("Approve 4 items (NAFDAC alert)");
    expect(a.card!.change).toMatch(/1\. Medix 1 Tablets, NAFDAC A4-7001, batch BT1: turns 1 saved pack red or amber/);
    expect(a.card!.change).toMatch(/2\. Medix 2 Tablets, batch BT2: matches no saved pack/);
    expect(a.card!.affects).toMatch(/^1 saved pack/);
    expect((await decide(a.card!.proposalId, "APPROVE 3")).text).toMatch(/Type "APPROVE 4"/);
    expect(await d.approval.count({ where: { status: "pending" } })).toBe(4);
    expect((await decide(a.card!.proposalId, "APPROVE 4")).text).toMatch(/^Done\. 4 items approved/);
    expect(await d.approval.count({ where: { status: "pending" } })).toBe(0);
    const logged = await d.agentAction.findMany({ where: { agent: "PILOT", action: "approvals.decide", status: "done", reversible: true } });
    expect(logged).toHaveLength(4);
    expect(logged.every((x) => x.onBehalfOf === "PILOT on behalf of Abdulrafiu")).toBe(true);
    expect((await d.pack.findMany({ where: { householdId: hh } }))[0]!.verdict).toBe("red");
    // Undo one: the alert is retracted and the pack goes back.
    const one = logged.find((x) => x.inputSummary.includes("Medix 1"))!;
    expect((await undoAction(d, BigInt(one.id), { agent: "PILOT" })).ok).toBe(true);
    expect((await d.pack.findMany({ where: { householdId: hh } }))[0]!.verdict).toBe("green");
    expect((await d.alert.findUnique({ where: { id: alerts[0]!.id } }))!.status).toBe("retracted");
  });

  it("approve the first N and reject by number", async () => {
    for (let i = 11; i <= 15; i++) await waitingAlert(i, null, `BX${i}`);
    const first = await say("approve the first 2", true);
    expect(first.card!.typedConfirm).toBe("APPROVE 2");
    await decide(first.card!.proposalId, "APPROVE 2");
    expect(await d.approval.count({ where: { status: "pending" } })).toBe(3);
    const list = (await say("What needs me?")).text;
    expect(list).toMatch(/^Waiting for you:\n1\. /);
    const rej = await say("reject 2");
    expect(rej.card!.title).toBe("Reject item 2");
    expect((await decide(rej.card!.proposalId)).text).toMatch(/^Done\./);
    expect(await d.approval.count({ where: { status: "pending" } })).toBe(2);
    expect((await say("reject 9")).text).toMatch(/There is no item 9 waiting/);
    const alerts = await say("approve all alerts");
    expect(alerts.card!.typedConfirm).toBe("APPROVE 2");
  });

  it("says plainly when there is nothing to approve", async () => {
    for (const x of await d.approval.findMany({ where: { status: "pending" } })) await d.approval.update({ where: { id: x.id }, data: { status: "rejected" } });
    expect((await say("approve all", true)).text).toBe("Nothing is waiting for approval, so there is nothing to approve.");
    const s = await say("What's the status?");
    expect(s.text).toMatch(/^All fine: nothing needs you\./);
  });
});

describe("PILOT never repeats itself", () => {
  it("the same question twice gets a different reply the second time", async () => {
    const a = await say("Which flags are on?", true);
    const b = await say("Which flags are on?");
    expect(b.text).not.toBe(a.text);
    expect(b.text).toMatch(/^Nothing has changed since my last answer at \d\d:\d\d UTC\.$/);
    const c = await say("tell me a joke");
    const e = await say("tell me a joke");
    expect(e.text).not.toBe(c.text);
    expect(e.text).toMatch(/^As before, I can't help with that/);
  });
});

describe("PILOT only repeats notes that still matter", () => {
  it("a pause note is dropped from the brief and from what needs you once the agent is resumed", async () => {
    const { notePilot, resolvePauseNotes } = await import("../src/agents/core.js");
    await notePilot(d as never, "PROBE", "I paused SCOUT and undid 3 alerts it published in the last day, because red rose.", "SCOUT");
    expect((await say("what needs me?", true)).text).toMatch(/PROBE: I paused SCOUT/);
    // An older note without `about` is matched by its wording.
    await notePilot(d as never, "CORE", "I paused SCOUT for 24 hours: 3 failures. Resume it in Agents, or ask me to.");
    expect(await resolvePauseNotes(d as never, "SCOUT")).toBe(2);
    expect((await say("what needs me?", true)).text).not.toMatch(/paused SCOUT/);
    const brief = (await h.app.inject({ method: "GET", url: "/api/admin/v2/pilot/brief", headers: headers() })).json().lines as string[];
    expect(brief.join(" ")).not.toMatch(/paused SCOUT/);
  });
});

describe("questions the live check found PILOT could not answer", () => {
  it("prices, crash-free rate, admins, open tickets and what changed each get their own answer", async () => {
    const { setPlayClient } = await import("../src/lib/play.js");
    setPlayClient({ getPrices: async () => [{ basePlanId: "monthly", regionCode: "NG", currencyCode: "NGN", amount: 1500 }, { basePlanId: "yearly", regionCode: "NG", currencyCode: "NGN", amount: 15000 }] } as never);
    setSecretOverride("admin-emails", "owner@example.org");
    await d.supportTicket.create({ data: { kind: "chat", subject: "help", status: "open" } as never });
    const price = await say("what is the price of Family Care?", true);
    expect(price.tool).toBe("prices");
    expect(price.text).toMatch(/Family Care in NG: monthly NGN 1,500, yearly NGN 15,000, with a one-month free trial/);
    const crash = await say("what is the crash-free rate?", true);
    expect(crash.tool).toBe("crash_free");
    expect(crash.text).toMatch(/crash/i);
    const admins = await say("who are the admins?", true);
    expect(admins.tool).toBe("admins");
    expect(admins.text).toMatch(/^Owners: owner@example\.org\./);
    const tickets = await say("how many support tickets are open?", true);
    expect(tickets.tool).toBe("support_open");
    expect(tickets.text).toMatch(/waiting for a person \(1 from the live chat\)/);
    const changes = await say("what changed since yesterday?", true);
    expect(changes.tool).toBe("changes");
    expect(changes.text).toMatch(/^In the last day: /);
  });
});
