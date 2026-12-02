// Request and exception telemetry for the Web App, sent straight to Application Insights.
//
// Why not the Application Insights SDK or OpenTelemetry: the API is bundled into one ES module,
// and both hook modules as they load, which does not work for bundled code. This sends the same
// records (requests and exceptions) to the ingestion endpoint, batched, and flushes them on
// shutdown so nothing is lost when App Service recycles the instance.
//
// Privacy: a request is recorded by its route pattern (for example /api/clinic/:token), so no id,
// token or query string ever reaches telemetry. No bodies, no headers, no health data.
import { randomBytes } from "node:crypto";
import os from "node:os";

type Envelope = Record<string, unknown>;

export type TelemetryOptions = {
  connectionString?: string;
  roleName?: string;
  roleInstance?: string;
  /** Replaces fetch in tests. */
  send?: (url: string, body: string) => Promise<number>;
  flushEveryMs?: number;
  maxBatch?: number;
};

const MAX_QUEUE = 5000;

export class Telemetry {
  private queue: Envelope[] = [];
  private timer: NodeJS.Timeout | null = null;
  private readonly ikey: string;
  private readonly endpoint: string;
  private readonly role: string;
  private readonly instance: string;
  private readonly sendFn: (url: string, body: string) => Promise<number>;
  private readonly maxBatch: number;
  /** Items dropped because the queue was full or the endpoint refused them. Reported on the next flush. */
  dropped = 0;

  constructor(o: TelemetryOptions) {
    const parts = Object.fromEntries(
      (o.connectionString ?? "")
        .split(";")
        .filter(Boolean)
        .map((p) => [p.slice(0, p.indexOf("=")).toLowerCase(), p.slice(p.indexOf("=") + 1)]),
    );
    this.ikey = parts.instrumentationkey ?? "";
    this.endpoint = (parts.ingestionendpoint ?? "https://dc.services.visualstudio.com/").replace(/\/?$/, "/") + "v2.1/track";
    this.role = o.roleName ?? "kabinet-web";
    this.instance = o.roleInstance ?? os.hostname();
    this.maxBatch = o.maxBatch ?? 200;
    this.sendFn =
      o.send ??
      (async (url, body) => {
        const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(10_000) });
        return r.status;
      });
    if (this.enabled && o.flushEveryMs !== 0) {
      this.timer = setInterval(() => void this.flush(), o.flushEveryMs ?? 5000);
      this.timer.unref();
    }
  }

  get enabled() {
    return !!this.ikey;
  }

  get pending() {
    return this.queue.length;
  }

  private envelope(name: string, baseType: string, baseData: Record<string, unknown>, operation?: { id: string; name: string }): Envelope {
    return {
      name: `Microsoft.ApplicationInsights.${name}`,
      time: new Date().toISOString(),
      iKey: this.ikey,
      tags: {
        "ai.cloud.role": this.role,
        "ai.cloud.roleInstance": this.instance,
        "ai.internal.sdkVersion": "kabinet-web:1",
        ...(operation ? { "ai.operation.id": operation.id, "ai.operation.name": operation.name } : {}),
      },
      data: { baseType, baseData: { ver: 2, ...baseData } },
    };
  }

  private push(e: Envelope) {
    if (!this.enabled) return;
    if (this.queue.length >= MAX_QUEUE) {
      this.dropped++;
      return;
    }
    this.queue.push(e);
    if (this.queue.length >= this.maxBatch) void this.flush();
  }

  request(r: { method: string; route: string; host?: string; status: number; durationMs: number; operationId?: string }) {
    const name = `${r.method} ${r.route}`;
    const id = r.operationId ?? randomBytes(8).toString("hex");
    this.push(
      this.envelope(
        "Request",
        "RequestData",
        {
          id,
          name,
          duration: durationString(r.durationMs),
          responseCode: String(r.status),
          success: r.status < 500,
          url: `https://${r.host ?? "localhost"}${r.route}`,
        },
        { id, name },
      ),
    );
  }

  exception(err: unknown, where: { route?: string; method?: string; operationId?: string } = {}) {
    const e = err instanceof Error ? err : new Error(String(err));
    const name = where.route ? `${where.method ?? "GET"} ${where.route}` : "background";
    this.push(
      this.envelope(
        "Exception",
        "ExceptionData",
        {
          exceptions: [{ typeName: e.name, message: scrubMessage(e.message), hasFullStack: true, stack: (e.stack ?? "").slice(0, 8000) }],
          severityLevel: 3,
        },
        { id: where.operationId ?? randomBytes(8).toString("hex"), name },
      ),
    );
  }

  /** A short operational trace (never user data). */
  trace(message: string, severity: 0 | 1 | 2 | 3 = 1, properties: Record<string, string> = {}) {
    this.push(this.envelope("Message", "MessageData", { message: scrubMessage(message), severityLevel: severity, properties }));
  }

  async flush(): Promise<void> {
    if (!this.enabled) return;
    if (this.dropped > 0) {
      const n = this.dropped;
      this.dropped = 0;
      this.queue.push(this.envelope("Message", "MessageData", { message: `telemetry dropped ${n} items`, severityLevel: 2 }));
    }
    while (this.queue.length) {
      const batch = this.queue.splice(0, this.maxBatch);
      try {
        const status = await this.sendFn(this.endpoint, JSON.stringify(batch));
        // 206 means some items were refused; 429 and 5xx mean try again on the next flush.
        if (status === 429 || status >= 500) {
          this.queue.unshift(...batch.slice(0, MAX_QUEUE - this.queue.length));
          return;
        }
      } catch {
        this.queue.unshift(...batch.slice(0, MAX_QUEUE - this.queue.length));
        return;
      }
    }
  }

  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.flush();
  }
}

/** Application Insights wants d.hh:mm:ss.fff. */
export function durationString(ms: number): string {
  const total = Math.max(0, ms);
  const d = Math.floor(total / 86_400_000);
  const h = Math.floor((total % 86_400_000) / 3_600_000);
  const m = Math.floor((total % 3_600_000) / 60_000);
  const s = Math.floor((total % 60_000) / 1000);
  const f = Math.round(total % 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${d}.${p(h)}:${p(m)}:${p(s)}.${p(f, 3)}`;
}

/**
 * The path to record for a request. Matched routes use their pattern. Unmatched ones (site pages,
 * 404s) keep only short, plain path segments: anything that looks like an id or token becomes :x.
 */
export function routeForTelemetry(pattern: string | undefined, rawUrl: string): string {
  if (pattern && pattern !== "*" && pattern !== "/*") return pattern;
  const path = rawUrl.split("?")[0]!.split("#")[0]!;
  return path
    .split("/")
    .map((seg) => (seg.length > 24 || /\d{4,}|[A-Za-z0-9_-]{16,}|%/.test(seg) ? ":x" : seg))
    .join("/");
}

/** Removes email addresses, long digit runs and long tokens from a message. */
export function scrubMessage(m: string): string {
  return m
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "<email>")
    .replace(/\+?\d[\d\s-]{7,}\d/g, "<number>")
    .replace(/[A-Za-z0-9_-]{32,}/g, "<token>")
    .slice(0, 1000);
}

let shared: Telemetry | null = null;

/** The process-wide telemetry client (disabled when no connection string is set). */
export function telemetry(): Telemetry {
  if (!shared) {
    shared = new Telemetry({
      connectionString: process.env.APPLICATIONINSIGHTS_CONNECTION_STRING,
      roleName: "kabinet-web",
      roleInstance: process.env.WEBSITE_INSTANCE_ID?.slice(0, 12) || os.hostname(),
    });
  }
  return shared;
}
