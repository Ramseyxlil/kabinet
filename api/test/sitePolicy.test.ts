import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BASE_DIRECTIVES, loadSitePolicies, serialise, sitePagePolicy } from "../src/lib/sitePolicy.js";

describe("site Content Security Policy", () => {
  it("allows inline code only by hash and forbids style attributes", () => {
    const p = sitePagePolicy({ script: ["'sha256-AAA='"], style: ["'sha256-BBB='"] });
    expect(p).toContain("script-src 'self' 'sha256-AAA='");
    expect(p).toContain("style-src 'self' 'sha256-BBB='");
    expect(p).toContain("style-src-attr 'none'");
    expect(p).toContain("script-src-attr 'none'");
    expect(p).not.toContain("unsafe-inline");
    expect(p).not.toContain("unsafe-eval");
  });

  it("maps clean URLs and file names to each page's own policy", () => {
    const dir = mkdtempSync(join(tmpdir(), "csp-"));
    writeFileSync(join(dir, "csp.json"), JSON.stringify({ "index.html": { script: ["'sha256-I='"], style: [] }, "privacy.html": { script: ["'sha256-P='"], style: [] } }));
    const m = loadSitePolicies(dir);
    expect(m.get("/")).toContain("'sha256-I='");
    expect(m.get("/index.html")).toContain("'sha256-I='");
    expect(m.get("/privacy")).toContain("'sha256-P='");
    expect(m.get("/privacy.html")).toContain("'sha256-P='");
    expect(m.get("/privacy")).not.toContain("'sha256-I='");
  });

  it("keeps the base policy for the API and admin unchanged", () => {
    expect(serialise(BASE_DIRECTIVES)).toBe(
      "default-src 'self';base-uri 'self';font-src 'self';form-action 'self';frame-ancestors 'none';img-src 'self' data: blob: https://*.blob.core.windows.net;object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' 'unsafe-inline';media-src 'self' https://*.blob.core.windows.net;connect-src 'self' https://login.microsoftonline.com;frame-src https://login.microsoftonline.com;upgrade-insecure-requests",
    );
  });
});
