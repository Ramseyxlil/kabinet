// One timer for the frequent jobs.
//
// Why: on Flex Consumption every non-HTTP function scales on its own and back to zero between
// runs, so seven separate 2 to 15 minute timers started a new instance for almost every run
// (about 1,600 instances a day on 25 Nov to 1 Dec 2026), each with its own start-up logs. One
// timer every 2 minutes runs whichever jobs are due, each isolated so one failure never stops
// the others.

export type JobName = "approvals-sync" | "broadcast-sender" | "uptime-probe" | "output-reports" | "missed-dose-chain" | "ops-agent" | "fasting-revert" | "privacy-agent" | "knowledge-index" | "core-watch" | "echo" | "shield" | "shield-appeals" | "queues";

/** Every job with its period in minutes and offset within the hour (the old cron schedules). */
export const SCHEDULE: { name: JobName; every: number; at?: number }[] = [
  { name: "approvals-sync", every: 2 },
  { name: "broadcast-sender", every: 2 },
  { name: "uptime-probe", every: 5 },
  { name: "output-reports", every: 5 },
  { name: "missed-dose-chain", every: 10 },
  { name: "ops-agent", every: 15 },
  { name: "fasting-revert", every: 60, at: 5 },
  { name: "privacy-agent", every: 60, at: 10 },
  // Ask Kabinet's sources: help pages and leaflets not yet indexed, 40 at a time.
  { name: "knowledge-index", every: 10, at: 4 },
  // Agent workforce (v2.0 Phase 4).
  { name: "core-watch", every: 10, at: 6 },
  { name: "echo", every: 10, at: 8 },
  { name: "shield", every: 30, at: 12 },
  { name: "shield-appeals", every: 60, at: 40 },
  // Every queue that used to wait for the owner, cleared by agents with a second agent checking.
  { name: "queues", every: 30, at: 20 },
];

/** The tick runs every 2 minutes, so a job is due when its slot falls inside this 2-minute window. */
export const TICK_MINUTES = 2;

export function dueJobs(minuteOfHour: number): JobName[] {
  return SCHEDULE.filter((j) => (((minuteOfHour - (j.at ?? 0)) % j.every) + j.every) % j.every < TICK_MINUTES).map((j) => j.name);
}

export type JobOutcome = { name: JobName; ok: boolean; ms: number; error?: string };

/** Runs the due jobs one after another; a failing job is recorded and the rest still run. */
export async function runDue(minuteOfHour: number, run: (name: JobName) => Promise<unknown>): Promise<JobOutcome[]> {
  const out: JobOutcome[] = [];
  for (const name of dueJobs(minuteOfHour)) {
    const t = Date.now();
    try {
      await run(name);
      out.push({ name, ok: true, ms: Date.now() - t });
    } catch (e) {
      out.push({ name, ok: false, ms: Date.now() - t, error: e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300) });
    }
  }
  return out;
}
