// Web audit: every website page and every Mission control page at 360, 768 and 1280 px in a real
// browser (Chromium), on a throttled 4G phone profile (Lighthouse's: 150 ms RTT, 1.6 Mbit/s down,
// CPU 4x slower). For each: a screenshot, first load time (load event and largest paint), the time
// to switch to it from another Mission control page, JavaScript bytes, console errors, failed
// requests, horizontal overflow and axe (WCAG 2.2 AA) violations.
//
// Usage: node tools/web-audit.mjs <label> [baseUrl]
//   The website is read from baseUrl (default: the local server through the API, as the tests do).
//   Mission control is signed in with the test stub (window.__kabinetAdminTest) and stubbed data, the
//   same as site/tests/admin.spec.mjs, because the real one needs the owner's Microsoft sign-in.
// Writes docs/web-audit/<label>/*.png and docs/web-audit/<label>.json.
import { chromium } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FIXTURES } from "../tests/admin-fixtures.mjs";

const label = process.argv[2] ?? "before";
const base = process.argv[3] ?? "http://127.0.0.1:4180";
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const outDir = join(root, "docs", "web-audit", label);
mkdirSync(outDir, { recursive: true });

const SITE = ["/", "/privacy.html", "/terms.html", "/delete-account.html", "/join.html", "/clinic.html", "/404.html", "/how-it-works"];
const ADMIN = ["home", "approvals", "agents", "agents/SCOUT", "people", "people/restrictions", "data", "data/rules", "data/translations", "settings", "settings/money", "settings/security", "pilot"];
const WIDTHS = [360, 768, 1280];
const now = new Date().toISOString();

async function throttle(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
}

async function stubAdmin(page) {
  await page.addInitScript(() => {
    window.__kabinetAdminTest = true;
  });
  await page.route("**/api/admin**", async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() !== "GET") return route.fulfill({ json: { ok: true } });
    if (url.pathname === "/api/admin/v2/me") return route.fulfill({ json: { admin: { email: "owner@example.org" }, role: "owner" } });
    return route.fulfill({ json: FIXTURES(now)[url.pathname] ?? {} });
  });
}

async function measure(browser, url, width, name, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 780 : 900 }, deviceScaleFactor: width < 600 ? 2 : 1, isMobile: width < 600, hasTouch: width < 600 });
  const page = await ctx.newPage();
  const errors = [];
  const failed = [];
  let jsBytes = 0;
  page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 200)));
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  page.on("requestfailed", (r) => failed.push(`${r.url().slice(0, 120)} ${r.failure()?.errorText ?? ""}`));
  page.on("response", async (r) => {
    if (/javascript/.test(r.headers()["content-type"] ?? "") || /\.m?js(\?|$)/.test(r.url())) {
      try {
        jsBytes += (await r.body()).length;
      } catch {}
    }
    if (r.status() >= 400 && !/favicon/.test(r.url())) failed.push(`${r.status()} ${r.url().slice(0, 120)}`);
  });
  if (opts.admin) await stubAdmin(page);
  await throttle(page);
  await page.addInitScript(() => {
    window.__lcp = 0;
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__lcp = Math.max(window.__lcp, e.startTime);
    }).observe({ type: "largest-contentful-paint", buffered: true });
  });
  const t0 = Date.now();
  let status = "ok";
  try {
    await page.goto(url, { waitUntil: "load", timeout: 60_000 });
    if (opts.ready) await page.waitForSelector(opts.ready, { timeout: 30_000 }).catch(() => (status = "content did not appear"));
    await page.waitForTimeout(600);
  } catch (e) {
    status = String(e).slice(0, 120);
  }
  const wall = Date.now() - t0;
  const timing = await page.evaluate(() => {
    const n = performance.getEntriesByType("navigation")[0];
    return { load: Math.round(n?.loadEventEnd ?? 0), lcp: Math.round(window.__lcp ?? 0), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  }).catch(() => ({ load: 0, lcp: 0, overflow: 0 }));
  let axe = [];
  try {
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    axe = r.violations.map((v) => `${v.id} (${v.nodes.length})`);
  } catch {}
  let switchMs = null;
  let switchInPageMs = null;
  if (opts.switchTo) {
    // Time from clicking another page in the menu to its content showing (data already cached or not).
    const s = Date.now();
    await page.evaluate((h) => (location.hash = h), opts.switchTo.hash);
    await page.waitForSelector(opts.switchTo.ready, { timeout: 15_000 }).catch(() => undefined);
    switchMs = Date.now() - s;
    await page.evaluate((h) => (location.hash = h), opts.back);
    await page.waitForTimeout(600);
    // The same switch timed inside the page: from the menu change to Home's own content on screen
    // (the test above also counts Playwright's polling, slowed 4x with the CPU).
    switchInPageMs = await page
      .evaluate(
        ({ hash, text }) =>
          new Promise((done) => {
            const t = performance.now();
            location.hash = hash;
            const check = () => (document.querySelector("main")?.textContent?.includes(text) ? requestAnimationFrame(() => done(Math.round(performance.now() - t))) : requestAnimationFrame(check));
            requestAnimationFrame(check);
            setTimeout(() => done(null), 10_000);
          }),
        { hash: opts.switchTo.hash, text: opts.switchTo.text },
      )
      .catch(() => null);
  }
  const file = `${name.replace(/[^a-z0-9]+/gi, "_")}-${width}.png`;
  await page.screenshot({ path: join(outDir, file), fullPage: true }).catch(() => undefined);
  await ctx.close();
  return { name, width, url, status, wallMs: wall, loadMs: timing.load, lcpMs: timing.lcp, switchMs, switchInPageMs, jsKB: Math.round(jsBytes / 1024), overflow: timing.overflow, consoleErrors: errors, failed, axe, screenshot: `web-audit/${label}/${file}` };
}

const browser = await chromium.launch();
const rows = [];
for (const width of WIDTHS) {
  if (process.env.ONLY !== "admin") for (const p of SITE) rows.push(await measure(browser, `${base}${p}`, width, `site${p === "/" ? "/index" : p}`, { ready: "main, h1" }));
  if (process.env.ONLY !== "site") for (const h of ADMIN) {
    const hash = h === "pilot" ? "home" : h;
    rows.push(await measure(browser, `${base}/admin/#${h}`, width, `admin/${h}`, { admin: true, ready: "main h1, main h2, [role=dialog]", ...(h === "home" ? {} : { switchTo: { hash: "#home", ready: "main h1, main h2", text: "Retention by signup week" }, back: `#${hash}` }) }));
  }
}
await browser.close();
writeFileSync(join(root, "docs", "web-audit", `${label}.json`), JSON.stringify(rows, null, 2));
const bad = rows.filter((r) => r.status !== "ok" || r.consoleErrors.length || r.failed.length || r.overflow > 1 || r.axe.length);
console.log(`${rows.length} page views, ${bad.length} with a problem`);
for (const r of rows) console.log(`${r.width}\t${r.name}\tload ${r.loadMs} ms\tLCP ${r.lcpMs} ms\tswitch ${r.switchMs ?? "-"} ms\tJS ${r.jsKB} KB\t${r.status}${r.overflow > 1 ? `\toverflow ${r.overflow}px` : ""}${r.axe.length ? `\taxe ${r.axe.join(",")}` : ""}${r.consoleErrors.length ? `\terrors ${r.consoleErrors.length}` : ""}${r.failed.length ? `\tfailed ${r.failed.length}` : ""}`);
