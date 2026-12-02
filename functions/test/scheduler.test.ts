import { describe, expect, it } from "vitest";
import { dueJobs, runDue, SCHEDULE, TICK_MINUTES } from "../src/scheduler.js";

const ticks = Array.from({ length: 60 / TICK_MINUTES }, (_, i) => i * TICK_MINUTES);
const runsPerHour = (name: string) => ticks.filter((m) => dueJobs(m).includes(name as never)).length;

describe("scheduler", () => {
  it("keeps each job's old cadence over an hour", () => {
    expect(runsPerHour("approvals-sync")).toBe(30);
    expect(runsPerHour("broadcast-sender")).toBe(30);
    expect(runsPerHour("uptime-probe")).toBe(12);
    expect(runsPerHour("output-reports")).toBe(12);
    expect(runsPerHour("missed-dose-chain")).toBe(6);
    expect(runsPerHour("ops-agent")).toBe(4);
    expect(runsPerHour("fasting-revert")).toBe(1);
    expect(runsPerHour("privacy-agent")).toBe(1);
  });

  it("runs the hourly jobs at their old minute", () => {
    expect(ticks.filter((m) => dueJobs(m).includes("fasting-revert"))).toEqual([6]);
    expect(ticks.filter((m) => dueJobs(m).includes("privacy-agent"))).toEqual([10]);
  });

  it("never leaves a gap longer than the job's period plus one tick", () => {
    for (const j of SCHEDULE) {
      const at = [...ticks, ...ticks.map((m) => m + 60)].filter((m) => dueJobs(m % 60).includes(j.name));
      const gaps = at.slice(1).map((m, i) => m - at[i]!);
      expect(Math.max(...gaps)).toBeLessThanOrEqual(j.every + TICK_MINUTES);
    }
  });

  it("a failing job is recorded and the others still run", async () => {
    const ran: string[] = [];
    const out = await runDue(0, async (n) => {
      ran.push(n);
      if (n === "approvals-sync") throw new Error("boom");
    });
    expect(ran).toEqual(dueJobs(0));
    expect(out.find((o) => o.name === "approvals-sync")).toMatchObject({ ok: false, error: "boom" });
    expect(out.filter((o) => o.ok).length).toBe(ran.length - 1);
  });
});
