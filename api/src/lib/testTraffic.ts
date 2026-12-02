// Test traffic: the review account, the devices it signs in on, and the load-test and e2e devices.
// PROBE's verdict watch, analytics and the investor metrics ignore all of it, so tests against
// production never look like real use.
import type { Db } from "./db.js";
import { getState, setState } from "./agents.js";

/** Device ids the automated runs use (load test, e2e checks, the emulator driver's API session). */
export const TEST_DEVICE_PREFIXES = ["loadtest-", "e2e-", "liveask-", "emulator-", "device-test"];
const KEY = "test-devices";
const MAX = 5000;

export type TestTraffic = { devices: Set<string>; households: Set<string>; members: Set<string> };

/** Called when a review account signs in: the phone it signs in on is a test device from then on. */
export async function markTestDevice(d: Db, deviceId: string | null | undefined): Promise<void> {
  if (!deviceId) return;
  const list = await getState<string[]>(d, KEY, []);
  if (list.includes(deviceId)) return;
  await setState(d, KEY, [deviceId, ...list].slice(0, MAX));
}

export async function testTraffic(d: Db): Promise<TestTraffic> {
  const [devices, reviewers] = await Promise.all([getState<string[]>(d, KEY, []), d.member.findMany({ where: { isReviewer: true }, select: { id: true, householdId: true } })]);
  return { devices: new Set(devices), households: new Set(reviewers.map((r) => r.householdId)), members: new Set(reviewers.map((r) => r.id)) };
}

export function isTest(t: TestTraffic, row: { deviceId?: string | null; householdId?: string | null; memberId?: string | null }): boolean {
  const dev = row.deviceId ?? "";
  return (
    TEST_DEVICE_PREFIXES.some((p) => dev.startsWith(p)) ||
    (!!dev && t.devices.has(dev)) ||
    (!!row.householdId && t.households.has(row.householdId)) ||
    (!!row.memberId && t.members.has(row.memberId))
  );
}
