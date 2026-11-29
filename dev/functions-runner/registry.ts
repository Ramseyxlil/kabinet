// Shared registry for the local Functions runner. The shims for "@azure/functions" and
// "durable-functions" write into it; main.ts serves and schedules what was registered.

export type Ctx = {
  invocationId: string;
  functionName: string;
  log: (...a: unknown[]) => void;
  info: (...a: unknown[]) => void;
  warn: (...a: unknown[]) => void;
  error: (...a: unknown[]) => void;
  debug: (...a: unknown[]) => void;
  trace: (...a: unknown[]) => void;
};

export type HttpResult = { status?: number; jsonBody?: unknown; body?: unknown; headers?: Record<string, string> } | void;
export type HttpHandler = (req: LocalRequest, ctx: Ctx) => Promise<HttpResult>;

export type LocalRequest = {
  method: string;
  url: string;
  headers: Headers;
  query: URLSearchParams;
  params: Record<string, string>;
  text(): Promise<string>;
  json(): Promise<unknown>;
};

export type TimerDef = { name: string; schedule: string; run: (ctx: Ctx) => Promise<unknown> };
export type HttpDef = { name: string; route: string; methods: string[]; authLevel: string; run: HttpHandler };

export const timers: TimerDef[] = [];
export const routes: HttpDef[] = [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const orchestrations = new Map<string, (context: any) => Generator<any, any, any>>();
export const activities = new Map<string, (input: unknown, ctx: Ctx) => Promise<unknown>>();

let seq = 0;
export function ctxFor(functionName: string): Ctx {
  const invocationId = `local-${Date.now().toString(36)}-${(++seq).toString(36)}`;
  const out = (level: string) => (...a: unknown[]) => console.log(JSON.stringify({ fn: functionName, level, msg: a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") }));
  return { invocationId, functionName, log: out("info"), info: out("info"), warn: out("warn"), error: out("error"), debug: out("debug"), trace: out("trace") };
}
