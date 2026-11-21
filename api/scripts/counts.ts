import { db } from "../src/lib/db.js";
const d = db();
const leaf = await d.leafletText.groupBy({ by: ["status", "method"], _count: { _all: true } });
console.log(JSON.stringify({
  products: await d.product.count(),
  withSmpc: await d.product.count({ where: { smpcUrl: { not: null } } }),
  withManufacturer: await d.product.count({ where: { manufacturer: { not: null } } }),
  leaflets: leaf.map((l) => `${l.status}/${l.method}:${l._count._all}`),
  alerts: (await d.alert.groupBy({ by: ["status"], _count: { _all: true } })).map((a) => `${a.status}:${a._count._all}`),
  oldestAlert: (await d.alert.findFirst({ orderBy: { publishedAt: "asc" } }))?.publishedAt,
  newestAlert: (await d.alert.findFirst({ orderBy: { publishedAt: "desc" } }))?.publishedAt,
  runs: (await d.syncRun.findMany({ orderBy: { startedAt: "desc" }, take: 6 })).map((r) => `${r.kind} ${r.status} ${r.startedAt.toISOString()} ${r.counts}`),
}, null, 1));
process.exit(0);
