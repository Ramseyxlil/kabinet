import { getSecret } from "./azure.js";

// Calls HTTP functions on the Function App with the function key from Key Vault (`functions-key`).
const BASE = process.env.FUNCTIONS_BASE_URL ?? "";

type Caller = (path: string, body: unknown) => Promise<void>;
let override: Caller | undefined;
export function setFunctionsCaller(c: Caller): void {
  override = c;
}

export async function callFunction(path: string, body: unknown): Promise<void> {
  if (override) return override(path, body);
  if (!BASE) return;
  const key = await getSecret("functions-key").catch(() => "");
  if (!key) return;
  const r = await fetch(`${BASE}/api/${path}`, { method: "POST", headers: { "x-functions-key": key, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`function ${path}: ${r.status}`);
}

/** Fire and forget: agents also run on timers, so a failed call only adds delay. */
export function triggerAgent(body: { agent: string; [k: string]: unknown }): void {
  callFunction("agent-trigger", body).catch((e) => console.error("agent trigger failed", e));
}

export function endApprovalWait(approvalId: string): void {
  callFunction("approval-event", { approvalId }).catch((e) => console.error("approval event failed", e));
}
