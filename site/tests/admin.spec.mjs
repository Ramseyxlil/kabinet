// Admin dashboard: every section for each role loads, passes axe (WCAG 2.2 AA), and every
// changing action asks for confirmation before it calls the API. The API is stubbed here; the
// server-side role checks are tested in api/test/adminRoles.test.ts.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const now = new Date().toISOString();
const flags = Object.fromEntries(["snaps", "family_care", "paywall_family_care", "refill", "clinic_qr", "pgx_checks"].map((k) => [k, { on: k !== "paywall_family_care", message: { en: "Off", pcm: "Off" }, rolloutPct: 100, minAppVersion: null, allowList: [] }]));
const FIXTURES = {
  "/api/admin/v2/today": { active: { day: 12, week: 40, month: 95 }, snapsToday: 31, verdictSplit7d: { green: 50, amber: 9, red: 2 }, checkins7d: 4, families: 7, subscribers: 0, appErrors24h: 3, spend: { todayTokensUsd: 0.12, monthUsd: 21.4, budgetUsd: 70 }, needsYou: [{ kind: "rules", count: 19, label: "19 rules waiting for pharmacist sign-off" }] },
  "/api/admin/overview": { weeklyActiveHouseholds: 40, weeklyActiveAnonymousDevices: 10, snapsPerHouseholdPerMonth: 3, shareRate: 0.1, retention4w: null, retention12w: null, verdictSplit: {}, topProducts: [], tokensToday: { prompt: 0, completion: 0, calls: 0, usd: 0 } },
  "/api/admin/v2/flags": { features: flags, all: Object.keys(flags), maintenance: { on: false }, minVersion: "1.0.0", latestVersion: "1.1.0" },
  "/api/admin/controls": { controls: { maintenance: { on: false, message: { en: "x", pcm: "x" }, until: null }, features: flags, minVersion: "1.0.0", latestVersion: "1.1.0", banner: null } },
  "/api/admin/v2/money": { paywall: false, billing: { productId: "family_care", basePlans: { monthly: "monthly", yearly: "yearly" }, trialDays: 30, earlyFamilies: { mode: "forever", graceDays: 30 }, listPrices: { NG: { monthly: "NGN 1,500", yearly: "NGN 15,000" } } }, activeSubscribers: 0, byRegion: [], months: [{ month: "2026-11", new: 2, cancelled: 0, refunded: 0, churn: 0 }], sponsors: [{ id: "b1", sponsorName: "Lagos Clinic", seats: 10, endsAt: now, revokedAt: null, redeemed: 2 }], playConsole: "https://play.google.com/console/developers" },
  "/api/admin/v2/rules": { v1: { version: 1, rules: [{ id: "R1_DUPLICATE_INGREDIENT", severity: "red", description: "Same ingredient twice", reviewStatus: "pending_pharmacist_review" }] }, v2: { version: 2, rules: [{ id: "READING_BP", flag: "bp_sugar_log", source: "American Heart Association", status: "pending", signedBy: null, signedAt: null, note: null }] } },
  "/api/admin/rules": { version: 1, rules: [] },
  "/api/admin/v2/support": { tickets: [{ id: "t1", kind: "feedback", errorCode: "K-SAVE-500", subject: "Save failed", body: "It did not save", status: "open", createdAt: now, replies: [] }] },
  "/api/admin/output-reports": { reports: [] },
  "/api/admin/v2/quality": { minVersion: "1.0.0", latestVersion: "1.1.0", adoption: [{ version: "1.1.0", count: 5 }], appErrors7d: 9 },
  "/api/admin/v2/errors": { top: [{ code: "K-SAVE-500", count: 3 }] },
  "/api/admin/v2/costs": { budgetUsd: 70, monthToDateUsd: 21.4, forecastUsd: 48, alertAt80: false, byService: [{ service: "Azure App Service", usd: 13 }], byFeature: { openAiTokensUsd: 2.1, emailsSent: 40 } },
  "/api/admin/config": { snapsPerDay: 20, dailyTokenCeiling: 1000000 },
  "/api/admin/v2/roles": { roles: [{ email: "pharm@example.org", role: "pharmacist" }], owners: ["owner@example.org"] },
  "/api/admin/deletion-requests": { requests: [] },
  "/api/admin/audit": { rows: [] },
  "/api/admin/users": { users: [] },
  "/api/admin/broadcasts": { broadcasts: [] },
  "/api/admin/agents": { agents: [], approvals: [], runs: [] },
  "/api/admin/alerts": { alerts: [] },
  "/api/admin/greenbook": { runs: [], products: 0 },
  "/api/admin/amber-products": { products: [] },
  "/api/admin/snaps": { snaps: [] },
};

async function signedInAs(page, role) {
  await page.addInitScript(() => {
    window.__kabinetAdminTest = true;
  });
  const posted = [];
  await page.route("**/api/admin**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() !== "GET") {
      posted.push(`${req.method()} ${url.pathname}`);
      return route.fulfill({ json: { ok: true, csv: "code\nABCDE-12345\n" } });
    }
    if (url.pathname === "/api/admin/v2/me") return route.fulfill({ json: { admin: { email: `${role}@example.org` }, role } });
    const body = FIXTURES[url.pathname];
    return route.fulfill(body ? { json: body } : { json: {} });
  });
  return posted;
}

const SECTIONS = {
  owner: [["today", "Needs you"], ["users", "Users and families"], ["flags", "Kill switch"], ["money", "Sponsor codes"], ["rules", "sign-off"], ["data", "Data"], ["agents", "Agents"], ["messages", "Messages"], ["support", "Tickets"], ["quality", "App version adoption"], ["costs", "By Azure service"], ["security", "Roles"]],
  pharmacist: [["rules", "sign-off"]],
  support: [["today", "Needs you"], ["users", "Users and families"], ["support", "Tickets"], ["quality", "App version adoption"]],
};

for (const [role, sections] of Object.entries(SECTIONS)) {
  test(`${role}: sees only their sections`, async ({ page }) => {
    await signedInAs(page, role);
    await page.goto("/admin/");
    const nav = page.getByRole("navigation", { name: "Admin sections" });
    await expect(nav.getByRole("button")).toHaveCount(sections.length);
  });

  for (const [tab, text] of sections) {
    test(`${role}: ${tab} loads and passes axe`, async ({ page }) => {
      await signedInAs(page, role);
      await page.goto(`/admin/#${tab}`);
      await expect(page.getByText(text).first()).toBeVisible();
      const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.length} (${v.help}) ${v.nodes[0]?.target}`)).toEqual([]);
    });
  }
}

test("a flag change asks for confirmation and is not sent if cancelled", async ({ page }) => {
  const posted = await signedInAs(page, "owner");
  await page.goto("/admin/#flags");
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("row", { name: /refill/ }).getByRole("button", { name: "Save" }).click();
  expect(posted).toEqual([]);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("row", { name: /refill/ }).getByRole("button", { name: "Save" }).click();
  await expect.poll(() => posted).toContain("PUT /api/admin/v2/flags/refill");
});

test("revoking a sponsor batch needs the sponsor name typed", async ({ page }) => {
  const posted = await signedInAs(page, "owner");
  await page.goto("/admin/#money");
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("button", { name: "Revoke" }).click();
  expect(posted).toEqual([]);
});

test("a pharmacist signs off a rule after confirming", async ({ page }) => {
  const posted = await signedInAs(page, "pharmacist");
  await page.goto("/admin/#rules");
  page.on("dialog", (d) => d.accept(d.type() === "prompt" ? "Reviewed" : undefined));
  await page.getByRole("button", { name: "Sign off" }).click();
  await expect.poll(() => posted).toContain("POST /api/admin/v2/rules/READING_BP/signoff");
});

test("works on a phone: no horizontal scroll on Today", async ({ page }) => {
  await signedInAs(page, "owner");
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/admin/#today");
  await expect(page.getByText("Needs you")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
