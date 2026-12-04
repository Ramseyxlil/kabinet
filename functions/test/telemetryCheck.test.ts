import { beforeEach, describe, expect, it } from "vitest";
import { setDb } from "../../api/src/lib/db.js";
import { MemoryMailer, setMailer } from "../../api/src/lib/mailer.js";
import { getState } from "../../api/src/lib/agents.js";
import { fakeDb } from "../../api/test/fakeDb.js";
import { judge, telemetryCheck, type CheckSources } from "../src/agents/telemetryCheck.js";

let d: ReturnType<typeof fakeDb>;
let mailer: MemoryMailer;
beforeEach(() => {
  d = fakeDb();
  setDb(d);
  mailer = new MemoryMailer();
  setMailer(mailer);
});

const src = (web: [number, number] | null, func: [number, number] | null): CheckSources => ({
  platform: async (app) => (app === "web" ? web : func)?.[0] ?? null,
  insights: async (app) => (app === "web" ? web : func)?.[1] ?? null,
});

describe("telemetry check", () => {
  it("is ok when requests served and recorded match", async () => {
    const r = await telemetryCheck(d as never, src([120, 118], [60, 60]));
    expect(r.status).toBe("ok");
    expect(mailer.sent).toHaveLength(0);
    expect((await getState<{ status: string }>(d as never, "telemetry-check", { status: "" })).status).toBe("ok");
  });

  it("alerts once when traffic is flowing and no request reaches Application Insights", async () => {
    const r = await telemetryCheck(d as never, src([200, 0], [40, 40]));
    expect(r.status).toBe("missing");
    expect(r.detail.join(" ")).toContain("none reached Application Insights");
    await telemetryCheck(d as never, src([200, 0], [40, 40]));
    expect(mailer.sent).toHaveLength(0);
    const notes = await getState<{ subject: string }[]>(d as never, "monday-notes", []);
    expect(notes.map((n) => n.subject)).toEqual(["Requests stopped reaching Application Insights"]);
  });

  it("flags partial loss below half", async () => {
    const r = await telemetryCheck(d as never, src([100, 100], [80, 20]));
    expect(r.status).toBe("partial");
    expect((await getState<{ subject: string }[]>(d as never, "monday-notes", [])).at(-1)!.subject).toContain("Many requests are missing");
  });

  it("does not compare tiny traffic, so a quiet night never alerts", () => {
    expect(judge(30, { platform: 3, insights: 0 }, { platform: 2, insights: 0 }).status).toBe("ok");
  });

  it("says unknown, and never alerts, when the counts cannot be read", async () => {
    const r = await telemetryCheck(d as never, src(null, null));
    expect(r.status).toBe("unknown");
    expect(mailer.sent).toHaveLength(0);
  });
});
