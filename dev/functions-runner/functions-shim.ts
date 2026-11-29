// Stand-in for "@azure/functions" in the local runner: only the parts Kabinet uses.
import { ctxFor, routes, timers, type Ctx, type HttpHandler } from "./registry.js";

export type InvocationContext = Ctx;
export type HttpRequest = Parameters<HttpHandler>[0];
export type Timer = { isPastDue: boolean };

export const app = {
  timer(name: string, o: { schedule: string; handler: (t: Timer, ctx: Ctx) => Promise<unknown> }) {
    timers.push({ name, schedule: o.schedule, run: (ctx) => o.handler({ isPastDue: false }, ctx) });
  },
  http(name: string, o: { route?: string; authLevel?: string; methods?: string[]; handler: HttpHandler }) {
    routes.push({ name, route: o.route ?? name, methods: o.methods ?? ["GET", "POST"], authLevel: o.authLevel ?? "function", run: o.handler });
  },
};

export { ctxFor };
