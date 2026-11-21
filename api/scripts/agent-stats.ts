// Prints agent, alert and notification counts from the live database for the report.
//   SQL_SERVER=... tsx scripts/agent-stats.ts
import { db } from "../src/lib/db.js";
const d = db();
const since = new Date(Date.now() - 7 * 86_400_000);
const agents = await d.agentRun.groupBy({ by: ["agent", "decision"], _count: { _all: true } });
const last = await d.agentRun.groupBy({ by: ["agent"], _max: { startedAt: true } });
console.log(JSON.stringify({
  products: await d.product.count(),
  leaflets: await d.leafletText.groupBy({ by: ["status"], _count: { _all: true } }),
  alerts: await d.alert.groupBy({ by: ["status"], _count: { _all: true } }),
  triage: await d.alert.groupBy({ by: ["triageDecision"], _count: { _all: true } }),
  approvals: await d.approval.groupBy({ by: ["kind", "status"], _count: { _all: true } }),
  agents: agents.map((a) => `${a.agent} ${a.decision}: ${a._count._all}`),
  lastRun: last.map((a) => `${a.agent} ${a._max.startedAt?.toISOString()}`),
  sends7d: await d.notificationSend.groupBy({ by: ["channel", "status"], where: { createdAt: { gt: since } }, _count: { _all: true } }),
  pushDevices: await d.pushDevice.count({ where: { disabledAt: null } }),
  audit: await d.auditLog.count(),
  syncRuns: (await d.syncRun.findMany({ orderBy: { startedAt: "desc" }, take: 6 })).map((r) => `${r.kind} ${r.status} ${r.startedAt.toISOString()}`),
}, null, 1));
process.exit(0);
