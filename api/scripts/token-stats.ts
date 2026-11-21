// Token use per snap, measured from the Snaps table (photo snaps only).
import { db } from "../src/lib/db.js";
const rows = await db().snap.findMany({ where: { source: "photo", status: "confirmed" }, select: { promptTokens: true, completionTokens: true, cacheHit: true, modelCalls: true } });
const n = rows.length;
const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + f(r), 0);
const read = await db().$queryRawUnsafe<{ p: number; c: number }[]>("SELECT AVG(CAST(promptTokens AS FLOAT)) p, AVG(CAST(completionTokens AS FLOAT)) c FROM dbo.Snap WHERE source='photo' AND modelCalls=1");
const explain = await db().$queryRawUnsafe<{ p: number; c: number; n: number }[]>("SELECT AVG(CAST(promptTokens AS FLOAT)) p, AVG(CAST(completionTokens AS FLOAT)) c, COUNT(*) n FROM dbo.Snap WHERE source='photo' AND modelCalls=2");
const usage = await db().usageDay.findMany({});
console.log(JSON.stringify({ photoSnaps: n, avgPrompt: sum((r) => r.promptTokens) / n, avgCompletion: sum((r) => r.completionTokens) / n, readOnly: read[0], readPlusExplain: explain[0], usageDays: usage }, null, 2));
process.exit(0);
