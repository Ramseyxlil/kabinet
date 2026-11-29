// Stand-in for "durable-functions" in the local runner. Orchestrations run in memory: waiting for
// events, timers, Task.any and activities work, but nothing survives a restart. Use the real
// Functions host (LOCAL_FUNCTIONS_TARGET=functions) to test durable state across restarts.
import { activities, ctxFor, orchestrations, routes, timers, type Ctx, type LocalRequest, type HttpResult } from "./registry.js";

class LocalTask {
  isCompleted = false;
  result: unknown;
  private resolveFn!: (v: unknown) => void;
  private timer?: ReturnType<typeof setTimeout>;
  readonly promise = new Promise<unknown>((r) => (this.resolveFn = r));
  complete(v: unknown) {
    if (this.isCompleted) return;
    this.isCompleted = true;
    this.result = v;
    this.resolveFn(v);
  }
  fireAt(at: Date) {
    const wait = () => {
      const ms = at.getTime() - Date.now();
      if (ms <= 0) return this.complete(undefined);
      this.timer = setTimeout(wait, Math.min(ms, 2 ** 31 - 1));
    };
    wait();
  }
  cancel() {
    if (this.timer) clearTimeout(this.timer);
  }
}

type Instance = { id: string; waiters: Map<string, LocalTask[]>; events: Map<string, unknown>; status: "running" | "completed" | "failed" };
const instances = new Map<string, Instance>();

async function runOrchestration(name: string, instanceId: string, input: unknown) {
  const fn = orchestrations.get(name);
  if (!fn) throw new Error(`no orchestration ${name}`);
  const inst: Instance = { id: instanceId, waiters: new Map(), events: new Map(), status: "running" };
  instances.set(instanceId, inst);
  const ctx = ctxFor(name);
  const dfc = {
    instanceId,
    currentUtcDateTime: new Date(),
    getInput: () => input,
    waitForExternalEvent(event: string) {
      const t = new LocalTask();
      if (inst.events.has(event)) t.complete(inst.events.get(event));
      else inst.waiters.set(event, [...(inst.waiters.get(event) ?? []), t]);
      return t;
    },
    createTimer(at: Date) {
      const t = new LocalTask();
      t.fireAt(at);
      return t;
    },
    callActivity(activity: string, activityInput: unknown) {
      const t = new LocalTask();
      const h = activities.get(activity);
      if (!h) throw new Error(`no activity ${activity}`);
      h(activityInput, ctxFor(activity)).then((v) => t.complete(v), (e) => {
        ctx.error(`activity ${activity} failed: ${(e as Error).message}`);
        t.complete(undefined);
      });
      return t;
    },
    Task: {
      any(tasks: LocalTask[]) {
        const t = new LocalTask();
        for (const x of tasks) void x.promise.then(() => t.complete(x));
        return t;
      },
      all(tasks: LocalTask[]) {
        const t = new LocalTask();
        void Promise.all(tasks.map((x) => x.promise)).then((v) => t.complete(v));
        return t;
      },
    },
  };
  void (async () => {
    try {
      const gen = fn({ df: dfc, log: ctx.log, invocationId: ctx.invocationId });
      let step = gen.next();
      while (!step.done) {
        const value = await (step.value as LocalTask).promise;
        dfc.currentUtcDateTime = new Date();
        step = gen.next(value);
      }
      inst.status = "completed";
      ctx.log(`orchestration ${name} ${instanceId} completed`, step.value);
    } catch (e) {
      inst.status = "failed";
      ctx.error(`orchestration ${name} ${instanceId} failed: ${(e as Error).message}`);
    }
  })();
}

const client = {
  async startNew(name: string, o: { instanceId?: string; input?: unknown } = {}) {
    const id = o.instanceId ?? `${name}-${Date.now().toString(36)}`;
    await runOrchestration(name, id, o.input);
    return id;
  },
  async raiseEvent(instanceId: string, event: string, data: unknown) {
    const inst = instances.get(instanceId);
    if (!inst || inst.status !== "running") throw new Error(`instance ${instanceId} is not running`);
    const waiting = inst.waiters.get(event) ?? [];
    if (waiting.length) for (const t of waiting) t.complete(data);
    else inst.events.set(event, data);
    inst.waiters.delete(event);
  },
};

export type DurableClient = typeof client;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type OrchestrationContext = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type OrchestrationHandler = (context: any) => Generator<any, any, any>;

export const app = {
  orchestration(name: string, fn: OrchestrationHandler) {
    orchestrations.set(name, fn);
  },
  activity(name: string, o: { handler: (input: unknown, ctx: Ctx) => Promise<unknown> }) {
    activities.set(name, o.handler);
  },
  client: {
    timer(name: string, o: { schedule: string; handler: (t: unknown, c: DurableClient, ctx: Ctx) => Promise<unknown> }) {
      timers.push({ name, schedule: o.schedule, run: (ctx) => o.handler({ isPastDue: false }, client, ctx) });
    },
    http(name: string, o: { route?: string; authLevel?: string; methods?: string[]; handler: (req: LocalRequest, c: DurableClient, ctx: Ctx) => Promise<HttpResult> }) {
      routes.push({ name, route: o.route ?? name, methods: o.methods ?? ["GET", "POST"], authLevel: o.authLevel ?? "function", run: (req, ctx) => o.handler(req, client, ctx) });
    },
  },
};
