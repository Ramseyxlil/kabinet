// Prints a few counts from the live database. Usage: SQL_SERVER=... tsx scripts/db-query.ts
import { db } from "../src/lib/db.js";
const d = db();
const runs = await d.syncRun.findMany({ orderBy: { startedAt: "desc" }, take: 8 });
console.log("products", await d.product.count(), "leaflets", await d.leafletText.count(), "alerts", await d.alert.count());
console.log("alerts by status", await d.alert.groupBy({ by: ["status"], _count: { _all: true } }));
for (const r of runs) console.log(r.kind, r.status, r.startedAt.toISOString(), r.counts, r.error?.slice(0, 200) ?? "");
process.exit(0);
