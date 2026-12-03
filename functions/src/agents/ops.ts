import { azureCredential, getSecret, setSecret } from "../../../api/src/lib/azure.js";
import type { Db } from "../../../api/src/lib/db.js";
import { agentRun, getState, setState } from "../../../api/src/lib/agents.js";
import { watDayKey } from "../../../api/src/lib/dates.js";
import { emailHtml, mail, OWNER_EMAIL } from "../../../api/src/lib/mailer.js";

// Ops and cost agent. Acts on its own (tighten the snap cap, re-run stuck jobs) and emails the
// owner only when the site is down for more than 10 minutes, spend heads over budget, or a data job is frozen.

const SUB = process.env.AZURE_SUBSCRIPTION_ID ?? "";
const RG = process.env.AZURE_RESOURCE_GROUP ?? "";
const WORKSPACE = process.env.LOG_WORKSPACE_ID ?? "";
export const MONTHLY_BUDGET_USD = Number(process.env.MONTHLY_BUDGET_USD ?? 70);

async function ownerAlert(d: Db, key: string, subject: string, lines: string[]): Promise<boolean> {
  const sent = await getState<string | null>(d, `ops-email:${key}`, null);
  if (sent) return false;
  await mail().send({ to: OWNER_EMAIL, subject: `Kabinet: ${subject}`, text: lines.join("\n"), html: emailHtml({ heading: subject, paragraphs: lines }) });
  await setState(d, `ops-email:${key}`, new Date().toISOString());
  return true;
}

/** Every 5 minutes: is the site up? Emails once when down for more than 10 minutes. */
export async function uptimeProbe(d: Db, base: string, fetcher: typeof fetch = fetch): Promise<{ up: boolean; ms: number }> {
  const t = Date.now();
  let up = false;
  try {
    const r = await fetcher(`${base}/api/health`, { signal: AbortSignal.timeout(15_000) });
    up = r.ok;
  } catch {
    up = false;
  }
  const ms = Date.now() - t;
  const state = await getState<{ downSince: string | null }>(d, "uptime", { downSince: null });
  if (up) {
    if (state.downSince) await setState(d, "uptime", { downSince: null });
    await setState(d, "ops-email:site-down", null);
  } else {
    const since = state.downSince ?? new Date().toISOString();
    if (!state.downSince) await setState(d, "uptime", { downSince: since });
    if (Date.now() - new Date(since).getTime() > 10 * 60 * 1000) {
      await ownerAlert(d, "site-down", "Site or API is down", [`${base}/api/health has failed since ${since}.`, "The ops agent keeps checking every 5 minutes and will stop alerting when it is back."]);
    }
  }
  return { up, ms };
}

async function logQuery(kql: string): Promise<unknown[][] | null> {
  if (!WORKSPACE) return null;
  const tok = await azureCredential().getToken("https://api.loganalytics.io/.default");
  const r = await fetch(`https://api.loganalytics.azure.com/v1/workspaces/${WORKSPACE}/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tok!.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: kql }),
  });
  if (!r.ok) return null;
  const j = (await r.json()) as { tables: { rows: unknown[][] }[] };
  return j.tables?.[0]?.rows ?? null;
}

export async function monthToDateCost(): Promise<number | null> {
  if (!SUB || !RG) return null;
  const tok = await azureCredential().getToken("https://management.azure.com/.default");
  const r = await fetch(`https://management.azure.com/subscriptions/${SUB}/resourceGroups/${RG}/providers/Microsoft.CostManagement/query?api-version=2023-11-01`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tok!.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "ActualCost", timeframe: "MonthToDate", dataset: { granularity: "None", aggregation: { totalCost: { name: "Cost", function: "Sum" } } } }),
  });
  if (!r.ok) return null;
  const j = (await r.json()) as { properties: { rows: unknown[][] } };
  return Number(j.properties?.rows?.[0]?.[0] ?? 0);
}

/** Projects today's tokens to the end of the WAT day. */
export function projectTokens(used: number, now = new Date()): number {
  const wat = new Date(now.getTime() + 3600_000);
  const fraction = Math.max((wat.getUTCHours() * 60 + wat.getUTCMinutes()) / 1440, 1 / 24);
  return used / fraction;
}

export function projectMonth(mtd: number, now = new Date()): number {
  const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  return (mtd / Math.max(now.getUTCDate() - 1 + now.getUTCHours() / 24, 0.5)) * days;
}

export type Rerun = (kind: string) => Promise<void>;

/** Every 15 minutes. */
export async function opsTick(d: Db, rerun: Rerun): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};

  // App Insights: 5xx rate, p95 latency, OpenAI errors (last 15 minutes).
  const req = await logQuery("AppRequests | where TimeGenerated > ago(15m) | summarize total=count(), errors=countif(toint(ResultCode) >= 500), p95=percentile(DurationMs, 95)").catch(() => null);
  if (req?.[0]) out.requests = { total: req[0][0], errors: req[0][1], p95: req[0][2] };
  const oai = await logQuery("AppExceptions | where TimeGenerated > ago(15m) | where OuterMessage has_any ('openai','cognitiveservices') | count").catch(() => null);
  if (oai?.[0]) out.openaiErrors = oai[0][0];

  // Token spend against the ceiling: tighten the snap cap for the rest of the day if heading over.
  const ceiling = Number(await getSecret("config-daily-token-ceiling", 0)) || 0;
  const day = await d.usageDay.findUnique({ where: { day: watDayKey() } });
  const used = (day?.promptTokens ?? 0) + (day?.completionTokens ?? 0);
  const projected = projectTokens(used);
  out.tokens = { used, projected: Math.round(projected), ceiling };
  const tight = await getState<{ day: string; previous: number } | null>(d, "snap-cap-tightened", null);
  if (ceiling && projected > ceiling && tight?.day !== watDayKey()) {
    const cap = Number(await getSecret("config-snaps-per-day", 0)) || 20;
    const next = Math.max(5, Math.floor(cap * 0.6));
    await agentRun(d, "ops-cost", "token-projection", { used, projected, ceiling, cap }, async () => {
      await setSecret("config-snaps-per-day", String(next));
      await setState(d, "snap-cap-tightened", { day: watDayKey(), previous: cap });
      return { decision: "tighten_snap_cap", reason: `Projected ${Math.round(projected)} tokens today against a ceiling of ${ceiling}. Snap cap ${cap} -> ${next} until tomorrow.` };
    });
  } else if (tight && tight.day !== watDayKey()) {
    await agentRun(d, "ops-cost", "new-day", { tight }, async () => {
      await setSecret("config-snaps-per-day", String(tight.previous));
      await setState(d, "snap-cap-tightened", null);
      return { decision: "restore_snap_cap", reason: `New day: snap cap restored to ${tight.previous}.` };
    });
  }

  // Stuck jobs: a run marked running for more than 70 minutes was killed by the host. Re-run it.
  const stuck = await d.syncRun.findMany({ where: { status: "running", startedAt: { lt: new Date(Date.now() - 70 * 60 * 1000) } } });
  for (const s of stuck) {
    await agentRun(d, "ops-cost", "stuck-job", { runId: s.id, kind: s.kind }, async () => {
      await d.syncRun.update({ where: { id: s.id }, data: { status: "failed", error: "stuck: re-run by the ops agent", finishedAt: new Date() } });
      await rerun(s.kind);
      return { decision: "rerun_job", reason: `${s.kind} was running for over 70 minutes.`, refId: s.id };
    });
  }
  out.stuck = stuck.length;

  // Azure spend against the budget: Cost Management allows only a few queries a minute, so the
  // month-to-date total is read at most once an hour (kept in SystemState between ticks).
  const costState = await getState<{ at: string; mtd: number } | null>(d, "cost-mtd", null);
  let mtd: number | null = costState && Date.now() - new Date(costState.at).getTime() < 3600_000 ? costState.mtd : null;
  if (mtd === null) {
    mtd = await monthToDateCost().catch(() => null);
    if (mtd !== null) await setState(d, "cost-mtd", { at: new Date().toISOString(), mtd });
    else mtd = costState?.mtd ?? null;
  }
  if (mtd !== null) {
    const proj = projectMonth(mtd);
    out.cost = { mtd, projected: Math.round(proj * 100) / 100, budget: MONTHLY_BUDGET_USD };
    if (proj > MONTHLY_BUDGET_USD) {
      await ownerAlert(d, `budget:${new Date().toISOString().slice(0, 7)}`, "Azure spend is heading over budget", [
        `Month to date: $${mtd.toFixed(2)}. Projected for the month: $${proj.toFixed(2)}. Budget: $${MONTHLY_BUDGET_USD}.`,
        "The ops agent has already tightened the snap cap if model use was the cause. Check the cost breakdown in the Azure portal.",
      ]);
    }
  }

  // Data job frozen.
  const frozen = await getState<{ since: string; reason: string } | null>(d, "greenbook-frozen", null);
  if (frozen) await ownerAlert(d, `frozen:${frozen.since}`, "Greenbook data job is frozen", [`Frozen since ${frozen.since}: ${frozen.reason}`, "Existing product data is still in use. A separate email lets you resume the sync."]);
  return out;
}
