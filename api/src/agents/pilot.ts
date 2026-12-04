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
import { openNotes, resolvePauseNotes, type PilotNote } from "./core.js";
import { metricLines, ycMetrics } from "../services/metrics.js";

export type Owner = { name: string; email: string; appMemberId?: string | null };
export type Source = { from: string; at: string; link: string };
export type Card = { proposalId: string; title: string; change: string; affects: string; undoable: boolean; typedConfirm: string | null };
export type Answer = { text: string; source?: Source; card?: Card; tool: string };
export type Ctx = { d: Db; owner: Owner; conversationId: string; costs: () => Promise<Array<{ service: string; usd: number }> | null> };

const now = () => new Date().toISOString();
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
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
      // Never "All fine" while anything waits for the owner: that comes first.
      const waiting = pending + appeals;
      const fine = !c.killed && paused.length === 0 && failed === 0 && waiting === 0;
      const text = [
        waiting ? `${plural(pending, "approval")} and ${plural(appeals, "appeal")} need you.` : null,
        c.killed ? "All agents are stopped by the kill switch." : fine ? "All fine: nothing needs you." : null,
        paused.length ? `Paused: ${paused.join(", ")}.` : null,
        failed ? `${failed} agent actions failed in the last 24 hours.` : null,
        !c.killed && !paused.length && !failed && waiting ? "Agents are running normally." : null,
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
      // Numbered, so "approve 2" or "reject 3" refer to these.
      const lines = approvals.map((x, i) => `${i + 1}. ${x.title}`);
      if (appeals) lines.push(`- ${appeals} appeals to review`);
      for (const n of openNotes(notes).slice(0, 3)) lines.push(`- ${n.from}: ${n.text}`);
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
      if (!rows) {
        // No breakdown (Cost Management limits queries): the ops agent's hourly total still answers.
        const mtd = await getState<{ at: string; mtd: number } | null>(c.d, "cost-mtd", null);
        if (mtd) {
          const age = Math.max(1, Math.round((Date.now() - new Date(mtd.at).getTime()) / 60_000));
          return { text: `This month so far: $${Math.round(mtd.mtd * 100) / 100} (read ${age} minutes ago). Cost Management is busy, so there is no breakdown by service right now; ask again in an hour for one.`, source: src("Azure Cost Management, month-to-date total read by the ops agent", "/admin/#costs") };
        }
        return { text: "Cost Management did not answer, so I have no number. Try again in a few minutes.", source: src("Azure Cost Management", "/admin/#costs") };
      }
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
  prices: {
    kind: "read",
    describe: "Family Care prices in Google Play: monthly and yearly, by region, and the free trial",
    args: z.object({ region: z.string().length(2).optional() }),
    run: async (_c, a: { region?: string }) => {
      const { getControls } = await import("../lib/appControls.js");
      const { play } = await import("../lib/play.js");
      const c = await getControls(undefined, 0);
      const prices = await play().getPrices(c.billing.productId);
      const region = (a.region ?? "NG").toUpperCase();
      const here = prices.filter((p) => p.regionCode === region);
      const fmt = (p: { basePlanId: string; currencyCode: string; amount: number }) => `${p.basePlanId} ${p.currencyCode} ${p.amount.toLocaleString("en-NG")}`;
      const text = here.length
        ? `Family Care in ${region}: ${here.map(fmt).join(", ")}, with a one-month free trial for new subscribers. ${prices.length} regional prices in all. The paywall is ${c.features.paywall_family_care?.on ? "on" : "off"}.`
        : `There is no Family Care price for ${region}. ${prices.length} regional prices are set.`;
      return { text, source: src("Google Play, subscription family_care", "/admin/#settings") };
    },
  },
  crash_free: {
    kind: "read",
    describe: "Crash-free rate: the share of active households with no app crash in the last 7 days",
    args: z.object({}),
    run: async ({ d }) => {
      const { crashFreeRate } = await import("../services/metrics.js");
      const r = await crashFreeRate(d);
      const crashes = await d.clientError.count({ where: { code: { startsWith: "K-CRASH-" }, createdAt: { gte: days(7) } } });
      return {
        text: r === null ? `No real household used the app in the last 7 days, so there is no crash-free rate yet. Crash reports this week: ${crashes}.` : `Crash-free households this week: ${Math.round(r * 1000) / 10}%. Crash reports this week: ${crashes}.`,
        source: src("App crash reports (K-CRASH-APP) and active households, test traffic left out", "/admin/#home"),
      };
    },
  },
  admins: {
    kind: "read",
    describe: "Who can sign in to Mission control: the owners, pharmacists and support staff",
    args: z.object({}),
    run: async ({ d }) => {
      const { getSecret } = await import("../lib/azure.js");
      const owners = (await getSecret("admin-emails").catch(() => "")).split(",").map((x) => x.trim()).filter(Boolean);
      const roles = await d.adminRole.findMany({ select: { email: true, role: true } }).catch(() => [] as Array<{ email: string; role: string }>);
      const of = (r: string) => roles.filter((x) => x.role === r).map((x) => x.email);
      const list = (xs: string[]) => (xs.length ? xs.join(", ") : "none");
      return { text: `Owners: ${list(owners)}. Pharmacists (rules only): ${list(of("pharmacist"))}. Support (no health data): ${list(of("support"))}.`, source: src("Admin owner list and roles", "/admin/#settings") };
    },
  },
  support_open: {
    kind: "read",
    describe: "Open support tickets and live chats waiting for a person",
    args: z.object({}),
    run: async ({ d }) => {
      const open = await d.supportTicket.findMany({ where: { status: "open" }, select: { kind: true, createdAt: true }, orderBy: { createdAt: "asc" } });
      const chats = open.filter((t) => t.kind === "chat").length;
      const oldest = open[0] ? Math.round((Date.now() - open[0].createdAt.getTime()) / 3_600_000) : null;
      return {
        text: open.length ? `${plural(open.length, "ticket")} waiting for a person (${chats} from the live chat). The oldest has waited ${oldest} hours.` : "No support ticket is waiting for a person.",
        source: src("Support tickets with status open", "/admin/#people"),
      };
    },
  },
  changes: {
    kind: "read",
    describe: "What changed in the last day: alerts published, approvals decided, agent actions, new households and checks",
    args: z.object({}),
    run: async ({ d }) => {
      const since = days(1);
      const [published, decided, actions, households, snaps] = await Promise.all([
        d.alert.count({ where: { status: "approved", reviewedAt: { gte: since } } }),
        d.approval.count({ where: { status: { in: ["approved", "rejected"] }, decidedAt: { gte: since } } }).catch(() => 0),
        d.agentAction.findMany({ where: { createdAt: { gte: since }, action: { not: "agent.run" } }, select: { agent: true } }),
        d.household.count({ where: { createdAt: { gte: since }, deletedAt: null } }),
        d.snap.count({ where: { createdAt: { gte: since } } }),
      ]);
      const by: Record<string, number> = {};
      for (const a of actions) by[a.agent] = (by[a.agent] ?? 0) + 1;
      const top = Object.entries(by).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([a, n]) => `${a} ${n}`).join(", ");
      return {
        text: `In the last day: ${plural(published, "alert")} published, ${plural(decided, "approval")} decided, ${plural(actions.length, "agent action")}${top ? ` (${top})` : ""}, ${plural(households, "new household")} and ${plural(snaps, "check")} (test checks included).`,
        source: src("Alerts, approvals, the agent action log, households and snaps", "/admin/#home"),
      };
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
  approve_items: {
    kind: "write",
    action: "approvals.decide",
    describe: "Approve waiting items in Approvals: all of them, all alerts, the first N, or one by its number",
    args: z.object({ scope: z.enum(["all", "alerts", "first", "one"]), count: z.coerce.number().int().min(1).max(500).optional() }),
    card: async ({ d }, a: { scope: "all" | "alerts" | "first" | "one"; count?: number }) => {
      const items = await pick(d, a);
      if (!items.length) throw new PilotRefusal(a.scope === "one" ? `There is no item ${a.count} waiting. Ask "what needs me?" to see the numbered list.` : "Nothing is waiting for approval, so there is nothing to approve.");
      const lines = await Promise.all(items.map(async (x, i) => `${i + 1}. ${await describeItem(d, x)}`));
      const packs = (await Promise.all(items.map((x) => affected(d, x)))).reduce((s, n) => s + n, 0);
      const kinds = [...new Set(items.map((x) => KIND_NAMES[x.kind] ?? x.kind))].join(", ");
      return {
        title: `Approve ${plural(items.length, "item")} (${kinds})`,
        change: lines.join("\n"),
        affects: packs ? `${plural(packs, "saved pack")} turn red or amber, and those households are told` : "No saved packs match, so nobody is notified",
        undoable: true,
        typedConfirm: `APPROVE ${items.length}`,
      };
    },
    run: async ({ d, owner, conversationId }, a: { scope: "all" | "alerts" | "first" | "one"; count?: number }) => {
      const items = await pick(d, a);
      let done = 0;
      for (const x of items) {
        // Each item is its own logged action, with Undo.
        const r = await act(d, { agent: "PILOT", action: "approvals.decide", input: `approve ${KIND_NAMES[x.kind] ?? x.kind}: ${x.title.slice(0, 120)}`, reason: "Owner confirmed a bulk approval", onBehalfOf: byOwner(owner), conversationId, ownerConfirmed: true }, async () => {
          const { decide } = await import("../lib/approvalEffects.js");
          const { endApprovalWait } = await import("../lib/functionsClient.js");
          const out = await decide(d, x.id, "approved", byOwner(owner));
          endApprovalWait(x.id);
          return { result: out, summary: `${x.title.slice(0, 100)}: ${out.effect}`, ...(x.kind === "alert_approve" && x.refId ? { undo: { kind: "alert_approve", alertId: x.refId } } : {}) };
        });
        if (r.status === "done") done++;
      }
      return { summary: `${plural(done, "item")} approved${done < items.length ? `, ${items.length - done} could not be` : ""}` };
    },
  },
  reject_item: {
    kind: "write",
    action: "approvals.decide",
    describe: "Reject one waiting item in Approvals by its number in the list",
    args: z.object({ n: z.coerce.number().int().min(1).max(500) }),
    card: async ({ d }, a: { n: number }) => {
      const [x] = await pick(d, { scope: "one", count: a.n });
      if (!x) throw new PilotRefusal(`There is no item ${a.n} waiting. Ask "what needs me?" to see the numbered list.`);
      return { title: `Reject item ${a.n}`, change: `${await describeItem(d, x)}. ${x.onReject}`, affects: "Nobody is notified", undoable: false };
    },
    run: async ({ d, owner }, a: { n: number }) => {
      const [x] = await pick(d, { scope: "one", count: a.n });
      if (!x) throw new Error("that item is no longer waiting");
      const { decide } = await import("../lib/approvalEffects.js");
      const { endApprovalWait } = await import("../lib/functionsClient.js");
      const out = await decide(d, x.id, "rejected", byOwner(owner));
      endApprovalWait(x.id);
      return { summary: `${x.title.slice(0, 100)}: ${out.effect}` };
    },
  },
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
      return { title: `Paywall ${a.on ? "on" : "off"} for your account only`, change: `Your app account and your phones ${a.on ? "join" : "leave"} the paywall test list. The paywall stays off for everyone else.`, affects: "Only your account", undoable: true };
    },
    run: async ({ d, owner }, a: { on: boolean }) => {
      const c = await getControls(d, 0);
      const f = c.features.paywall_family_care;
      const list = new Set(f.allowList ?? []);
      // The owner's account and the phones it has used (so the paywall shows before signing in too).
      const devices = (await d.event.findMany({ where: { memberId: owner.appMemberId!, deviceId: { not: null }, createdAt: { gte: new Date(Date.now() - 90 * 86_400_000) } }, select: { deviceId: true }, distinct: ["deviceId"], take: 10 })).map((e) => e.deviceId!);
      for (const id of [owner.appMemberId!, ...devices]) {
        if (a.on) list.add(id);
        else list.delete(id);
      }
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
      await resolvePauseNotes(d, a.agent);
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

// ---------------- Approvals helpers ----------------

type ApprovalRow = { id: string; kind: string; title: string; refId: string | null; onReject: string; createdAt: Date };
const KIND_NAMES: Record<string, string> = { alert_approve: "NAFDAC alert", alert_retract: "alert retraction", output_report: "reported explanation", greenbook_unfreeze: "Greenbook data" };

/** The waiting items in the order "what needs me?" numbers them. */
async function pick(d: Db, a: { scope: "all" | "alerts" | "first" | "one"; count?: number }): Promise<ApprovalRow[]> {
  const rows = (await d.approval.findMany({ where: { status: "pending" }, orderBy: { createdAt: "asc" } })) as ApprovalRow[];
  if (a.scope === "alerts") return rows.filter((r) => r.kind === "alert_approve");
  if (a.scope === "first") return rows.slice(0, a.count ?? 10);
  if (a.scope === "one") return rows[(a.count ?? 1) - 1] ? [rows[(a.count ?? 1) - 1]!] : [];
  return rows;
}

/** One line per item: for an alert, the products, NAFDAC numbers and batches it will match. */
async function describeItem(d: Db, x: ApprovalRow): Promise<string> {
  if (x.kind !== "alert_approve" || !x.refId) return `${KIND_NAMES[x.kind] ?? x.kind}: ${x.title}`;
  const a = await d.alert.findUnique({ where: { id: x.refId } });
  if (!a) return x.title;
  const names = pj<Array<{ name: string }>>(a.products, []).map((p) => p.name).filter(Boolean);
  const nrns = pj<string[]>(a.nrns, []);
  const batches = pj<string[]>(a.batches, []);
  const n = await affected(d, x);
  return `${names.join(", ") || a.title.slice(0, 60)}${nrns.length ? `, NAFDAC ${nrns.join(", ")}` : ""}${batches.length ? `, batch ${batches.slice(0, 4).join(", ")}${batches.length > 4 ? ` and ${batches.length - 4} more` : ""}` : ""}: ${n ? `turns ${plural(n, "saved pack")} red or amber` : "matches no saved pack"}`;
}

async function affected(d: Db, x: ApprovalRow): Promise<number> {
  if (x.kind !== "alert_approve" || !x.refId) return 0;
  const a = await d.alert.findUnique({ where: { id: x.refId } });
  if (!a) return 0;
  const { previewMatches } = await import("../lib/match.js");
  return (await previewMatches(d, a)).length;
}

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

const WORD_NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20 };

/** Words PILOT's patterns rely on; close misspellings of them are corrected first ("aprove", "pauze", "staus"). */
const VOCAB = [
  "approve", "approvals", "reject", "status", "pause", "resume", "unpause", "undo", "agents", "agent", "households", "families", "joined", "signed",
  "spend", "spent", "cost", "costing", "expensive", "month", "appeals", "rejected", "pending", "notification", "arrive", "arrived", "broadcast", "draft",
  "flags", "metrics", "retention", "growth", "release", "paywall", "account", "disable", "enable", "first", "alerts", "alert", "needs", "waiting",
  "anything", "everything", "running", "health", "scout", "shield", "pilot", "core", "ledger", "probe", "echo", "pulse", "patch", "vault", "herald", "forge",
  "lens", "keeper", "coin", "today", "tomorrow", "yesterday", "users", "people", "payments", "subscriptions", "speech", "openai",
];
function lev(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) dp[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) dp[i]![j] = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1), i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? dp[i - 2]![j - 2]! + 1 : Infinity);
  return dp[a.length]![b.length]!;
}
/** Ordinary words that sit close to a command word and must never be "corrected". */
const KEEP = new Set(["family", "needed", "users", "costs", "first", "about", "approved", "paused", "posts", "pause", "rejects", "passed", "caused", "please", "agree", "status", "stats", "plans", "joins", "being", "doing", "going", "flagged", "health"]);

export function fixTypos(text: string): string {
  return text
    .replace(/\bteh\b/gi, "the").replace(/\bppl\b/gi, "people").replace(/\bpls\b|\bplz\b/gi, "please").replace(/\bwhats\b/gi, "what's").replace(/\bu\b/gi, "you").replace(/\bhw\b/gi, "how")
    .replace(/[A-Za-z]{5,}/g, (w) => {
      const low = w.toLowerCase();
      if (VOCAB.includes(low) || KEEP.has(low)) return w;
      let best: string | null = null;
      let bestD = Infinity;
      for (const v of VOCAB) {
        if (Math.abs(v.length - low.length) > 2) continue;
        const dd = lev(low, v);
        if (dd < bestD) [best, bestD] = [v, dd];
      }
      const ok = best !== null && (bestD === 1 || (bestD === 2 && low.length >= 7));
      if (!ok) return w;
      return w === w.toUpperCase() && w.length > 2 ? best!.toUpperCase() : best!;
    });
}

/** Plain phrasings PILOT knows without a model. Anything else goes to the model router. */
export const keywordRouter: Router = async (raw) => {
  const t = fixTypos(raw.trim());
  const l = t.toLowerCase();
  const agent = agentIn(t);
  // Approvals in bulk or one by one. Checked before anything that lists items, so "approve all" never
  // answers with a list. A release approval needs a version number (handled below).
  const num = (s: string) => (/^\d+$/.test(s) ? Number(s) : WORD_NUMBERS[s] ?? null);
  const NUM = "(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)";
  if (!/\bv?\d+\.\d+\.\d+\b/.test(l)) {
    const first = l.match(new RegExp(`\\bapprove (?:the )?(?:first|top|oldest) ${NUM}\\b`));
    if (first) return { tool: "approve_items", args: { scope: "first", count: num(first[1]!) } };
    const rej = l.match(new RegExp(`\\breject (?:the )?(?:item |number |no\\.? |#)?${NUM}(?:st|nd|rd|th)?\\b`));
    if (rej) return { tool: "reject_item", args: { n: num(rej[1]!) } };
    const one = l.match(/\bapprove (?:item |number |no\.? |#)(\d+)\b|\bapprove (\d+)(?:st|nd|rd|th)?$/);
    if (one) return { tool: "approve_items", args: { scope: "one", count: Number(one[1] ?? one[2]) } };
    if (/\bapprove (?:all|every)(?:thing)?(?: the| of the)? alerts?\b/.test(l)) return { tool: "approve_items", args: { scope: "alerts" } };
    if (/\b(approve|clear|accept|ok|okay) (?:them |these |those )?(?:all|everything|every one|the lot|the queue|all of them|all approvals)\b|\bapprove (?:them|these|those)(?: all)?\b|^approve all\b/.test(l)) return { tool: "approve_items", args: { scope: "all" } };
  }
  if (/(price|cost) of family care|family care (price|cost)|how much (is|does|for) family care|subscription price|what do we charge/.test(l)) return { tool: "prices", args: {} };
  if (/crash[- ]?free|crash rate|how many crash/.test(l)) return { tool: "crash_free", args: {} };
  if (/who are (the )?admins|(list|show) (the )?admins|admin (list|roles)|who (has|can get) (access|in)|who can sign in/.test(l)) return { tool: "admins", args: {} };
  if (/support tickets?|tickets? (are )?(open|waiting)|open tickets|live chats? waiting/.test(l)) return { tool: "support_open", args: {} };
  if (/what changed|since yesterday|what happened (today|overnight|since)|changes? since|(last|past) (24 hours|day)\b/.test(l)) return { tool: "changes", args: {} };
  if (/^(what'?s|what is) (the )?status|how are things|all good\??$|^status\??$|give me (the )?status|is (everything|all|it all) (ok|okay|fine|alright|good)|any (problems|issues|fires)|how'?s (it|everything) going|how is (it|everything) going/.test(l)) return { tool: "status", args: {} };
  if (/what needs me|anything (for|need) me|waiting for me|what do i (need|have) to do|what'?s waiting|^whats waiting|(show|list) (me )?(the |my )?approvals|(in|on) my (queue|plate)/.test(l)) return { tool: "needs_me", args: {} };
  if (/\b(metrics|kpis?|retention|growth|traction|investor|yc)\b/.test(l)) return { tool: "metrics", args: {} };
  if (/how many (households|users|families|people) do we have|total (households|users)/.test(l)) return { tool: "signups", args: { days: 365 } };
  if (/how many (?:new )?(households|families|people|users).*(joined|signed up|new)|new (users|households|families|signups)|how many sign ?ups/.test(l)) {
    const n = l.match(/last (\d+) days/)?.[1];
    return { tool: "signups", args: { days: n ? Number(n) : l.includes("month") ? 30 : l.includes("today") ? 1 : 7 } };
  }
  if (/why did scout|why was .*alert|alert about/.test(l)) return { tool: "why_alert", args: { query: l.replace(/.*alert about (the )?/, "").replace(/[?.]/g, "").trim() || l } };
  if (/which agent.*(cost|spend|expensive)|(most expensive|costliest|priciest) agent/.test(l)) return { tool: "agent_costs", args: {} };
  if (/(what did we spend|spend|cost).*(this month|so far)|how much.*(spend|cost)|(azure|the|our|monthly) bill\b|^costs?\b/.test(l)) {
    const svc = t.match(/on ([A-Za-z ]+?) this month/i)?.[1] ?? t.match(/spend on ([A-Za-z ]+)/i)?.[1];
    return { tool: "spend", args: svc ? { service: svc.trim() } : {} };
  }
  if (/appeals?/.test(l) && /shield|appeal/.test(l)) return { tool: "appeals", args: { status: l.includes("reject") ? "rejected" : l.includes("pending") ? "pending" : l.includes("upheld") ? "upheld" : "any", days: l.includes("month") ? 30 : 7 } };
  if (/(play|rtdn).*(notification|arrive)|last play notification|\brtdn\b|did play send|payments? (ok|okay|working|fine)/.test(l)) return { tool: "last_rtdn", args: {} };
  if (/^undo/.test(l) && agent) return { tool: "undo_last", args: { agent } };
  if (/^(pause|stop)\b/.test(l) && agent) return { tool: "pause_agent", args: { agent, until: untilFrom(t) } };
  if (/^(resume|unpause|restart)\b/.test(l) && agent) return { tool: "resume_agent", args: { agent } };
  if (/^run\b/.test(l) && agent) return { tool: "run_agent", args: { agent } };
  if (/paywall.*(my account|for me)|(my account|for me).*paywall/.test(l)) return { tool: "paywall_self", args: { on: !/off|disable/.test(l) } };
  if (/^(disable|turn off|switch off|enable|turn on|switch on)\b/.test(l)) {
    const flag = flagIn(t);
    if (flag) return { tool: "set_flag", args: { flag, on: /^(enable|turn on|switch on)/.test(l) } };
  }
  if (/^(approve|ship|release|publish)\b.*\bv?\d+\.\d+\.\d+/.test(l)) return { tool: "approve_release", args: { version: l.match(/v?\d+\.\d+\.\d+/)![0] } };
  if (/^(draft|write|prepare) (a )?broadcast/.test(l)) return { tool: "draft_broadcast", args: { topic: t.replace(/^(draft|write|prepare) (a )?broadcast (about )?/i, "").trim() } };
  if (/(which|what) flags|flags (on|off)|(show|list) (me )?(the )?flags|^is [a-z _]+ (on|off|enabled|disabled)\??$/.test(l)) return { tool: "flags", args: {} };
  if (/(list|show) (the )?agents|agent roster|who is (running|paused|working)|which agents are (running|paused)/.test(l)) return { tool: "agents", args: {} };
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

/** One sentence: what PILOT cannot do, and the nearest thing it can. */
export function cannotDo(text: string): string {
  const l = text.toLowerCase();
  if (/\b(delete|remove|erase)\b.*\b(user|account|household|data)\b/.test(l)) return "I can't delete accounts or data; VAULT does that only when a person asks, and I can show you deletion requests in People instead.";
  if (/\b(ban|block)\b/.test(l)) return "I can't ban anyone; I can show SHIELD's restrictions and appeals, and a permanent ban comes to you as an approval.";
  if (/\b(refund|charge)\b/.test(l)) return "I can't issue refunds; I can tell you whether the last Play notification arrived and what COIN found.";
  if (/\b(publish|release|ship)\b/.test(l)) return 'I can\'t publish a release myself; say "approve release v2.0.1" and FORGE releases it after you type the version.';
  if (/\b(dose|dosage|diagnos|treat|medical advice)\b/.test(l)) return "I can't give medical advice; Ask Kabinet in the app answers from the leaflet only.";
  if (/\bweather|football|news|joke\b/.test(l)) return "I can't help with that; I can tell you the status, what needs you, costs, users, alerts and agents.";
  return "I can't do that yet; I can tell you the status, what needs you, costs, users, alerts and agents, and approve, reject, pause or run things after you confirm.";
}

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
  let answer = await answerFor(c, withContext(text, context));
  // Never the same reply twice in a row: say that nothing changed instead of repeating it.
  // Compared with the last few replies, not just one: two replies can share a timestamp.
  const recent = await c.d.pilotTurn.findMany({ where: { conversationId: c.conversationId, role: "pilot" }, orderBy: { createdAt: "desc" }, take: 5 });
  const same = recent.find((r) => r.text === answer.text);
  if (same && !answer.card) {
    const at = new Date(same.createdAt).toISOString().slice(11, 16);
    answer = { ...answer, text: answer.source ? `Nothing has changed since my last answer at ${at} UTC.` : `As before, ${/^I\b/.test(answer.text) ? answer.text : answer.text.charAt(0).toLowerCase() + answer.text.slice(1)}` };
    // Still the same as an earlier rephrasing: say it differently once more.
    if (recent.some((r) => r.text === answer.text)) answer = { ...answer, text: `${answer.text} (asked again)` };
  }
  await c.d.pilotTurn.create({ data: { conversationId: c.conversationId, role: "pilot", text: answer.text.slice(0, 4000), tools: js([answer.tool]) } });
  return answer;
}

async function answerFor(c: Ctx, text: string): Promise<Answer> {
  const route = await router(text);
  // A follow-up ("and last month?", "what about SHIELD?") reuses the last question's tool with the new detail.
  if (!route) {
    const prev = (await c.d.pilotTurn.findMany({ where: { conversationId: c.conversationId, role: "pilot" }, orderBy: { createdAt: "desc" }, take: 1 }))[0];
    const lastTool = prev ? pj<string[]>(prev.tools, [])[0] : undefined;
    const f = lastTool ? followUp(lastTool, text) : null;
    if (f) return answerRoute(c, f);
  }
  // What PILOT cannot do: one sentence, and what it can do instead. Never a list.
  if (!route) return { text: cannotDo(text), tool: "none" };
  return answerRoute(c, route);
}

/** A short follow-up to the previous question, as a route, or null. */
export function followUp(lastTool: string, raw: string): Route {
  const l = fixTypos(raw).toLowerCase().trim();
  if (!/^(and|what about|how about|same for|also|ok and|now)\b|^(last|this|today|yesterday)\b/.test(l)) return null;
  const days = l.match(/last (\d+) days/)?.[1] ? Number(l.match(/last (\d+) days/)![1]) : /month/.test(l) ? 30 : /today/.test(l) ? 1 : /yesterday/.test(l) ? 2 : /week/.test(l) ? 7 : null;
  const agent = agentIn(raw.toUpperCase());
  if (lastTool === "signups" && days) return { tool: "signups", args: { days } };
  if (lastTool === "appeals" && days) return { tool: "appeals", args: { status: "any", days } };
  if ((lastTool === "agent_log" || lastTool === "pause_agent" || lastTool === "resume_agent" || lastTool === "run_agent") && agent) return { tool: lastTool, args: { agent } };
  if (lastTool === "spend") {
    const svc = raw.match(/(?:about|for|on)\s+([A-Za-z ]+?)\??$/i)?.[1];
    if (svc) return { tool: "spend", args: { service: svc.trim() } };
  }
  return null;
}

async function answerRoute(c: Ctx, route: NonNullable<Route>): Promise<Answer> {
  const tool = TOOLS[route.tool];
  if (!tool) return { text: cannotDo(route.tool), tool: "none" };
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
  // The first line says whether anything needs the owner; never "All fine" with items waiting.
  const first = approvals + appeals ? `Needs you: ${plural(approvals, "approval")} and ${plural(appeals, "appeal")}.` : status.text.split(". ")[0]!.replace(/\.$/, "") + ".";
  const needs = approvals + appeals ? `Say "approve all" to approve them on one card, or open Approvals to review them.` : "Nothing needs you.";
  const note = openNotes(notes)[0];
  const worth = note && Date.now() - new Date(note.at).getTime() < 3 * 86_400_000 ? `${note.from}: ${note.text}` : `${joined} households joined this week.`;
  return { lines: [first, needs, worth], source: src("Agent controls, approvals, appeals and households", "/admin/#home") };
}
