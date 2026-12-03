// Switches off the review account's old push devices (it signs in on a fresh emulator every test
// run) and removes them from the hub, keeping its newest few. Safe to re-run.
//   SQL_SERVER=... SQL_DATABASE=... tsx api/scripts/review-push-prune.ts
import { db } from "../src/lib/db.js";
import { pruneReviewDevices } from "../src/routes/notifications.js";
import { hubs } from "../src/lib/senders.js";

const d = db();
let total = 0;
for (const m of await d.member.findMany({ where: { isReviewer: true }, select: { id: true } })) total += await pruneReviewDevices(d, hubs(), m.id);
console.log({ switchedOff: total, activeLeft: await d.pushDevice.count({ where: { disabledAt: null } }) });
process.exit(0);
