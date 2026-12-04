// Loads every public page with the production headers (served through the API server) and fails on any
// Content Security Policy violation, console error or page error. Also checks that saved accessibility
// preferences are applied before the first frame is drawn.
import { test, expect } from "@playwright/test";

const PAGES = [["landing", "/"], ["privacy", "/privacy"], ["terms", "/terms"], ["delete-account", "/delete-account"], ["how it works", "/how-it-works"], ["not found", "/no-such-page"]];

async function watch(page) {
  const problems = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} blocked ${e.blockedURI || "inline"} (${e.sourceFile || ""}:${e.lineNumber})`));
  });
  return problems;
}

for (const [name, path] of PAGES) {
  test(`${name}: strict policy, no violations or console errors`, async ({ page }) => {
    const problems = await watch(page);
    const res = await page.goto(path);
    const policy = res.headers()["content-security-policy"] ?? "";
    expect(policy).toContain("script-src 'self' 'sha256-");
    expect(policy).toContain("style-src 'self' 'sha256-");
    expect(policy).toContain("style-src-attr 'none'");
    expect(policy).not.toContain("unsafe-inline");
    await page.waitForLoadState("load");
    await page.waitForTimeout(500);
    const violations = await page.evaluate(() => window.__csp);
    // A 404 page answers with status 404, which the browser logs as a failed resource; that one is expected.
    const errors = problems.filter((p) => !(path === "/no-such-page" && /status of 404/.test(p)));
    expect([...violations, ...errors]).toEqual([]);
    // The inline preference script ran (it marks the page as scripted).
    expect(await page.evaluate(() => document.documentElement.classList.contains("js"))).toBe(true);
  });
}

test("saved accessibility preferences apply before the first frame", async ({ page }) => {
  const problems = await watch(page);
  await page.addInitScript(() => {
    localStorage.setItem("kabinet-a11y", JSON.stringify({ size: 150, contrast: true, dyslexia: true }));
    // Callbacks queued here run just before the first frame is painted.
    requestAnimationFrame(() => {
      window.__firstFrame = { cls: document.documentElement.className, size: document.documentElement.style.fontSize };
    });
  });
  await page.goto("/");
  await page.waitForFunction(() => window.__firstFrame);
  const first = await page.evaluate(() => window.__firstFrame);
  expect(first.cls).toContain("pref-contrast");
  expect(first.cls).toContain("pref-dyslexia");
  expect(first.size).toBe("150%");
  expect([...(await page.evaluate(() => window.__csp)), ...problems]).toEqual([]);
});
