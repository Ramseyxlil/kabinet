// PILOT, chief of staff. Answers come only from typed tools over live data, each with where the
// number came from, when, and a link to the page. Anything that changes something becomes a
// confirmation card; nothing happens until the owner confirms. PILOT acts through the same policy
// engine as every agent, and every action is logged as "PILOT on behalf of <owner>".
import { z } from "zod";
import type { Db } from "../lib/db.js";
import { getState } from "../lib/agents.js";
import { js, pj } from "../lib/json.js";
import { FEATURES, getControls, saveControls, type AppControls, type Feature } from "../lib/appControls.js";
import { modelClient } from "../lib/model.js";
import { recentRtdn } from "../services/billing.js";
import { toPersonOut } from "../services/persons.js";
import { triggerAgent } from "../lib/functionsClient.js";
import { act, getControl, isPaused, registerUndo, setControl, spentThisMonth, undoAction, type ActResult } from "./policy.js";
import { AGENTS, AGENT_NAMES, isAgentName, type AgentName, type Level } from "./registry.js";
import type { PilotNote } from "./core.js";
import { metricLines, ycMetrics } from "../services/metrics.js";

export type Owner = { name: string; email: string; appMemberId?: string | null };
export type Source = { from: string; at: string; link: string };
export type Card = { proposalId: string; title: string; change: string; affects: string; undoable: boolean; typedConfirm: string | null };
export type Answer = { text: string; source?: Source; card?: Card; tool: string };
export type Ctx = { d: Db; owner: Owner; conversationId: string; costs: () => Promise<Array<{ service: string; usd: number }> | null> };

const now = () => new Date().toISOString();
const src = (from: string, link: string): Source => ({ from, at: now(), link });
const days = (n: number) => new Date(Date.now() - n * 86_400_000);
const byOwner = (o: Owner) => `PILOT on behalf of ${o.name}`;

type ReadTool = { kind: "read"; describe: string; args: z.ZodTypeAny; run: (c: Ctx, a: never) => Promise<Omit<Answer, "tool">> };
type WriteTool = {
  kind: "write";
  describe: string;
  args: z.ZodTypeAny;
  /** The PILOT policy action this maps to. */
  action: string;
  card: (c: Ctx, a: never) => Promise<{ title: string; change: string; affects: string; undoable: boolean; typedConfirm?: string | null }>;
  run: (c: Ctx, a: never) => Promise<{ summary: string; undo?: { kind: string; [k: string]: unknown } }>;
};
type Tool = ReadTool | WriteTool;

const AgentArg = z.string().transform((s) => s.toUpperCase()).refine(isAgentName, "unknown agent");

export const TOOLS: Record<string, Tool> = {
  status: {
    kind: "read",
    describe: "Overall status: agents running or paused, what waits for the owner, errors in the last day",
    args: z.object({}),
    run: async ({ d }) => {
      const c = await getControl(d);
      const [pending, failed, appeals] = await Promise.all([
        d.approval.count({ where: { status: "pending" } }),
        d.agentAction.count({ where: { status: "failed", createdAt: { gte: days(1) } } }),
        d.restriction.count({ where: { appealStatus: "pending" } }),
      ]);
      const paused = AGENT_NAMES.filter((a) => isPaused(c, a));
      const fine = !c.killed && paused.length === 0 && failed === 0;
      const text = [
        c.killed ? "All agents are stopped by the kill switch." : fine ? "All fine." : "Mostly fine, with these points:",
        paused.length ? `Paused: ${paused.join(", ")}.` : null,
        failed ? `${failed} agent actions failed in the last 24 hours.` : null,
        `${pending} approvals and ${appeals} appeals wait for you.`,
      ].filter(Boolean).join(" ");
      return { text, source: src("agent controls, approvals and the agent action log", "/admin/#agents") };
    },
  },
  signups: {
    kind: "read",
    describe: "How many households joined in the last N days (default 7)",
    args: z.object({ days: z.coerce.number().int().min(1).max(365).default(7) }),
    run: async ({ d }, a: { days: number }) => {
      const n = await d.household.count({ where: { createdAt: { gte: days(a.days) }, deletedAt: null } });
      return { text: `${n} households joined in the last ${a.days} days.`, source: src("Household table, created dates", "/admin/#users") };
    },
  },
  needs_me: {
    kind: "read",
    describe: "What needs the owner: pending approvals, appeals and notes from agents",
    args: z.object({}),
    run: async ({ d }) => {
      const [approvals, appeals, notes] = await Promise.all([
        d.approval.findMany({ where: { status: "pending" }, orderBy: { createdAt: "asc" }, take: 10 }),
        d.restriction.count({ where: { appealStatus: "pending" } }),
        getState<PilotNote[]>(d, "pilot-notes", []),
      ]);
      const lines = approvals.map((x) => `- ${x.title}`);
      if (appeals) lines.push(`- ${appeals} appeals to review`);
      for (const n of notes.slice(0, 3)) lines.push(`- ${n.from}: ${n.text}`);
      return { text: lines.length ? `Waiting for you:\n${lines.join("\n")}` : "Nothing needs you right now.", source: src("Approvals, restrictions and agent notes", "/admin/#approvals") };
    },
  },
  why_alert: {
    kind: "read",
    describe: "Why SCOUT published, skipped or held an alert, found by words in its title",
    args: z.object({ query: z.string().min(2).max(100) }),
    run: async ({ d }, a: { query: string }) => {
      const words = a.query.toLowerCase().split(/\s+/).filter((w) => w.length > 2 && !["the", "about", "alert", "why", "did", "scout", "publish"].includes(w));
      const alerts = await d.alert.findMany({ orderBy: { publishedAt: "desc" }, take: 300 });
      const hit = alerts.find((x) => words.every((w) => `${x.title} ${x.products}`.toLowerCase().includes(w))) ?? alerts.find((x) => words.some((w) => x.title.toLowerCase().includes(w)));
      if (!hit) return { text: `I found no alert matching "${a.query}".`, source: src("Alert table", "/admin/#alerts") };
      const runs = await d.agentRun.findMany({ where: { refId: hit.id }, orderBy: { startedAt: "desc" }, take: 3 });
      const why = runs[0]?.reason ?? hit.triageDecision ?? "No agent decision is recorded; it was decided by hand.";
      return { text: `"${hit.title}" is ${hit.status.replace(/_/g, " ")}. Decision: ${hit.triageDecision ?? "none"}. Reason: ${why}`, source: src(`Alert ${hit.id} and SCOUT's run log`, `/admin/#alerts/${hit.id}`) };
    },
  },
  spend: {
    kind: "read",
    describe: "Azure spend this month, optionally for one service such as Speech or OpenAI",
    args: z.object({ service: z.string().max(60).optional() }),
    run: async (c, a: { service?: string }) => {
      const rows = await c.costs();
      if (!rows) return { text: "Cost Management did not answer, so I have no number. Try again in a few minutes.", source: src("Azure Cost Management", "/admin/#costs") };
      const want = a.service?.toLowerCase();
      const pick = want ? rows.filter((r) => r.service.toLowerCase().includes(want) || (want.includes("speech") && /cognitive|speech/i.test(r.service))) : rows;
      const total = Math.round(pick.reduce((s, r) => s + r.usd, 0) * 100) / 100;
      const detail = pick.sort((x, y) => y.usd - x.usd).slice(0, 5).map((r) => `${r.service} $${r.usd}`).join(", ");
      return { text: want ? `${a.service} this month: $${total}${detail ? ` (${detail})` : ""}.` : `This month so far: $${total}. Biggest: ${detail}.`, source: src("Azure Cost Management, actual cost month to date", "/admin/#costs") };
    },
  },
  metrics: {
    kind: "read",
    describe: "Investor metrics: weekly active households, growth, retention by signup week, packs checked, amber and red, recalls delivered, Family Care families, paid conversion",
    args: z.object({}),
    run: async ({ d }) => ({ text: metricLines(await ycMetrics(d)).join(String.fromCharCode(10)), source: src("Snaps, app events, households, alert matches, families and entitlements", "/admin/#home") }),
  },
  agent_costs: {
    kind: "read",
    describe: "Which agent is costing the most this month",
    args: z.object({}),
    run: async ({ d }) => {
      const rows = await Promise.all(AGENT_NAMES.map(async (a) => ({ a, usd: await spentThisMonth(d, a), budget: AGENTS[a].monthlyBudgetUsd })));
      rows.sort((x, y) => y.usd - x.usd);
      const top = rows[0]!;
      return { text: top.usd ? `${top.a} costs the most: $${top.usd} of its $${top.budget} budget. Next: ${rows.slice(1, 3).map((r) => `${r.a} $${r.usd}`).join(", ")}.` : "No agent has spent anything this month.", source: src("Agent spend recorded by the policy engine", "/admin/#agents") };
    },
  },
  appeals: {
    kind: "read",
    describe: "Appeals against SHIELD restrictions, by status, in the last N days",
    args: z.object({ status: z.enum(["pending", "rejected", "upheld", "any"]).default("any"), days: z.coerce.number().int().min(1).max(90).default(7) }),
    run: async ({ d }, a: { status: string; days: number }) => {
      const rows = await d.restriction.findMany({ where: { appealText: { not: null }, createdAt: { gte: days(a.days) }, ...(a.status === "any" ? {} : { appealStatus: a.status }) }, orderBy: { createdAt: "desc" }, take: 20 });
      if (!rows.length) return { text: `No ${a.status === "any" ? "" : `${a.status} `}appeals in the last ${a.days} days.`, source: src("Restriction table", "/admin/#shield") };
      return { text: `${rows.length} ${a.status === "any" ? "" : `${a.status} `}appeals in the last ${a.days} days:\n${rows.map((r) => `- ${r.kind}: ${r.reason} (${r.appealStatus}${r.appealDecidedBy ? ` by ${r.appealDecidedBy}` : ""})`).join("\n")}`, source: src("Restriction table", "/admin/#shield") };
    },
  },
  last_rtdn: {
    kind: "read",
    describe: "Whether the last Google Play notification (RTDN) arrived and when",
    args: z.object({}),
    run: async ({ d }) => {
      const r = (await recentRtdn(d, 1))[0];
      if (!r) return { text: "No Play notification has arrived yet.", source: src("play_rtdn events", "/admin/#money") };
      const hours = Math.round((Date.now() - new Date(r.at!).getTime()) / 3_600_000);
      return { text: `Yes. The last Play notification arrived ${hours < 1 ? "less than an hour" : `${hours} hours`} ago (${r.kind ?? r.type ?? "notification"}).`, source: src("play_rtdn events", "/admin/#money") };
    },
  },
  agents: {
    kind: "read",
    describe: "The agent roster: who is running or paused, and their jobs",
    args: z.object({}),
    run: async ({ d }) => {
      const c = await getControl(d);
      return { text: AGENT_NAMES.map((a) => `${a} (${AGENTS[a].role}): ${isPaused(c, a) ? "paused" : c.killed ? "stopped" : "running"}`).join("\n"), source: src("Agent registry and controls", "/admin/#agents") };
    },
  },
  agent_log: {
    kind: "read",
    describe: "The last actions of one agent",
    args: z.object({ agent: AgentArg, take: z.coerce.number().int().min(1).max(20).default(5) }),
    run: async ({ d }, a: { agent: AgentName; take: number }) => {
      const rows = await d.agentAction.findMany({ where: { agent: a.agent }, orderBy: { createdAt: "desc" }, take: a.take });
      return { text: rows.length ? rows.map((r) => `#${r.id} ${r.createdAt.toISOString().slice(0, 16)} ${r.action} ${r.status}: ${r.result ?? r.reason}`).join("\n") : `${a.agent} has done nothing yet.`, source: src(`${a.agent}'s action log`, `/admin/#agents/${a.agent}`) };
    },
  },
  flags: {
    kind: "read",
    describe: "Which feature flags are on or off",
    args: z.object({}),
    run: async ({ d }) => {
      const c = await getControls(d, 0);
      return { text: FEATURES.map((f) => `${f}: ${c.features[f].on ? "on" : "off"}${c.features[f].allowList?.length ? ` (plus ${c.features[f].allowList!.length} listed accounts)` : ""}`).join("\n"), source: src("App controls", "/admin/#flags") };
    },
  },

  // ---------------- Changes: a card first, nothing until Confirm ----------------
  set_flag: {
    kind: "write",
    action: "flags.set",
    describe: "Turn a feature flag on or off for everyone",
    args: z.object({ flag: z.enum(FEATURES as unknown as [Feature, ...Feature[]]), on: z.boolean() }),
    card: async ({ d }, a: { flag: Feature; on: boolean }) => {
      if (a.flag === "paywall_family_care" && a.on) throw new PilotRefusal("The paywall can only be turned on for everyone in Mission control, not through me. I can turn it on for your account only.");
      const c = await getControls(d, 0);
      return { title: `${a.on ? "Turn on" : "Turn off"} ${a.flag}`, change: `${a.flag}: ${c.features[a.flag].on ? "on" : "off"} to ${a.on ? "on" : "off"}`, affects: "Everyone using the app", undoable: true };
    },
    run: async ({ d }, a: { flag: Feature; on: boolean }) => {
      const c = await getControls(d, 0);
      const before = c.features[a.flag];
      await saveControls(d, { ...c, features: { ...c.features, [a.flag]: { ...before, on: a.on } } } as AppControls);
      return { summary: `${a.flag} turned ${a.on ? "on" : "off"}`, undo: { kind: "flag", flag: a.flag, before } };
    },
  },
  paywall_self: {
    kind: "write",
    action: "flags.paywall_self",
    describe: "Turn the paywall on or off for the owner's own app account only",
    args: z.object({ on: z.boolean() }),
    card: async ({ owner }, a: { on: boolean }) => {
      if (!owner.appMemberId) throw new PilotRefusal("I could not find a Kabinet app account for your email, so there is no account to turn it on for.");
      return { title: `Paywall ${a.on ? "on" : "off"} for your account only`, change: `Your app account ${a.on ? "joins" : "leaves"} the paywall test list. The paywall stays off for everyone else.`, affects: "Only your account", undoable: true };
    },
    run: async ({ d, owner }, a: { on: boolean }) => {
      const c = await getControls(d, 0);
      const f = c.features.paywall_family_care;
      const list = new Set(f.allowList ?? []);
      if (a.on) list.add(owner.appMemberId!);
      else list.delete(owner.appMemberId!);
      // The flag stays off for everyone else; paywallOnFor() counts the allow list on its own.
      await saveControls(d, { ...c, features: { ...c.features, paywall_family_care: { ...f, allowList: [...list] } } } as AppControls);
      return { summary: `paywall ${a.on ? "on" : "off"} for the owner's account`, undo: { kind: "flag", flag: "paywall_family_care", before: f } };
    },
  },
  pause_agent: {
    kind: "write",
    action: "agents.pause",
    describe: "Pause an agent, until a time (ISO date-time) or until resumed",
    args: z.object({ agent: AgentArg, until: z.string().datetime({ offset: true }).nullable().optional() }),
    card: async (_c, a: { agent: AgentName; until?: string | null }) => ({ title: `Pause ${a.agent}`, change: `${a.agent} stops acting ${a.until ? `until ${new Date(a.until).toUTCString()}` : "until you resume it"}`, affects: `${AGENTS[a.agent].role}: ${AGENTS[a.agent].job.split(".")[0]}`, undoable: true }),
    run: async ({ d }, a: { agent: AgentName; until?: string | null }) => {
      const before = (await getControl(d)).paused[a.agent];
      await setControl(d, { kind: "owner", who: "PILOT" }, (c) => ({ ...c, paused: { ...c.paused, [a.agent]: a.until ?? null } }), "pause");
      return { summary: `${a.agent} paused${a.until ? ` until ${a.until}` : ""}`, undo: { kind: "pause", agent: a.agent, before: before === undefined ? "none" : before } };
    },
  },
  resume_agent: {
    kind: "write",
    action: "agents.pause",
    describe: "Resume a paused agent",
    args: z.object({ agent: AgentArg }),
    card: async (_c, a: { agent: AgentName }) => ({ title: `Resume ${a.agent}`, change: `${a.agent} starts acting again`, affects: AGENTS[a.agent].role, undoable: true }),
    run: async ({ d }, a: { agent: AgentName }) => {
      const before = (await getControl(d)).paused[a.agent];
      await setControl(d, { kind: "owner", who: "PILOT" }, (c) => {
        delete c.paused[a.agent];
        return c;
      }, "pause");
      return { summary: `${a.agent} resumed`, undo: { kind: "pause", agent: a.agent, before: before === undefined ? "none" : before } };
    },
  },
  run_agent: {
    kind: "write",
    action: "agents.run",
    describe: "Ask an agent to run now",
    args: z.object({ agent: AgentArg }),
    card: async ({ d }, a: { agent: AgentName }) => {
      if (isPaused(await getControl(d), a.agent)) throw new PilotRefusal(`${a.agent} is paused. Resume it first.`);
      return { title: `Run ${a.agent} now`, change: `${a.agent} runs its usual job once, now`, affects: AGENTS[a.agent].job.split(".")[0]!, undoable: false };
    },
    run: async (_c, a: { agent: AgentName }) => {
      triggerAgent({ agent: `run:${a.agent}` });
      return { summary: `${a.agent} asked to run` };
    },
  },
  undo_last: {
    kind: "write",
    action: "agents.undo",
    describe: "Undo the last reversible thing an agent did",
    args: z.object({ agent: AgentArg }),
    card: async ({ d }, a: { agent: AgentName }) => {
      const last = await lastUndoable(d, a.agent);
      if (!last) throw new PilotRefusal(`${a.agent} has nothing that can be undone.`);
      return { title: `Undo ${a.agent}'s last action`, change: `Undo #${last.id}: ${last.action}, ${last.result ?? ""}`, affects: "What that action changed", undoable: false };
    },
    run: async ({ d, owner, conversationId }, a: { agent: AgentName }) => {
      const last = await lastUndoable(d, a.agent);
      if (!last) throw new Error("nothing to undo");
      const r = await undoAction(d, BigInt(last.id), { agent: "PILOT", onBehalfOf: byOwner(owner), conversationId });
      if (!r.ok) throw new Error(r.message);
      return { summary: r.message };
    },
  },
  draft_broadcast: {
    kind: "write",
    action: "broadcast.draft",
    describe: "Draft a broadcast to app users about a topic. It is saved as a draft and not sent.",
    args: z.object({ topic: z.string().min(3).max(200) }),
    card: async (_c, a: { topic: string }) => ({ title: "Draft a broadcast", change: `A draft about "${a.topic}" is saved in Broadcasts for you to edit and send`, affects: "Nobody until you send it", undoable: true }),
    run: async ({ d, owner }, a: { topic: string }) => {
      const r = await modelClient().json<{ titleEn: string; bodyEn: string; titlePcm: string; bodyPcm: string }>({
        system: "You write short, calm in-app announcements for Kabinet, a medicine safety app in Nigeria. Plain words, no medical advice, no promises, no exclamation marks, no em dashes. Title under 60 characters, body under 300. Pidgin versions too.",
        parts: [{ type: "text", text: `Topic: ${a.topic}` }],
        schemaName: "broadcast",
        schema: { type: "object", additionalProperties: false, required: ["titleEn", "bodyEn", "titlePcm", "bodyPcm"], properties: { titleEn: { type: "string" }, bodyEn: { type: "string" }, titlePcm: { type: "string" }, bodyPcm: { type: "string" } } },
        maxTokens: 400,
      });
      const clip = (s: string, n: number) => s.replace(new RegExp(String.fromCharCode(0x2014), "g"), ",").slice(0, n);
      const row = await d.broadcast.create({ data: { createdBy: byOwner(owner), titleEn: clip(r.data.titleEn, 200), titlePcm: clip(r.data.titlePcm, 200), bodyEn: clip(r.data.bodyEn, 1000), bodyPcm: clip(r.data.bodyPcm, 1000), status: "draft" } });
      return { summary: `draft broadcast ${row.id}: ${clip(r.data.titleEn, 80)}`, undo: { kind: "broadcast_draft", id: row.id } };
    },
  },
  approve_release: {
    kind: "write",
    action: "release.approve",
    describe: "Approve a production release by version, for FORGE",
    args: z.object({ version: z.string().regex(/^v?\d+\.\d+\.\d+$/) }),
    card: async (_c, a: { version: string }) => {
      const v = a.version.replace(/^v/, "");
      return { title: `Approve release v${v} for production`, change: `FORGE may promote v${v} from testing to production`, affects: "Everyone who installs or updates the app", undoable: false, typedConfirm: `v${v}` };
    },
    run: async ({ d, owner }, a: { version: string }) => {
      const v = a.version.replace(/^v/, "");
      const key = "release-approvals";
      const list = await getState<Array<{ version: string; by: string; at: string }>>(d, key, []);
      const { setState } = await import("../lib/agents.js");
      await setState(d, key, [{ version: v, by: owner.email, at: now() }, ...list].slice(0, 20));
      return { summary: `v${v} approved for production by ${owner.name}` };
    },
  },
  reveal_health: {
    kind: "write",
    action: "health.reveal",
    describe: "Show the health details of a household, found by app account id, with a reason the owner typed",
    args: z.object({ memberId: z.string().uuid(), reason: z.string().min(10).max(500) }),
    card: async (_c, a: { memberId: string; reason: string }) => ({ title: "Show health details", change: `Health details of account ${a.memberId.slice(0, 8)} are shown to you once`, affects: "That household's privacy; the reveal and your reason are logged", undoable: false, typedConfirm: a.reason }),
    run: async ({ d }, a: { memberId: string; reason: string }) => {
      const m = await d.member.findUnique({ where: { id: a.memberId } });
      if (!m) throw new Error("no such account");
      const persons = await Promise.all((await d.person.findMany({ where: { householdId: m.householdId, deletedAt: null } })).map(toPersonOut));
      revealed.set(a.memberId, persons);
      return { summary: `health shown for household ${m.householdId.slice(0, 8)}: ${a.reason}` };
    },
  },
  set_permission: {
    kind: "write",
    action: "agents.permissions",
    describe: "Change one agent's permission for one action: allow or block it, or set its autonomy level",
    args: z.object({ agent: AgentArg, action: z.string().min(3).max(60), allowed: z.boolean().optional(), level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional() }),
    card: async (_c, a: { agent: AgentName; action: string; allowed?: boolean; level?: Level }) => {
      if (a.agent === "PILOT" || a.agent === "CORE") throw new PilotRefusal("PILOT's and CORE's permissions can only be changed in Mission control.");
      if (!AGENTS[a.agent].tools[a.action]) throw new PilotRefusal(`${a.action} is not one of ${a.agent}'s tools.`);
      return { title: `Change ${a.agent}'s permission for ${a.action}`, change: `${a.allowed === false ? "blocked" : a.allowed ? "allowed" : ""}${a.level ? ` level ${a.level}` : ""}`.trim(), affects: `What ${a.agent} may do`, undoable: true, typedConfirm: a.agent };
    },
    run: async ({ d }, a: { agent: AgentName; action: string; allowed?: boolean; level?: Level }) => {
      const before = (await getControl(d)).overrides[a.agent]?.[a.action] ?? null;
      await setControl(d, { kind: "owner", who: "PILOT" }, (c) => ({ ...c, overrides: { ...c.overrides, [a.agent]: { ...c.overrides[a.agent], [a.action]: { ...(a.allowed !== undefined ? { allowed: a.allowed } : {}), ...(a.level ? { level: a.level } : {}) } } } }), "permissions");
      return { summary: `${a.agent} ${a.action} permission changed`, undo: { kind: "permission", agent: a.agent, action: a.action, before } };
    },
  },
};

export class PilotRefusal extends Error {}

/** Health details revealed through PILOT, held in memory for the one answer that shows them. */
const revealed = new Map<string, unknown>();

async function lastUndoable(d: Db, agent: AgentName) {
  const rows = await d.agentAction.findMany({ where: { agent, status: "done", reversible: true }, orderBy: { createdAt: "desc" }, take: 20 });
  for (const r of rows) if (!(await d.agentAction.findFirst({ where: { undoOf: Number(r.id), status: "done" } }))) return r;
  return null;
}

registerUndo("flag", async (d, u) => {
  const c = await getControls(d, 0);
  await saveControls(d, { ...c, features: { ...c.features, [u.flag as Feature]: u.before } } as AppControls);
  return `${String(u.flag)} put back as it was`;
});
registerUndo("broadcast_draft", async (d, u) => {
  await d.broadcast.updateMany({ where: { id: String(u.id), status: "draft" }, data: { status: "discarded" } });
  return "draft discarded";
});
registerUndo("permission", async (d, u) => {
  await setControl(d, { kind: "owner", who: "undo" }, (c) => {
    const agent = u.agent as AgentName;
    const m = { ...c.overrides[agent] };
    if (u.before) m[String(u.action)] = u.before as never;
    else delete m[String(u.action)];
    return { ...c, overrides: { ...c.overrides, [agent]: m } };
  }, "permissions");
  return `${String(u.agent)} ${String(u.action)} permission put back`;
});

// ---------------- Routing a question to one tool ----------------

export type Route = { tool: string; args: Record<string, unknown> } | null;
export type Router = (text: string) => Promise<Route>;

const AGENT_RE = new RegExp(`\\b(${AGENT_NAMES.join("|")})\\b`, "i");
const agentIn = (t: string) => t.match(AGENT_RE)?.[1]?.toUpperCase();
const flagIn = (t: string) => {
  // Longest name first, so "paywall_family_care" is not read as "family_care".
  const l = t.toLowerCase().replace(/[\s-]+/g, "_");
  return [...FEATURES].sort((a, b) => b.length - a.length).find((f) => l.includes(f));
};

/** Until tomorrow 9am (WAT) and similar, as an ISO time. */
export function untilFrom(text: string, nowAt = new Date()): string | null {
  const m = text.match(/until (tomorrow|today)?\s*(?:at\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (!m) return null;
  let h = Number(m[2]);
  if (m[4]?.toLowerCase() === "pm" && h < 12) h += 12;
  if (m[4]?.toLowerCase() === "am" && h === 12) h = 0;
  const wat = new Date(nowAt.getTime() + 3_600_000);
  const day = new Date(Date.UTC(wat.getUTCFullYear(), wat.getUTCMonth(), wat.getUTCDate() + (m[1]?.toLowerCase() === "tomorrow" ? 1 : 0), h - 1, Number(m[3] ?? 0)));
  return day.toISOString();
}

/** Plain phrasings PILOT knows without a model. Anything else goes to the model router. */
export const keywordRouter: Router = async (raw) => {
  const t = raw.trim();
  const l = t.toLowerCase();
  const agent = agentIn(t);
  if (/^(what'?s|what is) (the )?status|how are things|all good\??$/.test(l)) return { tool: "status", args: {} };
  if (/what needs me|anything (for|need) me|waiting for me/.test(l)) return { tool: "needs_me", args: {} };
  if (/\b(metrics|kpis?|retention|growth|traction|investor|yc)\b/.test(l)) return { tool: "metrics", args: {} };
  if (/how many (?:new )?(households|families|people|users).*(joined|signed up|new)/.test(l)) {
    const n = l.match(/last (\d+) days/)?.[1];
    return { tool: "signups", args: { days: n ? Number(n) : l.includes("month") ? 30 : l.includes("today") ? 1 : 7 } };
  }
  if (/why did scout|why was .*alert|alert about/.test(l)) return { tool: "why_alert", args: { query: l.replace(/.*alert about (the )?/, "").replace(/[?.]/g, "").trim() || l } };
  if (/which agent.*(cost|spend|expensive)/.test(l)) return { tool: "agent_costs", args: {} };
  if (/(what did we spend|spend|cost).*(this month|so far)|how much.*(spend|cost)/.test(l)) {
    const svc = t.match(/on ([A-Za-z ]+?) this month/i)?.[1] ?? t.match(/spend on ([A-Za-z ]+)/i)?.[1];
    return { tool: "spend", args: svc ? { service: svc.trim() } : {} };
  }
  if (/appeals?/.test(l) && /shield|appeal/.test(l)) return { tool: "appeals", args: { status: l.includes("reject") ? "rejected" : l.includes("pending") ? "pending" : l.includes("upheld") ? "upheld" : "any", days: l.includes("month") ? 30 : 7 } };
  if (/(play|rtdn).*(notification|arrive)|last play notification/.test(l)) return { tool: "last_rtdn", args: {} };
  if (/^undo/.test(l) && agent) return { tool: "undo_last", args: { agent } };
  if (/^(pause|stop)\b/.test(l) && agent) return { tool: "pause_agent", args: { agent, until: untilFrom(t) } };
  if (/^(resume|unpause|restart)\b/.test(l) && agent) return { tool: "resume_agent", args: { agent } };
  if (/^run\b/.test(l) && agent) return { tool: "run_agent", args: { agent } };
  if (/paywall.*(my account|for me)|(my account|for me).*paywall/.test(l)) return { tool: "paywall_self", args: { on: !/off|disable/.test(l) } };
  if (/^(disable|turn off|switch off|enable|turn on|switch on)\b/.test(l)) {
    const flag = flagIn(t);
    if (flag) return { tool: "set_flag", args: { flag, on: /^(enable|turn on|switch on)/.test(l) } };
  }
  if (/^approve\b.*\bv?\d+\.\d+\.\d+/.test(l)) return { tool: "approve_release", args: { version: l.match(/v?\d+\.\d+\.\d+/)![0] } };
  if (/^draft (a )?broadcast/.test(l)) return { tool: "draft_broadcast", args: { topic: t.replace(/^draft (a )?broadcast (about )?/i, "").trim() } };
  if (/(which|what) flags|flags (on|off)/.test(l)) return { tool: "flags", args: {} };
  if (/(list|show) (the )?agents|agent roster/.test(l)) return { tool: "agents", args: {} };
  if (agent && /(what did|last actions|log|doing)/.test(l)) return { tool: "agent_log", args: { agent } };
  return null;
};

/** The model only picks a tool and its arguments from the catalogue. Numbers always come from the tool. */
export const modelRouter: Router = async (text) => {
  const names = Object.keys(TOOLS);
  const catalogue = names.map((n) => `${n}: ${TOOLS[n]!.describe}`).join("\n");
  const r = await modelClient().json<{ tool: string; args_json: string }>({
    system: `You route the owner's message to exactly one tool of Kabinet's admin copilot, or "none". Tools:\n${catalogue}\nAgents: ${AGENT_NAMES.join(", ")}. Flags: ${FEATURES.join(", ")}. Reply with the tool name and its arguments as a JSON object string. Never invent numbers. Times are West Africa Time; give ISO date-times with +01:00.`,
    parts: [{ type: "text", text: `Today is ${now()}. Message: ${text.slice(0, 1000)}` }],
    schemaName: "route",
    schema: { type: "object", additionalProperties: false, required: ["tool", "args_json"], properties: { tool: { type: "string", enum: [...names, "none"] }, args_json: { type: "string" } } },
    maxTokens: 200,
  });
  if (r.data.tool === "none" || !TOOLS[r.data.tool]) return null;
  return { tool: r.data.tool, args: pj<Record<string, unknown>>(r.data.args_json, {}) };
};

let router: Router = async (t) => (await keywordRouter(t)) ?? (await modelRouter(t).catch(() => null));
export function setPilotRouter(r: Router): void {
  router = r;
}

const HELP = 'I can answer things like "What\'s the status?", "What needs me?", "How many households joined this week?", "Which agent is costing the most?", "Did the last Play notification arrive?", and make changes after you confirm, like "Pause SHIELD until tomorrow 9am" or "Disable Family Care".';

/** One owner message: answer from a read tool at once, or return a confirmation card for a change. */
/** Where the owner is in Mission control, so "pause this agent" works on an agent's page. */
export type PageContext = { page?: string; agent?: string };

export function withContext(text: string, ctx?: PageContext): string {
  const agent = ctx?.agent?.toUpperCase();
  if (!agent || !isAgentName(agent)) return text;
  return text.replace(/\b(this|that) agent\b/gi, agent).replace(/^(pause|resume|run|undo the last thing)\s*(it|now)?\s*$/i, (_m, v) => `${v} ${agent}`);
}

export async function ask(c: Ctx, text: string, context?: PageContext): Promise<Answer> {
  await c.d.pilotTurn.create({ data: { conversationId: c.conversationId, role: "owner", text: text.slice(0, 4000) } });
  const answer = await answerFor(c, withContext(text, context));
  await c.d.pilotTurn.create({ data: { conversationId: c.conversationId, role: "pilot", text: answer.text.slice(0, 4000), tools: js([answer.tool]) } });
  return answer;
}

async function answerFor(c: Ctx, text: string): Promise<Answer> {
  const route = await router(text);
  if (!route) return { text: `I am not sure what you mean. ${HELP}`, tool: "none" };
  const tool = TOOLS[route.tool];
  if (!tool) return { text: HELP, tool: "none" };
  const parsed = tool.args.safeParse(route.args);
  if (!parsed.success) return { text: `I need a bit more: ${parsed.error.issues.map((i) => `${i.path.join(".") || "input"} ${i.message}`).join("; ")}.`, tool: route.tool };
  try {
    if (tool.kind === "read") {
      const r = await act(c.d, { agent: "PILOT", action: `read.${route.tool}`, input: route.tool, reason: "Owner asked", onBehalfOf: byOwner(c.owner), conversationId: c.conversationId }, async () => ({ result: await tool.run(c, parsed.data as never), summary: `answered ${route.tool}` }));
      if (r.status !== "done") return { text: `I could not answer: ${r.reason}.`, tool: route.tool };
      return { ...r.result, tool: route.tool };
    }
    const card = await tool.card(c, parsed.data as never);
    const p = await c.d.pilotProposal.create({ data: { conversationId: c.conversationId, tool: route.tool, args: js(parsed.data), card: js(card), typedConfirm: card.typedConfirm ?? null, expiresAt: new Date(Date.now() + 15 * 60_000) } });
    const typed = card.typedConfirm ? ` Type "${card.typedConfirm}" to confirm.` : "";
    return { text: `${card.title}. ${card.change}. Affects: ${card.affects}. ${card.undoable ? "Can be undone." : "Cannot be undone."}${typed}`, card: { proposalId: p.id, title: card.title, change: card.change, affects: card.affects, undoable: card.undoable, typedConfirm: card.typedConfirm ?? null }, tool: route.tool };
  } catch (e) {
    if (e instanceof PilotRefusal) return { text: e.message, tool: route.tool };
    throw e;
  }
}

/** Confirm or cancel a card. Level 3 cards and permission changes need the typed text. */
export async function decideCard(c: Ctx, proposalId: string, decision: "confirm" | "cancel", typed?: string): Promise<Answer> {
  const p = await c.d.pilotProposal.findFirst({ where: { id: proposalId, conversationId: c.conversationId } });
  if (!p || p.status !== "pending") return { text: "That card is no longer open.", tool: "none" };
  if (p.expiresAt < new Date()) {
    await c.d.pilotProposal.update({ where: { id: p.id }, data: { status: "expired", decidedAt: new Date() } });
    return { text: "That card expired. Ask me again.", tool: p.tool };
  }
  if (decision === "cancel") {
    await c.d.pilotProposal.update({ where: { id: p.id }, data: { status: "cancelled", decidedAt: new Date() } });
    return { text: "Cancelled. Nothing changed.", tool: p.tool };
  }
  if (p.typedConfirm && (typed ?? "").trim() !== p.typedConfirm) return { text: `Type "${p.typedConfirm}" exactly to confirm.`, tool: p.tool };
  const tool = TOOLS[p.tool] as WriteTool;
  const args = tool.args.parse(pj(p.args, {}));
  await c.d.pilotProposal.update({ where: { id: p.id }, data: { status: "confirmed", decidedAt: new Date() } });
  const r: ActResult<{ summary: string }> = await act(c.d, { agent: "PILOT", action: tool.action, input: `${p.tool} ${js(args).slice(0, 300)}`, reason: `Owner confirmed card ${p.id}`, onBehalfOf: byOwner(c.owner), conversationId: c.conversationId, ownerConfirmed: true }, async () => {
    const out = await tool.run(c, args as never);
    return { result: out, summary: out.summary, ...(out.undo ? { undo: out.undo } : {}) };
  });
  await c.d.auditLog.create({ data: { actor: byOwner(c.owner).slice(0, 200), action: `pilot.${p.tool}`, target: p.id, reason: r.status === "done" ? r.result.summary.slice(0, 1000) : r.reason.slice(0, 1000) } });
  if (r.status !== "done") return { text: `That did not go through: ${r.reason}.`, tool: p.tool };
  if (p.tool === "reveal_health") {
    const persons = revealed.get(String((args as { memberId: string }).memberId));
    revealed.delete(String((args as { memberId: string }).memberId));
    return { text: `Done. ${r.result.summary}.\n${JSON.stringify(persons, null, 1).slice(0, 3500)}`, tool: p.tool, source: src("Person table, decrypted once for this answer", "/admin/#users") };
  }
  return { text: `Done. ${r.result.summary}.`, tool: p.tool, source: src(`Agent action #${r.actionId}`, "/admin/#agents/PILOT") };
}

/** The three-line brief when Mission control opens: all fine or not, what needs the owner, one thing worth knowing. */
export async function brief(c: Ctx): Promise<{ lines: [string, string, string]; source: Source }> {
  const status = await (TOOLS.status as ReadTool).run(c, {} as never);
  const [approvals, appeals, notes, joined] = await Promise.all([
    c.d.approval.count({ where: { status: "pending" } }),
    c.d.restriction.count({ where: { appealStatus: "pending" } }),
    getState<PilotNote[]>(c.d, "pilot-notes", []),
    c.d.household.count({ where: { createdAt: { gte: days(7) }, deletedAt: null } }),
  ]);
  const first = status.text.split(". ")[0]!.replace(/\.$/, "") + ".";
  const needs = approvals + appeals ? `${approvals} approvals and ${appeals} appeals need you.` : "Nothing needs you.";
  const worth = notes[0] && Date.now() - new Date(notes[0].at).getTime() < 3 * 86_400_000 ? `${notes[0].from}: ${notes[0].text}` : `${joined} households joined this week.`;
  return { lines: [first, needs, worth], source: src("Agent controls, approvals, appeals and households", "/admin/#home") };
}
