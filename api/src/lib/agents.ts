import type { Db } from "./db.js";
import { js, pj } from "./json.js";

/** Writes one AgentRuns row per agent decision. */
export async function agentRun<T>(
  d: Db,
  agent: string,
  trigger: string,
  inputs: unknown,
  work: () => Promise<{ decision: string; reason: string; confidence?: number | null; outcome?: string; refId?: string | null; result?: T }>,
): Promise<T | undefined> {
  const started = Date.now();
  const row = await d.agentRun.create({ data: { agent, trigger, inputs: js(inputs).slice(0, 100_000) } });
  try {
    const r = await work();
    await d.agentRun.update({
      where: { id: row.id },
      data: { decision: r.decision, reason: r.reason.slice(0, 2000), confidence: r.confidence ?? null, outcome: r.outcome ?? "done", refId: r.refId ?? null, finishedAt: new Date(), durationMs: Date.now() - started },
    });
    return r.result;
  } catch (e) {
    await d.agentRun.update({ where: { id: row.id }, data: { decision: "error", reason: String(e).slice(0, 2000), outcome: "failed", finishedAt: new Date(), durationMs: Date.now() - started } });
    throw e;
  }
}

export async function getState<T>(d: Db, key: string, fallback: T): Promise<T> {
  const r = await d.systemState.findUnique({ where: { key } });
  return pj<T>(r?.value, fallback);
}

export async function setState(d: Db, key: string, value: unknown): Promise<void> {
  const v = js(value);
  const existing = await d.systemState.findUnique({ where: { key } });
  if (existing) await d.systemState.update({ where: { key }, data: { value: v } });
  else await d.systemState.create({ data: { key, value: v } });
}
