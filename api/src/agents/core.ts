// CORE, the manager. Its second check on level 2 actions is rule-based, not a model: an action is
// agreed only if the asking agent is healthy and within its rate for that action. Its watch pauses
// an agent that misbehaves and leaves a note for PILOT's brief.
import type { Db } from "../lib/db.js";
import { getState, setState } from "../lib/agents.js";
import { publishLive } from "../lib/live.js";
import { act, getControl, isPaused, setControl, setSecondCheck } from "./policy.js";
import { AGENT_NAMES, type AgentName } from "./registry.js";

/** Most level 2 actions of one kind an agent may take in an hour before CORE stops agreeing. */
export const HOURLY_CAP: Record<string, number> = {
  "alerts.auto_approve": 20,
  // The owner asked SCOUT to clear the backlog under the strict rules (2 Dec 2026).
  "alerts.backlog_approve": 120,
  "alerts.retract": 5,
  "restrict.temporary": 10,
  "appeal.decide": 20,
  "privacy.delete": 30,
  "broadcast.send_large": 1,
  "billing.refund": 3,
  "ops.restart": 2,
  "pr.merge": 5,
};
const DEFAULT_CAP = 10;
/** Failures in an hour that make CORE pause an agent. */
export const FAILURE_LIMIT = 10;
/** Refusals in an hour (asking for things outside its tools) that make CORE pause an agent. */
export const REFUSAL_LIMIT = 15;

const hourAgo = () => new Date(Date.now() - 3_600_000);

export async function coreSecondCheck(d: Db, agent: AgentName, action: string, _input: string): Promise<{ agree: boolean; why: string }> {
  const c = await getControl(d);
  if (isPaused(c, "CORE")) return { agree: false, why: "CORE is paused, so nothing at level 2 goes ahead" };
  const recent = await d.agentAction.findMany({ where: { agent, createdAt: { gte: hourAgo() } } });
  const sameDone = recent.filter((r) => r.action === action && r.status === "done").length;
  const cap = HOURLY_CAP[action] ?? DEFAULT_CAP;
  if (sameDone >= cap) return { agree: false, why: `${agent} already did ${sameDone} of these this hour (limit ${cap})` };
  const failed = recent.filter((r) => r.status === "failed").length;
  if (failed >= 3) return { agree: false, why: `${agent} has ${failed} failures this hour` };
  return { agree: true, why: `${agent} is healthy and within ${cap} an hour` };
}
setSecondCheck(coreSecondCheck);

/** A note for the owner. `about` names the agent a pause note is about; `resolvedAt` is set once the
 * matter is dealt with (the agent resumed), and PILOT stops repeating it. */
export type PilotNote = { at: string; from: AgentName; text: string; about?: AgentName; resolvedAt?: string };
export async function notePilot(d: Db, from: AgentName, text: string, about?: AgentName): Promise<void> {
  const notes = await getState<PilotNote[]>(d, "pilot-notes", []);
  notes.unshift({ at: new Date().toISOString(), from, text, ...(about ? { about } : {}) });
  await setState(d, "pilot-notes", notes.slice(0, 50));
  publishLive({ type: "pilot_note", from });
}

/** True when a job's result says it did something (a non-zero count, a non-empty list, true). */
export function didWork(r: unknown): boolean {
  if (r === null || r === undefined || r === false) return false;
  if (typeof r === "number") return r > 0;
  if (typeof r === "boolean") return r;
  if (Array.isArray(r)) return r.length > 0;
  if (typeof r === "object") return Object.values(r as Record<string, unknown>).some(didWork);
  return true;
}

/**
 * Logs one run of an agent's scheduled job in the action log Mission control shows (action
 * "agent.run"), with what it checked and found. A run that did something is always logged; a
 * quiet run at most every six hours per job, so the feed is not flooded.
 */
export async function logRun(d: Db, agent: AgentName, job: string, result: unknown): Promise<void> {
  const worked = didWork(result);
  const key = `run-log:${agent}:${job}`;
  const last = await getState<string | null>(d, key, null);
  if (!worked && last && Date.now() - new Date(last).getTime() < 6 * 3600_000) return;
  const summary = (() => {
    try {
      return JSON.stringify(result ?? null).slice(0, 900);
    } catch {
      return String(result).slice(0, 900);
    }
  })();
  await d.agentAction.create({ data: { agent, action: "agent.run", level: 0, status: "done", inputSummary: job.slice(0, 1000), reason: worked ? "scheduled run, acted" : "scheduled run, nothing to do", result: summary } });
  await setState(d, key, new Date().toISOString());
}

/** Notes still worth telling the owner. */
export const openNotes = (notes: PilotNote[]): PilotNote[] => notes.filter((n) => !n.resolvedAt);

/** The agent was resumed: the notes saying it was paused are dealt with. Older notes have no
 * `about`, so their wording ("paused SCOUT") is matched too. Returns how many were resolved. */
export async function resolvePauseNotes(d: Db, agent: AgentName): Promise<number> {
  const notes = await getState<PilotNote[]>(d, "pilot-notes", []);
  let n = 0;
  const at = new Date().toISOString();
  for (const x of notes) {
    if (x.resolvedAt) continue;
    if (x.about === agent || new RegExp(`\\bpaused ${agent}\\b`).test(x.text)) {
      x.resolvedAt = at;
      n++;
    }
  }
  if (n) await setState(d, "pilot-notes", notes);
  return n;
}

/** CORE's watch: pause an agent that keeps failing or keeps asking for things outside its tools. */
export async function coreWatch(d: Db): Promise<AgentName[]> {
  const c = await getControl(d);
  const recent = await d.agentAction.findMany({ where: { createdAt: { gte: hourAgo() } } });
  const paused: AgentName[] = [];
  for (const agent of AGENT_NAMES) {
    if (agent === "CORE" || agent === "PILOT" || isPaused(c, agent)) continue;
    const mine = recent.filter((r) => r.agent === agent);
    const failed = mine.filter((r) => r.status === "failed").length;
    const refused = mine.filter((r) => r.status === "refused").length;
    if (failed < FAILURE_LIMIT && refused < REFUSAL_LIMIT) continue;
    const why = failed >= FAILURE_LIMIT ? `${failed} failed actions in the last hour` : `${refused} refused actions in the last hour`;
    const until = new Date(Date.now() + 24 * 3_600_000).toISOString();
    const r = await act(d, { agent: "CORE", action: "agents.pause", input: `pause ${agent} for 24 hours`, reason: why }, async () => {
      await setControl(d, { kind: "agent", agent: "CORE" }, (x) => ({ ...x, paused: { ...x.paused, [agent]: until } }), "pause");
      return { result: true, summary: `${agent} paused until ${until}`, undo: { kind: "pause", agent, before: "none" } };
    });
    if (r.status === "done") {
      paused.push(agent);
      await notePilot(d, "CORE", `I paused ${agent} for 24 hours: ${why}. Resume it in Agents, or ask me to.`, agent);
    }
  }
  return paused;
}
