import { app, type InvocationContext } from "@azure/functions";
import { db } from "../../api/src/lib/db.js";
import { modelClient } from "../../api/src/lib/model.js";
import { greenbookBackfill, greenbookSync } from "./jobs/greenbook.js";
import { alertMatch, alertsPoll } from "./jobs/alerts.js";
import { purgeDeleted } from "./jobs/purge.js";

// Schedules are in UTC. West Africa Time is UTC+1, so 01:00 UTC is 02:00 WAT.
const logger = (ctx: InvocationContext) => (msg: string, data?: Record<string, unknown>) => ctx.log(JSON.stringify({ msg, ...data }));

app.timer("greenbook-sync", {
  schedule: "0 0 1 * * *",
  runOnStartup: false,
  handler: async (_t, ctx) => {
    await greenbookSync(db(), modelClient(), logger(ctx), 50);
  },
});

app.timer("greenbook-backfill", {
  schedule: "0 20 * * * *",
  handler: async (_t, ctx) => {
    await greenbookBackfill(db(), modelClient(), logger(ctx), 35);
  },
});

app.timer("alerts-poll", {
  schedule: "0 5 */3 * * *",
  handler: async (_t, ctx) => {
    await alertsPoll(db(), modelClient(), logger(ctx), 40);
  },
});

app.timer("alert-match", {
  schedule: "0 30 1 * * *",
  handler: async (_t, ctx) => {
    await alertMatch(db(), logger(ctx));
  },
});

app.timer("purge-deleted", {
  schedule: "0 45 */6 * * *",
  handler: async (_t, ctx) => {
    await purgeDeleted(db(), logger(ctx));
  },
});
