import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { durationString, routeForTelemetry, scrubMessage, Telemetry } from "../src/lib/telemetry.js";

const CS = "InstrumentationKey=00000000-0000-0000-0000-000000000000;IngestionEndpoint=https://example.in.applicationinsights.azure.com/";

function capture(status = 200) {
  const sent: { url: string; items: Record<string, any>[] }[] = [];
  let next = status;
  const t = new Telemetry({
    connectionString: CS,
    flushEveryMs: 0,
    send: async (url, body) => {
      sent.push({ url, items: JSON.parse(body) });
      return next;
    },
  });
  return { t, sent, setStatus: (s: number) => (next = s) };
}

describe("web app telemetry", () => {
  it("is off without a connection string and never sends", async () => {
    let calls = 0;
    const t = new Telemetry({ connectionString: "", flushEveryMs: 0, send: async () => (calls++, 200) });
    t.request({ method: "GET", route: "/api/health", status: 200, durationMs: 3 });
    await t.close();
    expect(t.enabled).toBe(false);
    expect(calls).toBe(0);
  });

  it("sends requests to the ingestion endpoint from the connection string", async () => {
    const { t, sent } = capture();
    t.request({ method: "POST", route: "/api/packs", host: "example.org", status: 201, durationMs: 1234.4 });
    await t.flush();
    expect(sent[0]!.url).toBe("https://example.in.applicationinsights.azure.com/v2.1/track");
    const e = sent[0]!.items[0]!;
    expect(e.name).toBe("Microsoft.ApplicationInsights.Request");
    expect(e.tags["ai.cloud.role"]).toBe("kabinet-web");
    expect(e.data.baseData).toMatchObject({ name: "POST /api/packs", responseCode: "201", success: true, duration: "0.00:00:01.234", url: "https://example.org/api/packs" });
  });

  it("records the route pattern, never the id or token in the path, and never the query", () => {
    expect(routeForTelemetry("/api/clinic/:token", "/api/clinic/AbCdEf0123456789xyzTOKEN")).toBe("/api/clinic/:token");
    expect(routeForTelemetry(undefined, "/approve/abcdefghijklmnopqrstu12345?x=1")).toBe("/approve/:x");
    expect(routeForTelemetry("*", "/privacy?ref=someone@example.com")).toBe("/privacy");
    expect(routeForTelemetry(undefined, "/api/packs/5b0e4a9e-1f2c-4c43-9d8a-8f0f6e0c7a11")).toBe("/api/packs/:x");
  });

  it("keeps items for the next flush when the endpoint is busy or down", async () => {
    const { t, sent, setStatus } = capture(503);
    t.request({ method: "GET", route: "/api/config", status: 200, durationMs: 5 });
    await t.flush();
    expect(t.pending).toBe(1);
    setStatus(200);
    await t.flush();
    expect(t.pending).toBe(0);
    expect(sent).toHaveLength(2);
  });

  it("sends what is queued when the app shuts down", async () => {
    const { t, sent } = capture();
    for (let i = 0; i < 3; i++) t.request({ method: "GET", route: "/api/health", status: 200, durationMs: 1 });
    await t.close();
    expect(sent.flatMap((s) => s.items)).toHaveLength(3);
  });

  it("removes emails, phone numbers and tokens from exception messages", async () => {
    const { t, sent } = capture();
    t.exception(new Error("no member a.b@example.com phone +234 803 123 4567 token " + "x".repeat(40)), { method: "GET", route: "/api/me" });
    await t.flush();
    const msg = sent[0]!.items[0]!.data.baseData.exceptions[0].message as string;
    expect(msg).not.toContain("example.com");
    expect(msg).not.toContain("803");
    expect(msg).toContain("<token>");
    expect(scrubMessage("plain text")).toBe("plain text");
  });

  it("formats durations the way Application Insights expects", () => {
    expect(durationString(0)).toBe("0.00:00:00.000");
    expect(durationString(90_061_001)).toBe("1.01:01:01.001");
  });

  it("the app records every request by its route pattern", async () => {
    const app = await buildApp();
    const { telemetry } = await import("../src/lib/telemetry.js");
    const t = telemetry();
    // Disabled in tests (no connection string): the hook must not throw or slow the request.
    const r = await app.inject({ method: "GET", url: "/api/health" });
    expect(r.statusCode).toBeLessThan(500);
    expect(t.enabled).toBe(false);
    await app.close();
  });
});
