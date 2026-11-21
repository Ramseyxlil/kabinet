// Clears test data from the Play reviewer account so a reviewer starts with an empty household.
// Keeps the account itself (and its consent) so the reviewer login keeps working.
//   SQL_SERVER=... KEY_VAULT_URL=... NOTIFICATION_HUB_NAME=kabinet tsx scripts/reset-reviewer.ts
import { db } from "../src/lib/db.js";
import { getSecret } from "../src/lib/azure.js";
import { hmac } from "../src/lib/crypto.js";
import { configureSenders, hubs } from "../src/lib/senders.js";

configureSenders();
const d = db();
const email = (await getSecret("reviewer-email")).toLowerCase();
const member = await d.member.findUnique({ where: { identityHash: await hmac("otp-pepper", `email:${email}`) } });
if (!member) throw new Error("reviewer account not found");
const hh = member.householdId;
const now = new Date();
const packs = await d.pack.updateMany({ where: { householdId: hh, deletedAt: null }, data: { deletedAt: now } });
const people = await d.person.updateMany({ where: { householdId: hh, deletedAt: null }, data: { deletedAt: now } });
await d.alertMatch.deleteMany({ where: { householdId: hh } });
const notes = await d.notification.findMany({ where: { householdId: hh }, select: { id: true } });
await d.notificationSend.deleteMany({ where: { notificationId: { in: notes.map((n) => n.id) } } });
await d.notification.deleteMany({ where: { householdId: hh } });
const devices = await d.pushDevice.findMany({ where: { memberId: member.id, disabledAt: null } });
for (const dev of devices) await hubs().deleteInstallation(dev.installationId).catch(() => undefined);
await d.pushDevice.updateMany({ where: { memberId: member.id, disabledAt: null }, data: { disabledAt: now } });
await d.member.update({ where: { id: member.id }, data: { notifyPrefs: JSON.stringify({ push: true, sms: true, email: true }) } });
console.log(JSON.stringify({ packs: packs.count, people: people.count, notifications: notes.length, devices: devices.length }));
process.exit(0);
