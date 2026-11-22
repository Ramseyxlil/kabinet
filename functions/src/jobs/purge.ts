import type { Db } from "../../../api/src/lib/db.js";
import { blobs } from "../../../api/src/lib/blob.js";
import { pj } from "../../../api/src/lib/json.js";
import { Run, type Logger } from "./syncRun.js";

/** Hard-deletes households that were soft-deleted. Runs every 6 hours, so data is gone within 24 hours. */
export async function purgeDeleted(d: Db, log: Logger): Promise<Record<string, number>> {
  const run = await Run.start<Record<string, never>>(d, "purge", {}, log, false);
  try {
    const reqs = await d.deletionRequest.findMany({ where: { purgedAt: null, softDeletedAt: { not: null } }, take: 50 });
    for (const r of reqs) {
      const hh = r.householdId;
      if (hh) {
        const snaps = await d.snap.findMany({ where: { householdId: hh }, select: { id: true, photoPaths: true } });
        for (const s of snaps) for (const p of pj<string[]>(s.photoPaths, [])) await blobs().remove("pack-photos", p).catch(() => undefined);
        const docs = await d.document.findMany({ where: { householdId: hh }, select: { photoPaths: true } });
        for (const x of docs) for (const p of pj<string[]>(x.photoPaths, [])) await blobs().remove("doc-photos", p).catch(() => undefined);
        const packs = await d.pack.findMany({ where: { householdId: hh }, select: { id: true } });
        for (const p of packs) await blobs().remove("share-cards", `${p.id}.png`).catch(() => undefined);
        const packIds = packs.map((p) => p.id);
        const members = await d.member.findMany({ where: { householdId: hh }, select: { id: true } });
        const memberIds = members.map((m) => m.id);
        await d.schedule.deleteMany({ where: { packId: { in: packIds } } });
        await d.doseLog.deleteMany({ where: { householdId: hh } });
        await d.diaryEntry.deleteMany({ where: { householdId: hh } });
        await d.reading.deleteMany({ where: { householdId: hh } });
        await d.clinicShare.deleteMany({ where: { householdId: hh } });
        await d.fastingPlan.deleteMany({ where: { householdId: hh } });
        await d.familyMember.deleteMany({ where: { householdId: hh } });
        await d.alertMatch.deleteMany({ where: { householdId: hh } });
        await d.pack.deleteMany({ where: { householdId: hh } });
        await d.person.deleteMany({ where: { householdId: hh } });
        await d.document.deleteMany({ where: { householdId: hh } });
        await d.snap.deleteMany({ where: { householdId: hh } });
        await d.event.deleteMany({ where: { householdId: hh } });
        await d.outputReport.deleteMany({ where: { householdId: hh } });
        await d.nafdacReportDraft.deleteMany({ where: { householdId: hh } });
        await d.consent.deleteMany({ where: { householdId: hh } });
        await d.refreshToken.deleteMany({ where: { memberId: { in: memberIds } } });
        await d.member.deleteMany({ where: { householdId: hh } });
        await d.household.deleteMany({ where: { id: hh } });
        run.inc("households");
      }
      await d.deletionRequest.update({ where: { id: r.id }, data: { purgedAt: new Date(), status: "done" } });
      run.inc("requests");
    }
    // Checks made without an account are kept for 12 months (privacy policy).
    const yearAgo = new Date(Date.now() - 365 * 86400_000);
    const oldAnon = await d.snap.findMany({ where: { householdId: null, createdAt: { lt: yearAgo } }, select: { id: true, photoPaths: true }, take: 500 });
    for (const s of oldAnon) for (const p of pj<string[]>(s.photoPaths, [])) await blobs().remove("pack-photos", p).catch(() => undefined);
    if (oldAnon.length) run.inc("anonymousSnaps", (await d.snap.deleteMany({ where: { id: { in: oldAnon.map((s) => s.id) } } })).count);
    // Expired OTP challenges are not needed after a day.
    const old = await d.otpChallenge.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 86400_000) } } });
    run.inc("otpChallenges", old.count);
    await run.finish("ok");
  } catch (e) {
    await run.finish("failed", e);
    throw e;
  }
  return run.counts;
}
