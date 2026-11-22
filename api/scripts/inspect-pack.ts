// Lists packs created in a time window (no health data) to debug client parsing and duplicates.
//   tsx scripts/inspect-pack.ts <fromIso> <toIso>
import { db } from "../src/lib/db.js";
const packs = await db().pack.findMany({ where: { addedAt: { gte: new Date(process.argv[2]!), lte: new Date(process.argv[3]!) } }, orderBy: { addedAt: "asc" }, include: { schedules: true } });
for (const p of packs) console.log(JSON.stringify({ id: p.id.slice(0, 8), hh: p.householdId.slice(0, 8), snap: p.snapId?.slice(0, 8), name: p.name, status: p.status, verdict: p.verdict, deletedAt: p.deletedAt, expiryDate: p.expiryDate, addedAt: p.addedAt, reasons: p.verdictReasons.slice(0, 300), schedules: p.schedules.map((s) => s.times) }));
console.log("total", packs.length);
process.exit(0);
