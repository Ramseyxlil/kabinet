// Removes everything a load test created: snaps and events from devices named "loadtest-...".
//   SQL_SERVER=... SQL_DATABASE=... tsx api/scripts/load-test-cleanup.ts
import { db } from "../src/lib/db.js";

const d = db();
const snaps = await d.snap.deleteMany({ where: { deviceId: { startsWith: "loadtest-" } } });
const events = await d.event.deleteMany({ where: { deviceId: { startsWith: "loadtest-" } } });
const errors = await d.$executeRawUnsafe(`DELETE FROM [dbo].[ClientError] WHERE householdId IS NULL AND screen = 'loadtest'`);
console.log({ snaps: snaps.count, events: events.count, clientErrors: errors });
process.exit(0);
