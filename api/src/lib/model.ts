import { getBearerTokenProvider } from "@azure/identity";
import { AzureOpenAI } from "openai";
import { azureCredential, getSecret } from "./azure.js";
import { env } from "./config.js";
import { db } from "./db.js";
import { watDayKey } from "./dates.js";

// The model is used for two jobs only: reading text from photos into fixed JSON fields,
// and rewording stored leaflet text into plain English or Pidgin. It never decides safety.

export type Usage = { promptTokens: number; completionTokens: number };
export type UserPart = { type: "text"; text: string } | { type: "image"; dataUrl: string } | { type: "pdf"; filename: string; dataUrl: string };

export interface ModelClient {
  json<T>(opts: { system: string; parts: UserPart[]; schemaName: string; schema: object; maxTokens?: number }): Promise<{ data: T; usage: Usage }>;
  text(opts: { system: string; parts: UserPart[]; maxTokens?: number }): Promise<{ text: string; usage: Usage }>;
}

export class ChecksPausedError extends Error {
  constructor() {
    super("Checks are paused for today");
  }
}

function toContent(parts: UserPart[]) {
  return parts.map((p) => {
    if (p.type === "text") return { type: "text" as const, text: p.text };
    if (p.type === "image") return { type: "image_url" as const, image_url: { url: p.dataUrl, detail: "high" as const } };
    return { type: "file" as const, file: { filename: p.filename, file_data: p.dataUrl } };
  });
}

class AzureModel implements ModelClient {
  private client = new AzureOpenAI({
    endpoint: env.openAiEndpoint,
    deployment: env.openAiDeployment,
    apiVersion: "2025-04-01-preview",
    azureADTokenProvider: getBearerTokenProvider(azureCredential(), "https://cognitiveservices.azure.com/.default"),
  });

  async json<T>(o: { system: string; parts: UserPart[]; schemaName: string; schema: object; maxTokens?: number }) {
    const res = await this.client.chat.completions.create({
      model: env.openAiDeployment,
      temperature: 0,
      max_tokens: o.maxTokens ?? 800,
      response_format: { type: "json_schema", json_schema: { name: o.schemaName, strict: true, schema: o.schema as Record<string, unknown> } },
      messages: [
        { role: "system", content: o.system },
        { role: "user", content: toContent(o.parts) as never },
      ],
    });
    const usage = { promptTokens: res.usage?.prompt_tokens ?? 0, completionTokens: res.usage?.completion_tokens ?? 0 };
    await recordUsage(usage);
    return { data: JSON.parse(res.choices[0]?.message?.content ?? "{}") as T, usage };
  }

  async text(o: { system: string; parts: UserPart[]; maxTokens?: number }) {
    const res = await this.client.chat.completions.create({
      model: env.openAiDeployment,
      temperature: 0.2,
      max_tokens: o.maxTokens ?? 700,
      messages: [
        { role: "system", content: o.system },
        { role: "user", content: toContent(o.parts) as never },
      ],
    });
    const usage = { promptTokens: res.usage?.prompt_tokens ?? 0, completionTokens: res.usage?.completion_tokens ?? 0 };
    await recordUsage(usage);
    return { text: res.choices[0]?.message?.content ?? "", usage };
  }
}

let model: ModelClient | undefined;
export function modelClient(): ModelClient {
  model ??= new AzureModel();
  return model;
}
export function setModelClient(m: ModelClient): void {
  model = m;
}

let usageHook: ((u: Usage) => Promise<void>) | undefined;
export function setUsageHook(h: (u: Usage) => Promise<void>): void {
  usageHook = h;
}

async function recordUsage(u: Usage): Promise<void> {
  if (usageHook) return usageHook(u);
  const day = watDayKey();
  // Upsert today's counters. Concurrent snaps can race; the MERGE keeps it atomic.
  await db().$executeRawUnsafe(
    `MERGE [dbo].[UsageDay] WITH (HOLDLOCK) AS t USING (SELECT @P1 AS day) AS s ON t.day = s.day
     WHEN MATCHED THEN UPDATE SET promptTokens = t.promptTokens + @P2, completionTokens = t.completionTokens + @P3, calls = t.calls + 1
     WHEN NOT MATCHED THEN INSERT (day, promptTokens, completionTokens, calls) VALUES (@P1, @P2, @P3, 1);`,
    day,
    u.promptTokens,
    u.completionTokens,
  );
}

let ceilingOverride: (() => Promise<boolean>) | undefined;
export function setCeilingCheck(f: () => Promise<boolean>): void {
  ceilingOverride = f;
}

/** Throws ChecksPausedError when today's token use has reached the ceiling in Key Vault. */
export async function ensureTokenBudget(): Promise<void> {
  if (ceilingOverride) {
    if (await ceilingOverride()) throw new ChecksPausedError();
    return;
  }
  const ceiling = Number(await getSecret("config-daily-token-ceiling", 5 * 60 * 1000));
  if (!ceiling) return;
  // Today's use is read at most every 15 seconds: the ceiling is a daily guard, and reading it on
  // every request made the database the bottleneck under load (2 Dec 2026 load test).
  const day = watDayKey();
  if (!usageCache || usageCache.day !== day || Date.now() - usageCache.at > 15_000) {
    const row = await db().usageDay.findUnique({ where: { day } });
    usageCache = { day, at: Date.now(), used: row ? row.promptTokens + row.completionTokens : 0 };
  }
  if (usageCache.used >= ceiling) throw new ChecksPausedError();
}
let usageCache: { day: string; at: number; used: number } | null = null;
/** For tests. */
export function resetUsageCache(): void {
  usageCache = null;
}
