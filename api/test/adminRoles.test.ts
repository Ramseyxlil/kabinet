// Admin roles: Owner can do everything; Pharmacist only rules; Support never sees health data,
// money, flags or rules. Every change is in the audit log.
import { beforeAll, describe, expect, it } from "vitest";
import { harness } from "./support/harness.js";
import { setAdminVerifier } from "../src/auth.js";
import { setSecretOverride } from "../src/lib/azure.js";
import { roleAllows } from "../src/lib/adminRoles.js";

const h = await harness();
const as = (email: string) => {
  setAdminVerifier(async () => ({ oid: `oid-${email}`, email, name: email }));
  return { authorization: "Bearer admin-token" };
};
const call = (method: "GET" | "POST" | "PUT", url: string, headers: Record<string, string>, payload?: unknown) => h.app.inject({ method, url, headers, ...(payload ? { payload: payload as never } : {}) });

beforeAll(async () => {
  setSecretOverride("admin-emails", "owner@example.org");
  setSecretOverride("admin-oids", "");
  const owner = as("owner@example.org");
  expect((await call("POST", "/api/admin/v2/roles", owner, { email: "pharm@example.org", role: "pharmacist" })).statusCode).toBe(200);
  expect((await call("POST", "/api/admin/v2/roles", owner, { email: "help@example.org", role: "support" })).statusCode).toBe(200);
});

describe("admin roles", () => {
  it("path rules", () => {
    expect(roleAllows("pharmacist", "POST", "/api/admin/v2/rules/G6PD_DAPSONE/signoff")).toBe(true);
    expect(roleAllows("pharmacist", "GET", "/api/admin/users")).toBe(false);
    expect(roleAllows("support", "POST", "/api/admin/users/x/reveal-health")).toBe(false);
    expect(roleAllows("support", "GET", "/api/admin/v2/support?status=open")).toBe(true);
    expect(roleAllows("support", "PUT", "/api/admin/v2/flags/refill")).toBe(false);
  });

  it("a stranger is refused", async () => {
    expect((await call("GET", "/api/admin/v2/me", as("nobody@example.org"))).statusCode).toBe(403);
  });

  it("the pharmacist can only touch rules, and their sign-off is audited", async () => {
    const p = as("pharm@example.org");
    expect((await call("GET", "/api/admin/v2/me", p)).json().role).toBe("pharmacist");
    const rules = await call("GET", "/api/admin/v2/rules", p);
    expect(rules.statusCode).toBe(200);
    expect(rules.json().v2.rules.every((r: { status: string }) => r.status === "pending")).toBe(true);
    expect((await call("POST", "/api/admin/v2/rules/READING_BP/signoff", p, { status: "approved", note: "Thresholds fine" })).statusCode).toBe(200);
    expect((await call("GET", "/api/admin/v2/rules", p)).json().v2.rules.find((r: { id: string }) => r.id === "READING_BP").status).toBe("approved");
    expect((await call("GET", "/api/admin/v2/today", p)).statusCode).toBe(403);
    expect((await call("GET", "/api/admin/users", p)).statusCode).toBe(403);
    expect((await call("PUT", "/api/admin/v2/flags/refill", p, { on: false })).statusCode).toBe(403);
    const audit = await h.db.auditLog.findMany({ where: { action: "rule.signoff" } });
    expect(audit[0]).toMatchObject({ actor: "pharm@example.org", target: "READING_BP" });
  });

  it("support can look people up and answer tickets but never sees health data, money or flags", async () => {
    const s = as("help@example.org");
    expect((await call("GET", "/api/admin/v2/today", s)).json().spend).toBeNull();
    expect((await call("GET", "/api/admin/v2/support", s)).statusCode).toBe(200);
    expect((await call("POST", "/api/admin/users/00000000-0000-0000-0000-000000000000/reveal-health", s, { reason: "x" })).statusCode).toBe(403);
    expect((await call("GET", "/api/admin/v2/money", s)).statusCode).toBe(403);
    expect((await call("PUT", "/api/admin/v2/flags/refill", s, { on: false })).statusCode).toBe(403);
    expect((await call("POST", "/api/admin/v2/rules/READING_BP/signoff", s, { status: "rejected" })).statusCode).toBe(403);
  });

  it("the owner changes a flag with rollout and minimum version; it is audited with before and after", async () => {
    const o = as("owner@example.org");
    const r = await call("PUT", "/api/admin/v2/flags/refill", o, { on: true, rolloutPct: 25, minAppVersion: "1.1.0", allowList: [] });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().flag).toMatchObject({ on: true, rolloutPct: 25, minAppVersion: "1.1.0" });
    const a = await h.db.auditLog.findMany({ where: { action: "flag.update" } });
    expect(a.at(-1)!.reason).toContain('"before"');
  });

  it("the kill switch needs the typed phrase and leaves checks on", async () => {
    const o = as("owner@example.org");
    expect((await call("POST", "/api/admin/v2/flags/kill-switch", o, { confirm: "yes" })).statusCode).toBe(400);
    expect((await call("POST", "/api/admin/v2/flags/kill-switch", o, { confirm: "TURN OFF" })).statusCode).toBe(200);
    const f = (await call("GET", "/api/admin/v2/flags", o)).json().features;
    expect(f.snaps.on).toBe(true);
    expect(f.family_care.on).toBe(false);
  });

  it("sponsor batches give codes once as CSV and revoking needs the typed name", async () => {
    const o = as("owner@example.org");
    const r = await call("POST", "/api/admin/v2/sponsors", o, { sponsorName: "Lagos Clinic", seats: 3, endsAt: new Date(Date.now() + 86_400_000 * 30).toISOString() });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().csv.trim().split("\n")).toHaveLength(4);
    expect((await call("POST", `/api/admin/v2/sponsors/${r.json().batchId}/revoke`, o, { confirm: "Lagos" })).statusCode).toBe(400);
    expect((await call("POST", `/api/admin/v2/sponsors/${r.json().batchId}/revoke`, o, { confirm: "Lagos Clinic" })).statusCode).toBe(200);
  });

  it("the audit log exports as CSV", async () => {
    const r = await call("GET", "/api/admin/v2/audit.csv", as("owner@example.org"));
    expect(r.headers["content-type"]).toContain("text/csv");
    expect(r.body.split("\n")[0]).toBe("when,who,action,target,detail");
  });
});
