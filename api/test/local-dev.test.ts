// The local dev stack's fakes must never load in production, and the local admin token must be
// refused everywhere else.
import { afterEach, describe, expect, it, vi } from "vitest";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
  vi.resetModules();
});

describe("local dev mode guards", () => {
  it("refuses to install the fakes without KABINET_LOCAL=1", async () => {
    delete process.env.KABINET_LOCAL;
    const { assertLocal } = await import("../src/dev/local.js");
    expect(() => assertLocal()).toThrow(/KABINET_LOCAL/);
  });

  it("refuses to install the fakes when NODE_ENV=production, even with KABINET_LOCAL=1", async () => {
    process.env.KABINET_LOCAL = "1";
    process.env.NODE_ENV = "production";
    const { assertLocal } = await import("../src/dev/local.js");
    expect(() => assertLocal()).toThrow(/production/);
  });

  it("refuses a SQL login in production", async () => {
    process.env.NODE_ENV = "production";
    process.env.SQL_USER = "sa";
    const { sqlConfig } = await import("../src/lib/db.js");
    expect(() => sqlConfig()).toThrow(/local dev stack only/);
  });

  it("uses managed identity when no SQL login is set", async () => {
    delete process.env.SQL_USER;
    const { sqlConfig } = await import("../src/lib/db.js");
    expect(sqlConfig().authentication.type).toBe("token-credential");
    expect(sqlConfig().options.trustServerCertificate).toBe(false);
  });

  it("does not offer the local owner sign-in outside local dev mode", async () => {
    delete process.env.KABINET_LOCAL;
    const { harness } = await import("./support/harness.js");
    const h = await harness();
    const r = await h.app.inject({ method: "GET", url: "/api/admin-config" });
    expect(r.json().local).toBeUndefined();
    const me = await h.app.inject({ method: "GET", url: "/api/admin/me", headers: { authorization: "Bearer local-owner" } });
    expect([401, 403]).toContain(me.statusCode);
  });

  it("the fake model reads the fixture packs and leaves every other photo blank", async () => {
    process.env.KABINET_LOCAL = "1";
    process.env.NODE_ENV = "development";
    const { fakeModel } = await import("../src/dev/local.js");
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const m = fakeModel();
    const png = readFileSync(join(__dirname, "fixtures", "packs", "green-front.png")).toString("base64");
    const schema = { type: "object", properties: { nrn: { type: "object", properties: { value: { type: ["string", "null"] }, confidence: { type: "number" } } } } };
    const read = await m.json<{ nrn: { value: string; confidence: number } }>({ system: "", schemaName: "pack_fields", schema, parts: [{ type: "image", dataUrl: `data:image/png;base64,${png}` }] });
    expect(read.data.nrn).toEqual({ value: "A4-8550", confidence: 0.99 });
    const blank = await m.json<{ nrn: { value: string | null; confidence: number } }>({ system: "", schemaName: "pack_fields", schema, parts: [{ type: "image", dataUrl: "data:image/png;base64,AAAA" }] });
    expect(blank.data.nrn).toEqual({ value: null, confidence: 0 });
  });
});
