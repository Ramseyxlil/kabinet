// Tidies the shared review account after automated runs: test children ("Tobi 1234") older than
// two hours, their packs, and fixture packs left without a person. Soft deletes, as the app does.
// Never touches a household that is not a review account.
//   SQL_SERVER=... SQL_DATABASE=... tsx api/scripts/review-account-cleanup.ts [apply] [hours, default 2]
import { db } from "../src/lib/db.js";

const FIXTURE_PACKS = ["Paracetamol Paediatric Syrup", "Flu-Cof Tablets", "Zentrofen Forte", "Zonagin 500 mg Tablets", "Unknown medicine"];
const d = db();
const apply = process.argv[2] === "apply";
const hours = Number(process.argv[3] ?? 2);
const cutoff = new Date(Date.now() - hours * 3600e3);
const now = new Date();
for (const { householdId } of await d.member.findMany({ where: { isReviewer: true }, select: { householdId: true } })) {
  const kids = (await d.person.findMany({ where: { householdId, deletedAt: null, createdAt: { lt: cutoff } }, select: { id: true, displayName: true } })).filter((p) => /^Tobi \d+$/.test(p.displayName ?? ""));
  const kidIds = kids.map((k) => k.id);
  const packs = await d.pack.findMany({
    where: { householdId, deletedAt: null, OR: [{ personId: { in: kidIds.length ? kidIds : ["00000000-0000-0000-0000-000000000000"] } }, { personId: null, name: { in: FIXTURE_PACKS } }] },
    select: { id: true },
  });
  console.log(householdId.slice(0, 8), { testChildren: kids.length, packs: packs.length, applied: apply });
  if (!apply) continue;
  if (packs.length) await d.pack.updateMany({ where: { id: { in: packs.map((p) => p.id) } }, data: { deletedAt: now } });
  if (kidIds.length) await d.person.updateMany({ where: { id: { in: kidIds } }, data: { deletedAt: now } });
}
process.exit(0);
