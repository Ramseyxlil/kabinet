import type { Db } from "../../../api/src/lib/db.js";
import { getSecret } from "../../../api/src/lib/azure.js";
import { hmac } from "../../../api/src/lib/crypto.js";
import { notifyHousehold } from "../../../api/src/lib/notify.js";

/**
 * Sends one push to the Play reviewer account's devices, through the same path as real alerts.
 * Used by the emulator test to prove push reaches a phone. Only the reviewer account can be targeted.
 */
export async function sendReviewerTestPush(d: Db, now = new Date()) {
  const email = (await getSecret("reviewer-email")).toLowerCase();
  const member = await d.member.findUnique({ where: { identityHash: await hmac("otp-pepper", `email:${email}`) } });
  if (!member || member.deletedAt) return { sent: false, reason: "reviewer account not found" };
  const devices = await d.pushDevice.count({ where: { memberId: member.id, disabledAt: null } });
  const stamp = now.toISOString();
  const r = await notifyHousehold(
    d,
    {
      householdId: member.householdId,
      type: "test",
      priority: "critical",
      title: { en: "Kabinet test notification", pcm: "Kabinet test notification" },
      body: { en: `Push works. Sent ${stamp.slice(11, 19)} UTC.`, pcm: `Push dey work. We send am ${stamp.slice(11, 19)} UTC.` },
      dedupeKey: `test-push:${stamp}`,
      channels: ["push", "inapp"],
    },
    now,
  );
  return { sent: true, sentAt: stamp, devices, sends: r.sends };
}
