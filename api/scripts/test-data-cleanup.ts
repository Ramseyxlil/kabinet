// Removes what the automated checks against production created: snaps and events from the e2e and
// live-ask devices (deviceId "e2e-..." or "liveask-...") and named support tickets the checks filed.
// Only rows created by tests are touched; nothing belonging to a real household.
//   SQL_SERVER=... SQL_DATABASE=... tsx api/scripts/test-data-cleanup.ts [apply] [ticketId ...]
import { db } from "../src/lib/db.js";

const d = db();
const apply = process.argv[2] === "apply";
const tickets = process.argv.slice(apply ? 3 : 2);
const testDevice = { OR: [{ deviceId: { startsWith: "e2e-" } }, { deviceId: { startsWith: "liveask-" } }] };

const counts = {
  snaps: await d.snap.count({ where: { ...testDevice, householdId: null } }),
  events: await d.event.count({ where: { ...testDevice, householdId: null } }),
  tickets: tickets.length ? await d.supportTicket.count({ where: { id: { in: tickets } } }) : 0,
};
console.log(apply ? "deleting" : "would delete", counts);
if (apply) {
  if (tickets.length) await d.supportTicket.deleteMany({ where: { id: { in: tickets } } });
  await d.event.deleteMany({ where: { ...testDevice, householdId: null } });
  await d.snap.deleteMany({ where: { ...testDevice, householdId: null } });
  console.log("done");
}
process.exit(0);
