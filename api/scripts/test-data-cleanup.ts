// Removes what the automated checks against production created: snaps and events from the e2e and
// live-ask devices (deviceId "e2e-..." or "liveask-..."), support chats opened by test devices or the
// review account (the emulator acceptance walk), and named support tickets the checks filed.
// Only rows created by tests are touched; nothing belonging to a real household.
//   SQL_SERVER=... SQL_DATABASE=... tsx api/scripts/test-data-cleanup.ts [apply] [ticketId ...]
import { db } from "../src/lib/db.js";
import { isTest, testTraffic } from "../src/lib/testTraffic.js";

const d = db();
const apply = process.argv[2] === "apply";
const tickets = process.argv.slice(apply ? 3 : 2);
const testDevice = { OR: [{ deviceId: { startsWith: "e2e-" } }, { deviceId: { startsWith: "liveask-" } }] };
const tt = await testTraffic(d);
const chats = (await d.supportTicket.findMany({ where: { kind: "chat" }, select: { id: true, deviceId: true, memberId: true } })).filter((c) => isTest(tt, c));

const counts = {
  snaps: await d.snap.count({ where: { ...testDevice, householdId: null } }),
  events: await d.event.count({ where: { ...testDevice, householdId: null } }),
  testChats: chats.length,
  tickets: tickets.length ? await d.supportTicket.count({ where: { id: { in: tickets } } }) : 0,
};
console.log(apply ? "deleting" : "would delete", counts);
if (apply) {
  const ids = [...tickets, ...chats.map((c) => c.id)];
  if (ids.length) await d.supportTicket.deleteMany({ where: { id: { in: ids } } });
  await d.event.deleteMany({ where: { ...testDevice, householdId: null } });
  await d.snap.deleteMany({ where: { ...testDevice, householdId: null } });
  console.log("done");
}
process.exit(0);
