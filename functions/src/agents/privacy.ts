import { strToU8, zipSync } from "fflate";
import type { Db } from "../../../api/src/lib/db.js";
import { blobs } from "../../../api/src/lib/blob.js";
import { agentRun } from "../../../api/src/lib/agents.js";
import { decryptField } from "../../../api/src/lib/crypto.js";
import { exportHousehold } from "../../../api/src/lib/export.js";
import { emailHtml, mail } from "../../../api/src/lib/mailer.js";
import { purgeDeleted } from "../jobs/purge.js";
import type { Logger } from "../jobs/syncRun.js";

const LINK_HOURS = 72;

/** Privacy agent (hourly): finishes deletions within 24 hours and emails confirmations; builds exports. */
export async function privacyTick(d: Db, log: Logger): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};

  // Who to tell before their data is gone.
  const pending = await d.deletionRequest.findMany({ where: { purgedAt: null, softDeletedAt: { not: null } }, take: 50 });
  const recipients: string[] = [];
  for (const r of pending) {
    if (!r.householdId) continue;
    const members = await d.member.findMany({ where: { householdId: r.householdId, channel: "email", isReviewer: false } });
    for (const m of members) recipients.push(await decryptField(m.identityEnc).catch(() => ""));
  }
  const purge = await purgeDeleted(d, log);
  Object.assign(counts, purge);
  for (const to of recipients.filter(Boolean)) {
    await mail().send({
      to,
      subject: "Your Kabinet account has been deleted",
      text: "Your Kabinet account and all your household's data have been deleted. Database backups clear within 7 days. If you did not ask for this, reply to abdulrafiu@izusoft.tech.",
      html: emailHtml({ heading: "Your Kabinet account has been deleted", paragraphs: ["Your account and all your household's data have been deleted.", "Database backups clear within 7 days.", "If you did not ask for this, email abdulrafiu@izusoft.tech."] }),
    });
    counts.confirmations = (counts.confirmations ?? 0) + 1;
  }

  // Exports.
  const exports = await d.exportRequest.findMany({ where: { status: "pending" }, take: 10 });
  for (const e of exports) {
    await agentRun(d, "privacy", "export-request", { exportId: e.id }, async () => {
      const data = await exportHousehold(d, e.householdId);
      const zip = Buffer.from(zipSync({ "kabinet-export.json": strToU8(JSON.stringify(data, null, 2)), "README.txt": strToU8("Your Kabinet data, exported as JSON. Photos are not included; they are deleted after 90 days.\n") }));
      const path = `${e.householdId}/${e.id}.zip`;
      await blobs().put("exports", path, zip, "application/zip");
      const url = await blobs().readUrl("exports", path, LINK_HOURS * 60);
      const m = await d.member.findUnique({ where: { id: e.memberId } });
      if (m?.channel === "email") {
        const to = await decryptField(m.identityEnc);
        await mail().send({
          to,
          subject: "Your Kabinet data export is ready",
          text: `Your data export is ready. Download it within ${LINK_HOURS} hours: ${url}`,
          html: emailHtml({ heading: "Your data export is ready", paragraphs: [`The link works for ${LINK_HOURS} hours.`], buttons: [{ label: "Download my data", href: url }] }),
        });
      }
      await d.exportRequest.update({ where: { id: e.id }, data: { status: "done", blobPath: path, expiresAt: new Date(Date.now() + LINK_HOURS * 3600_000), completedAt: new Date() } });
      counts.exports = (counts.exports ?? 0) + 1;
      return { decision: "export_sent", reason: `Zip of ${zip.length} bytes, link valid ${LINK_HOURS}h.`, refId: e.id };
    });
  }
  // Expired export files are removed.
  const old = await d.exportRequest.findMany({ where: { status: "done", expiresAt: { lt: new Date() } } });
  for (const o of old) {
    if (o.blobPath) await blobs().remove("exports", o.blobPath).catch(() => undefined);
    await d.exportRequest.update({ where: { id: o.id }, data: { status: "expired", blobPath: null } });
  }
  return counts;
}
