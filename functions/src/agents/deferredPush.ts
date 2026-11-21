import type { Db } from "../../../api/src/lib/db.js";
import { inQuietHours, sendDeferredPush } from "../../../api/src/lib/notify.js";

/**
 * Sends normal pushes that quiet hours held back. Runs at 07:00 WAT (06:00 UTC) and every
 * 15 minutes as a catch-up, but only outside quiet hours.
 */
export async function flushDeferredPushes(d: Db, now = new Date()): Promise<{ sent: number; skipped: boolean }> {
  if (inQuietHours(now)) return { sent: 0, skipped: true };
  const held = await d.notificationSend.findMany({ where: { channel: "push", status: "deferred_quiet_hours", createdAt: { gt: new Date(now.getTime() - 2 * 86400_000) } }, take: 500 });
  let sent = 0;
  for (const h of held) if (await sendDeferredPush(d, h.id)) sent++;
  return { sent, skipped: false };
}
