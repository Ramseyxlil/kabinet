// Local Functions runner: loads the same functions as the Function App (through the local entry,
// so the fakes are installed), runs each timer on its NCRONTAB schedule and serves the HTTP
// functions on /api/<route> with the local function key. Also answers the host's admin endpoint
// POST /admin/functions/<name>, which runs a timer function now.
// It runs on any CPU in seconds. The real Functions host is the other build target.
import { createServer } from "node:http";
import { ctxFor, routes, timers } from "./registry.js";

const KEY = process.env.LOCAL_FUNCTIONS_KEY ?? "local-functions-key";
const PORT = Number(process.env.PORT ?? 80);

await import("../../functions/src/local.js");

/** True when a six-field NCRONTAB expression (sec min hour day month weekday) matches `d` in UTC. */
export function cronMatches(expr: string, d: Date): boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 6) return false;
  const values = [d.getUTCSeconds(), d.getUTCMinutes(), d.getUTCHours(), d.getUTCDate(), d.getUTCMonth() + 1, d.getUTCDay()];
  return parts.every((field, i) => field.split(",").some((part) => {
    const [range, stepStr] = part.split("/");
    const step = stepStr ? Number(stepStr) : 1;
    const v = values[i]!;
    if (range === "*") return v % step === 0;
    const [lo, hi] = range!.includes("-") ? range!.split("-").map(Number) : [Number(range), stepStr ? Infinity : Number(range)];
    return v >= lo! && v <= hi! && (v - lo!) % step === 0;
  }));
}

const running = new Set<string>();
async function runTimer(name: string): Promise<boolean> {
  const t = timers.find((x) => x.name === name);
  if (!t) return false;
  if (running.has(name)) return true;
  running.add(name);
  const ctx = ctxFor(name);
  const started = Date.now();
  try {
    await t.run(ctx);
    ctx.log(`timer ${name} done in ${Date.now() - started} ms`);
  } catch (e) {
    ctx.error(`timer ${name} failed: ${(e as Error).stack ?? e}`);
  } finally {
    running.delete(name);
  }
  return true;
}

// Timers: check every second.
let last = Math.floor(Date.now() / 1000);
setInterval(() => {
  const now = Math.floor(Date.now() / 1000);
  for (let s = last + 1; s <= now; s++) {
    const d = new Date(s * 1000);
    for (const t of timers) if (cronMatches(t.schedule, d)) void runTimer(t.name);
  }
  last = now;
}, 1000);

const keyOk = (h: Headers, q: URLSearchParams) => h.get("x-functions-key") === KEY || q.get("code") === KEY;

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://functions");
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  const send = (status: number, body?: unknown, extra: Record<string, string> = {}) => {
    const isJson = body !== undefined && typeof body !== "string";
    res.writeHead(status, { ...(isJson ? { "Content-Type": "application/json" } : {}), ...extra });
    res.end(body === undefined ? undefined : isJson ? JSON.stringify(body) : String(body));
  };

  if (url.pathname === "/" || url.pathname === "/api/health") return send(200, { ok: true, runner: "local", timers: timers.map((t) => t.name), http: routes.map((r) => r.route) });
  const admin = url.pathname.match(/^\/admin\/functions\/([\w-]+)$/);
  if (admin && req.method === "POST") {
    if (!keyOk(headers, url.searchParams)) return send(401);
    return (await runTimer(admin[1]!)) ? send(202) : send(404);
  }
  const m = url.pathname.match(/^\/api\/(.+)$/);
  const route = m && routes.find((r) => r.route === m[1] && r.methods.includes(req.method ?? "GET"));
  if (!route) return send(404);
  if (route.authLevel !== "anonymous" && !keyOk(headers, url.searchParams)) return send(401);
  const ctx = ctxFor(route.name);
  try {
    const r = (await route.run({ method: req.method ?? "GET", url: url.toString(), headers, query: url.searchParams, params: {}, text: async () => raw, json: async () => (raw ? JSON.parse(raw) : {}) }, ctx)) ?? {};
    if (r.jsonBody !== undefined) return send(r.status ?? 200, r.jsonBody, r.headers);
    return send(r.status ?? 200, r.body as string | undefined, r.headers);
  } catch (e) {
    ctx.error(`http ${route.name} failed: ${(e as Error).stack ?? e}`);
    return send(500);
  }
}).listen(PORT, () => console.log(JSON.stringify({ msg: "local Functions runner ready", port: PORT, timers: timers.length, http: routes.map((r) => r.route) })));
