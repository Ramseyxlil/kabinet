// Marks every device the review account has used as a test device (so its earlier guest checks are
// test traffic too), then shows PROBE's verdict watch with test traffic left out.
//   SQL_SERVER=... SQL_DATABASE=... tsx api/scripts/mark-test-devices.ts
import { db } from "../src/lib/db.js";
import { markTestDevice, testTraffic } from "../src/lib/testTraffic.js";
import { verdictShift } from "../src/agents/workers.js";

const d = db();
const t = await testTraffic(d);
const hh = [...t.households];
const rows = hh.length ? await d.snap.findMany({ where: { householdId: { in: hh } }, select: { deviceId: true } }) : [];
const ev = hh.length ? await d.event.findMany({ where: { householdId: { in: hh } }, select: { deviceId: true } }) : [];
const devices = [...new Set([...rows, ...ev].map((r) => r.deviceId).filter((x): x is string => !!x))];
for (const dev of devices) await markTestDevice(d, dev);
console.log({ reviewHouseholds: hh.length, devicesMarked: devices.length });
console.log("verdict watch without test traffic:", JSON.stringify(await verdictShift(d)));
process.exit(0);
