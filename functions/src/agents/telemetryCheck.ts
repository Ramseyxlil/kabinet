import { azureCredential } from "../../../api/src/lib/azure.js";
import type { Db } from "../../../api/src/lib/db.js";
import { getState, setState } from "../../../api/src/lib/agents.js";
import { emailHtml, mail, OWNER_EMAIL } from "../../../api/src/lib/mailer.js";

// Telemetry check (run by the ops agent now, by PATCH later). Compares what Azure counted at the
// platform (requests served by the Web App, executions of the Function App) with the request
// records that reached Application Insights in the same window. If traffic is flowing and the
// records stopped, or most of them are missing, the owner is told once per problem.

export type Counts = { platform: number; insights: number };
export type CheckSources = {
  /** Requests or executions counted by Azure Monitor metrics over the window. */
  platform(app: "web" | "func", minutes: number): Promise<number | null>;
  /** Request records in Application Insights over the same window. */
  insights(app: "web" | "func", minutes: number): Promise<number | null>;
};

export type CheckResult = {
  window: number;
  web: Counts | null;
  func: Counts | null;
  status: "ok" | "missing" | "partial" | "unknown";
  detail: string[];
};

/** Below this many platform requests the comparison is too small to mean anything. */
export const MIN_TRAFFIC = 10;
/** Less than this share reaching Application Insights counts as partial loss. */
export const MIN_SHARE = 0.5;

export function judge(window: number, web: Counts | null, func: Counts | null): CheckResult {
  const detail: string[] = [];
  let status: CheckResult["status"] = web || func ? "ok" : "unknown";
  for (const [name, c] of [["Web App", web], ["Function App", func]] as const) {
    if (!c) {
      detail.push(`${name}: could not read the counts.`);
      continue;
    }
    if (c.platform < MIN_TRAFFIC) {
      detail.push(`${name}: ${c.platform} platform requests, ${c.insights} in Application Insights (too little traffic to compare).`);
      continue;
    }
    if (c.insights === 0) {
      status = "missing";
      detail.push(`${name}: ${c.platform} requests served in the last ${window} minutes and none reached Application Insights.`);
    } else if (c.insights / c.platform < MIN_SHARE) {
      if (status !== "missing") status = "partial";
      detail.push(`${name}: ${c.platform} requests served, only ${c.insights} (${Math.round((100 * c.insights) / c.platform)}%) reached Application Insights.`);
    } else {
      detail.push(`${name}: ${c.platform} requests served, ${c.insights} recorded.`);
    }
  }
  return { window, web, func, status, detail };
}

export async function telemetryCheck(d: Db, src: CheckSources = azureSources(), window = 30): Promise<CheckResult> {
  // Ingestion lags a few minutes, so the window ends 5 minutes ago on both sides.
  const pair = async (app: "web" | "func"): Promise<Counts | null> => {
    const [p, i] = await Promise.all([src.platform(app, window).catch(() => null), src.insights(app, window).catch(() => null)]);
    return p === null || i === null ? null : { platform: p, insights: i };
  };
  const r = judge(window, await pair("web"), await pair("func"));
  await setState(d, "telemetry-check", { at: new Date().toISOString(), status: r.status, detail: r.detail });
  if (r.status === "missing" || r.status === "partial") {
    const key = `ops-email:telemetry:${r.status}:${new Date().toISOString().slice(0, 10)}`;
    if (!(await getState<string | null>(d, key, null))) {
      const subject = r.status === "missing" ? "Requests stopped reaching Application Insights" : "Many requests are missing from Application Insights";
      await mail().send({ to: OWNER_EMAIL, subject: `Kabinet: ${subject}`, text: r.detail.join("\n"), html: emailHtml({ heading: subject, paragraphs: [...r.detail, "Live traffic is still being served. This is about monitoring, not an outage."] }) });
      await setState(d, key, new Date().toISOString());
    }
  }
  return r;
}

const SUB = () => process.env.AZURE_SUBSCRIPTION_ID ?? "";
const RG = () => process.env.AZURE_RESOURCE_GROUP ?? "";
const WORKSPACE = () => process.env.LOG_WORKSPACE_ID ?? "";
const WEB = () => process.env.WEB_APP_NAME ?? "";
const FUNC = () => process.env.WEBSITE_SITE_NAME ?? "";

export function azureSources(): CheckSources {
  return {
    async platform(app, minutes) {
      const site = app === "web" ? WEB() : FUNC();
      if (!SUB() || !RG() || !site) return null;
      // Web App: HTTP requests served. Flex Consumption: function executions (HTTP and timers).
      const metric = app === "web" ? "Requests" : "OnDemandFunctionExecutionCount";
      const end = new Date(Date.now() - 5 * 60_000);
      const start = new Date(end.getTime() - minutes * 60_000);
      const tok = await azureCredential().getToken("https://management.azure.com/.default");
      const url = `https://management.azure.com/subscriptions/${SUB()}/resourceGroups/${RG()}/providers/Microsoft.Web/sites/${site}/providers/microsoft.insights/metrics?api-version=2023-10-01&metricnames=${metric}&aggregation=Total&interval=PT1M&timespan=${start.toISOString()}/${end.toISOString()}`;
      const r = await fetch(url, { headers: { Authorization: `Bearer ${tok!.token}` } });
      if (!r.ok) return null;
      const j = (await r.json()) as { value: { timeseries: { data: { total?: number }[] }[] }[] };
      return (j.value?.[0]?.timeseries ?? []).flatMap((t) => t.data).reduce((a, x) => a + (x.total ?? 0), 0);
    },
    async insights(app, minutes) {
      if (!WORKSPACE()) return null;
      const role = app === "web" ? "kabinet-web" : FUNC();
      const kql = `AppRequests | where TimeGenerated between (ago(${minutes + 5}m) .. ago(5m)) | where AppRoleName == "${role.replace(/"/g, "")}" | summarize n=sum(ItemCount)`;
      const tok = await azureCredential().getToken("https://api.loganalytics.io/.default");
      const r = await fetch(`https://api.loganalytics.azure.com/v1/workspaces/${WORKSPACE()}/query`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tok!.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query: kql }),
      });
      if (!r.ok) return null;
      const j = (await r.json()) as { tables: { rows: unknown[][] }[] };
      return Number(j.tables?.[0]?.rows?.[0]?.[0] ?? 0);
    },
  };
}
