// New rules stay off until a pharmacist signs them off in admin (Rules and content).
import type { Db } from "../lib/db.js";
import { RULES_V2_VERSION } from "../rules/extras.js";

let cache: { at: number; ids: Set<string> } | undefined;

export function clearRuleGateCache(): void {
  cache = undefined;
}

export async function approvedRules(d: Db): Promise<Set<string>> {
  if (cache && Date.now() - cache.at < 60_000) return cache.ids;
  const rows = await d.ruleSignoff.findMany({ where: { version: String(RULES_V2_VERSION), status: "approved" } }).catch(() => []);
  cache = { at: Date.now(), ids: new Set(rows.map((r) => r.ruleId)) };
  return cache.ids;
}

export async function approvedRule(d: Db, ruleId: string): Promise<boolean> {
  return (await approvedRules(d)).has(ruleId);
}
