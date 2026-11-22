// Prints what the server holds for one household (counts and statuses only, no health data).
//   tsx scripts/inspect-household.ts <householdId prefix>
import { db } from "../src/lib/db.js";
const d = db();
const prefix = process.argv[2]!;
const hh = (await d.household.findMany({ select: { id: true, createdAt: true } })).find((h) => h.id.startsWith(prefix));
if (!hh) throw new Error("not found");
const members = await d.member.findMany({ where: { householdId: hh.id }, select: { id: true, createdAt: true, deletedAt: true, suspendedAt: true, sessionVersion: true, appVersion: true } });
const tokens = await d.refreshToken.findMany({ where: { memberId: { in: members.map((m) => m.id) } }, orderBy: { createdAt: "desc" }, take: 5 });
const packs = await d.pack.findMany({ where: { householdId: hh.id }, select: { name: true, status: true, deletedAt: true, addedAt: true } });
const persons = await d.person.count({ where: { householdId: hh.id, deletedAt: null } });
const devices = await d.pushDevice.findMany({ where: { householdId: hh.id }, select: { appVersion: true, lastSeenAt: true, disabledAt: true } });
console.log(JSON.stringify({ household: hh, members, refreshTokens: tokens.map((t) => ({ createdAt: t.createdAt, expiresAt: (t as Record<string, unknown>).expiresAt, revokedAt: (t as Record<string, unknown>).revokedAt, usedAt: (t as Record<string, unknown>).usedAt ?? (t as Record<string, unknown>).rotatedAt })), packs, persons, devices }, null, 1));
process.exit(0);
