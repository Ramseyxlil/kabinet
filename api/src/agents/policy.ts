// The policy engine. Every agent tool call goes through act(): it checks the kill switch, the
// agent's pause, its tools and budget, gets CORE's second check for level 2, holds level 3 for the
// owner, runs the action and writes one append-only AgentAction row (with Undo where possible).
// Nothing waits for the owner: a level 3 item (a safety rule change or a legal request) is filed in
// Approvals with a 14-day safe default and the agent carries on.
import type { Db } from "../lib/db.js";
import { getState, setState } from "../lib/agents.js";
import { js, pj } from "../lib/json.js";
import { publishLive } from "../lib/live.js";
import { AGENTS, ESSENTIAL, OWNER_ONLY, specFor, type ActionSpec, type AgentName, type Level, type OwnerOnly } from "./registry.js";

export type Override = { allowed?: boolean; level?: Level };
export type AgentControl = {
  killed: boolean;
  /** Agent name to the time the pause ends (null: until resumed). */
  paused: Partial<Record<AgentName, string | null>>;
  /** Owner-set permission changes on top of the registry defaults. */
  overrides: Partial<Record<AgentName, Record<string, Override>>>;
};
const CONTROL_KEY = "agents-control";
const EMPTY: AgentControl = { killed: false, paused: {}, overrides: {} };

/** Who is changing the controls. Only the owner (directly or through PILOT after a typed confirmation) may. */
export type Changer = { kind: "owner"; who: string } | { kind: "agent"; agent: AgentName };

export async function getControl(d: Db): Promise<AgentControl> {
  return { ...EMPTY, ...(await getState<AgentControl>(d, CONTROL_KEY, EMPTY)) };
}

export class PolicyError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

/** Kill switch and permissions: the owner only. An agent can pause another agent (CORE) but never change permissions. */
export async function setControl(d: Db, by: Changer, change: (c: AgentControl) => AgentControl, what: "kill" | "pause" | "permissions"): Promise<AgentControl> {
  if (by.kind === "agent") {
    if (what !== "pause") throw new PolicyError("owner_only", "Only the owner can change the kill switch or any agent's permissions.");
    if (!specFor(AGENTS[by.agent], "agents.pause")) throw new PolicyError("not_allowed", `${by.agent} cannot pause agents.`);
  }
  const before = await getControl(d);
  const next = change(structuredClone(before));
  if (by.kind === "agent" && js(next.overrides) !== js(before.overrides)) throw new PolicyError("owner_only", "An agent cannot change permissions.");
  if (by.kind === "agent" && next.killed !== before.killed) throw new PolicyError("owner_only", "An agent cannot use the kill switch.");
  await setState(d, CONTROL_KEY, next);
  return next;
}

export function isPaused(c: AgentControl, agent: AgentName, now = new Date()): boolean {
  if (!(agent in c.paused)) return false;
  const until = c.paused[agent];
  return until === null || until === undefined || new Date(until) > now;
}

const monthKey = (now = new Date()) => now.toISOString().slice(0, 7);
export async function spentThisMonth(d: Db, agent: AgentName): Promise<number> {
  return (await getState<Record<string, number>>(d, `agent-spend:${monthKey()}`, {}))[agent] ?? 0;
}
export async function addSpend(d: Db, agent: AgentName, usd: number): Promise<void> {
  if (!usd) return;
  const key = `agent-spend:${monthKey()}`;
  const m = await getState<Record<string, number>>(d, key, {});
  m[agent] = Math.round(((m[agent] ?? 0) + usd) * 10_000) / 10_000;
  await setState(d, key, m);
}

export type Decision = { allowed: boolean; level: Level; spec?: ActionSpec; ownerKind?: OwnerOnly; reason: string };

export async function authorize(d: Db, agent: AgentName, action: string, opts: { spendUsd?: number } = {}): Promise<Decision> {
  const c = await getControl(d);
  const card = AGENTS[agent];
  const base = specFor(card, action);
  const ov = c.overrides[agent]?.[action];
  if (!base || ov?.allowed === false) return { allowed: false, level: 1, reason: `${action} is not one of ${agent}'s tools` };
  const spec: ActionSpec = { ...base, ...(ov?.level ? { level: ov.level } : {}) };
  const readOnly = action.startsWith("read.");
  if (c.killed && !readOnly) return { allowed: false, level: spec.level, spec, reason: "All agents are stopped (kill switch)" };
  if (isPaused(c, agent) && !readOnly) return { allowed: false, level: spec.level, spec, reason: `${agent} is paused` };
  if (opts.spendUsd && (await spentThisMonth(d, agent)) + opts.spendUsd > card.monthlyBudgetUsd) {
    // Over budget is handled without the owner: PATCH holds non-essential spend until next month
    // (reported on Monday). Agents that recall alerts and verdicts depend on keep going.
    if (!ESSENTIAL.includes(agent)) {
      await noteBudgetHold(d, agent, action);
      return { allowed: false, level: spec.level, spec, reason: `${agent} is over its $${card.monthlyBudgetUsd} monthly budget: PATCH holds its paid actions until next month` };
    }
    return { allowed: true, level: spec.level, spec, reason: `${agent} is over its $${card.monthlyBudgetUsd} budget, but recall alerts and verdicts depend on it, so it keeps going` };
  }
  return { allowed: true, level: spec.level, spec, ...(spec.ownerKind ? { ownerKind: spec.ownerKind } : {}), reason: "within policy" };
}

/** Budget holds this month, for the Monday report: agent to the actions held and how many. */
export async function noteBudgetHold(d: Db, agent: AgentName, action: string): Promise<void> {
  const key = `budget-holds:${monthKey()}`;
  const m = await getState<Record<string, Record<string, number>>>(d, key, {});
  (m[agent] ??= {})[action] = (m[agent][action] ?? 0) + 1;
  await setState(d, key, m);
}

// ---------------- Owner items (never blocking) ----------------

export type OwnerItem = { kind: OwnerOnly; agent: AgentName; action: string; input: string; reason: string; actionId: bigint };
let fileOwnerItem: (d: Db, i: OwnerItem) => Promise<void> = async () => undefined;
/** Set by the approvals module: files a level 3 item in Approvals with its 14-day safe default. */
export function setOwnerItemFiler(f: (d: Db, i: OwnerItem) => Promise<void>): void {
  fileOwnerItem = f;
}

// ---------------- Undo ----------------

export type UndoSpec = { kind: string; [k: string]: unknown };
type UndoHandler = (d: Db, u: UndoSpec) => Promise<string>;
const UNDO: Record<string, UndoHandler> = {};
export function registerUndo(kind: string, h: UndoHandler): void {
  UNDO[kind] = h;
}

// ---------------- CORE's second check ----------------

export type SecondCheck = (d: Db, agent: AgentName, action: string, input: string) => Promise<{ agree: boolean; why: string }>;
let secondCheck: SecondCheck = async () => ({ agree: false, why: "no second check configured" });
export function setSecondCheck(f: SecondCheck): void {
  secondCheck = f;
}

// ---------------- act ----------------

export type ActInput = {
  agent: AgentName;
  action: string;
  /** A short summary of the input, never health data or message text. */
  input: string;
  reason: string;
  onBehalfOf?: string;
  conversationId?: string;
  spendUsd?: number;
  /** Set only when the owner confirmed this exact action (typed confirmation for level 3). */
  ownerConfirmed?: boolean;
};
export type ActResult<T> =
  | { status: "done"; actionId: bigint; result: T }
  | { status: "refused" | "needs_owner" | "failed"; actionId: bigint; reason: string };

async function log(d: Db, i: ActInput, level: number, status: string, extra: { result?: string; reversible?: boolean; undo?: UndoSpec; undoOf?: bigint; secondCheck?: string; reason?: string } = {}) {
  const row = await d.agentAction.create({
    data: {
      agent: i.agent,
      action: i.action,
      level,
      status,
      inputSummary: i.input.slice(0, 1000),
      reason: (extra.reason ?? i.reason).slice(0, 1000),
      result: extra.result?.slice(0, 1000) ?? null,
      reversible: extra.reversible ?? false,
      undo: extra.undo ? js(extra.undo).slice(0, 2000) : null,
      undoOf: extra.undoOf === undefined ? null : Number(extra.undoOf),
      secondCheck: extra.secondCheck?.slice(0, 300) ?? null,
      onBehalfOf: i.onBehalfOf ?? null,
      conversationId: i.conversationId ?? null,
    },
  });
  publishLive({ type: "agent_action", agent: i.agent, action: i.action, status });
  return BigInt(row.id);
}

export async function act<T>(d: Db, i: ActInput, run: () => Promise<{ result: T; summary: string; undo?: UndoSpec }>): Promise<ActResult<T>> {
  const dec = await authorize(d, i.agent, i.action, { spendUsd: i.spendUsd });
  if (!dec.allowed) return { status: "refused", actionId: await log(d, i, dec.level, "refused", { reason: dec.reason }), reason: dec.reason };
  let second: string | undefined;
  if (dec.level === 3 && !i.ownerConfirmed) {
    const why = dec.ownerKind ? `For the owner: ${dec.ownerKind.replace(/_/g, " ")}. Nothing waits on it; with no answer in 14 days the safe default applies` : "Needs the owner";
    const actionId = await log(d, i, 3, "needs_owner", { reason: `${i.reason}. ${why}` });
    if (dec.ownerKind) await fileOwnerItem(d, { kind: dec.ownerKind, agent: i.agent, action: i.action, input: i.input, reason: i.reason, actionId });
    return { status: "needs_owner", actionId, reason: why };
  }
  if (dec.level === 2) {
    const reviewer = dec.spec?.second ?? "CORE";
    const s = await secondCheck(d, i.agent, i.action, i.input);
    second = `${reviewer}: ${s.agree ? "agreed" : "refused"}, ${s.why}`;
    if (!s.agree) return { status: "refused", actionId: await log(d, i, 2, "refused", { secondCheck: second, reason: `${i.reason}. ${reviewer} did not agree: ${s.why}` }), reason: s.why };
  }
  try {
    const r = await run();
    if (i.spendUsd) await addSpend(d, i.agent, i.spendUsd);
    const reversible = Boolean(dec.spec?.reversible && r.undo);
    const actionId = await log(d, i, dec.level, "done", { result: r.summary, reversible, ...(reversible ? { undo: r.undo } : {}), ...(second ? { secondCheck: second } : {}) });
    return { status: "done", actionId, result: r.result };
  } catch (e) {
    return { status: "failed", actionId: await log(d, i, dec.level, "failed", { result: String(e).slice(0, 500), ...(second ? { secondCheck: second } : {}) }), reason: String(e) };
  }
}

/** Undo one action. An undo is a new row; the original stays as it was. */
export async function undoAction(d: Db, id: bigint, by: { agent: AgentName; onBehalfOf?: string; conversationId?: string }): Promise<{ ok: boolean; message: string }> {
  const row = await d.agentAction.findFirst({ where: { id: Number(id) } });
  if (!row) return { ok: false, message: "No such action." };
  if (!row.reversible || !row.undo) return { ok: false, message: "That action cannot be undone." };
  if (await d.agentAction.findFirst({ where: { undoOf: Number(id), status: "done" } })) return { ok: false, message: "That action was already undone." };
  const u = pj<UndoSpec>(row.undo, { kind: "" });
  const h = UNDO[u.kind];
  if (!h) return { ok: false, message: "No undo is available for that action." };
  const message = await h(d, u);
  await log(d, { agent: by.agent, action: "agents.undo", input: `undo #${id} (${row.agent} ${row.action})`, reason: "Undo requested", ...(by.onBehalfOf ? { onBehalfOf: by.onBehalfOf } : {}), ...(by.conversationId ? { conversationId: by.conversationId } : {}) }, 1, "done", { result: message, undoOf: id });
  return { ok: true, message };
}

export const isOwnerOnly = (k: string): k is OwnerOnly => (OWNER_ONLY as readonly string[]).includes(k);

// Pausing is reversible: the undo puts the pause back the way it was.
registerUndo("pause", async (d, u) => {
  const agent = u.agent as AgentName;
  const before = u.before as string | null | undefined | "none";
  await setControl(d, { kind: "owner", who: "undo" }, (c) => {
    if (before === "none") delete c.paused[agent];
    else c.paused[agent] = before ?? null;
    return c;
  }, "pause");
  return before === "none" ? `${agent} is running again` : `${agent} is paused again`;
});
