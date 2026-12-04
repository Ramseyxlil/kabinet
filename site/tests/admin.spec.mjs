// Admin dashboard: every section for each role loads, passes axe (WCAG 2.2 AA), and every
// changing action asks for confirmation before it calls the API. The API is stubbed here; the
// server-side role checks are tested in api/test/adminRoles.test.ts.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const now = new Date().toISOString();
const flags = Object.fromEntries(["snaps", "family_care", "paywall_family_care", "refill", "clinic_qr", "pgx_checks"].map((k) => [k, { on: k !== "paywall_family_care", message: { en: "Off", pcm: "Off" }, rolloutPct: 100, minAppVersion: null, allowList: [] }]));
const tool = (describe, level = 1, reversible = true) => ({ describe, level, reversible });
const agent = (name, role, extra = {}) => ({ name, role, job: `${role} work for Kabinet.`, runsIn: "functions", tools: { "x.run": tool("Do the routine job"), "x.big": { ...tool("A bigger change", 2), second: "CORE" } }, dataAllowed: ["counts"], monthlyBudgetUsd: 2, kpis: ["Done on time"], paused: false, pausedUntil: null, overrides: {}, spentUsd: 0.4, scorecard: { actions: 5, done: 5, refused: 0, failed: 0, needsOwner: 0 }, ...extra });
const FIXTURES = {
  "/api/admin/v2/home": {
    brief: ["All fine.", "Nothing needs you.", "12 households joined this week."],
    status: { ok: true, needsYou: [] },
    approvals: 0,
    kpis: { households: { weeklyActive: 40, growth: 0.1, new7d: 12 }, checks: { week: 61 }, verdicts: { green: 50, amber: 9, red: 2 }, spend: { monthUsd: 21.4, budgetUsd: 70 }, crashFree: 0.99, support: { open: 1 }, revenue: { payingFamilies: 0, paywallOn: false, listPriceMonthly: "NGN 1,500" } },
    metrics: { recallsDelivered7d: 3, recallsDeliveredAll: 9, familyCareFamilies: 7, paidConversion: 0, cohorts: [{ week: "2026-10-12", size: 20, w1: 0.6, w2: 0.5, w3: 0.45, w4: 0.4 }] },
    activity: [{ at: now, agent: "SCOUT", text: "SCOUT published a NAFDAC alert (published; 41 packs matched, 41 households told).", status: "done" }, { at: now, agent: "SHIELD", text: "SHIELD needs you to approve: proposed a permanent ban.", status: "needs_owner" }],
  },
  "/api/admin/v2/agents/roster": { killed: false, agents: [agent("PILOT", "Chief of staff"), agent("SCOUT", "Alerts"), agent("SHIELD", "Trust and safety", { paused: true }), agent("ECHO", "Support")] },
  "/api/admin/v2/agents/actions": { actions: [{ id: "7", agent: "SCOUT", action: "alerts.auto_approve", level: 2, status: "done", inputSummary: "alert", reason: "official", result: "published; 41 households told", reversible: true, undone: false, secondCheck: "CORE: agreed", onBehalfOf: null, createdAt: now }] },
  "/api/admin/v2/restrictions": { restrictions: [{ id: "r1", kind: "invites", reason: "20 family invites in 24 hours.", until: now, createdAt: now, createdBy: "SHIELD", appealText: "My church group", appealStatus: "pending", appealDecidedBy: null, liftedAt: null, active: true }] },
  "/api/admin/v2/rtdn": { notifications: [{ at: now, kind: "SUBSCRIPTION_PURCHASED" }] },
  "/api/admin/v2/rules/versions": { current: { key: "v1.1-v2.2-abc", rules: [] }, approved: null, diff: [{ id: "READING_BP", change: "added", before: null, after: { id: "READING_BP", flag: "bp_sugar_log", source: "AHA" } }], history: [], upToDate: false },
  "/api/admin/v2/translations": { items: [{ id: "t1", lang: "yo", key: "stopUsing", source: "Stop using this medicine", draft: "Dawo lilo oogun yii", text: null, safety: true, status: "draft" }], counts: [{ lang: "yo", status: "draft", n: 579 }] },
  "/api/admin/v2/money/prices": { productId: "family_care", prices: [{ basePlanId: "monthly", regionCode: "NG", currencyCode: "NGN", amount: 1500 }] },
  "/api/admin/v2/live": { url: null },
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
  "/api/admin/agents": { pending: [], decided: [], runs: [], week: [] },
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
      if (url.pathname === "/api/admin/v2/pilot/ask") {
        const text = JSON.parse(req.postData() ?? "{}").text ?? "";
        const card = /pause/i.test(text) ? { proposalId: "11111111-1111-1111-1111-111111111111", title: "Pause SHIELD", change: "SHIELD stops acting until you resume it", affects: "Trust and safety", undoable: true, typedConfirm: null } : undefined;
        return route.fulfill({ json: { conversationId: "22222222-2222-2222-2222-222222222222", answer: { text: card ? "Pause SHIELD." : "All fine. 0 approvals and 0 appeals wait for you.", tool: card ? "pause_agent" : "status", ...(card ? { card } : { source: { from: "agent controls", at: now, link: "/admin/#agents" } }) } } });
      }
      if (url.pathname.startsWith("/api/admin/v2/pilot/cards/")) return route.fulfill({ json: { answer: { text: "Done. SHIELD paused.", tool: "pause_agent" } } });
      return route.fulfill({ json: { ok: true, csv: "code\nABCDE-12345\n" } });
    }
    if (url.pathname === "/api/admin/v2/me") return route.fulfill({ json: { admin: { email: `${role}@example.org` }, role } });
    const body = FIXTURES[url.pathname];
    return route.fulfill(body ? { json: body } : { json: {} });
  });
  return posted;
}


const OWNER_PAGES = [["home", "Retention by signup week"], ["approvals", "Nothing waits for you"], ["agents", "Trust and safety"], ["agents/SCOUT", "Autonomy"], ["people", "Users and families"], ["people/restrictions", "My church group"], ["data", "Alerts queue"], ["data/rules", "Rule versions"], ["data/translations", "Stop using this medicine"], ["data/rtdn", "subscription purchased"], ["settings", "Kill switch"], ["settings/money", "Prices in Google Play"], ["settings/security", "Audit log export"]];
const WIDTHS = [360, 768, 1280];
const axe = async (page) => {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  return r.violations.map((v) => `${v.id}: ${v.nodes.length} (${v.help}) ${v.nodes[0]?.target}`);
};

test.describe("Mission control pages at 360, 768 and 1280", () => {
  // The widths are set here, so one browser project is enough.
  test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "widths are set in the test"));
  for (const width of WIDTHS) {
    for (const [hash, text] of OWNER_PAGES) {
      test(`${width}px ${hash} loads, has no horizontal scroll and passes axe`, async ({ page }) => {
        await signedInAs(page, "owner");
        await page.setViewportSize({ width, height: 860 });
        await page.goto(`/admin/#${hash}`);
        await expect(page.getByText(text, { exact: false }).first()).toBeVisible();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow).toBeLessThanOrEqual(1);
        expect(await axe(page)).toEqual([]);
      });
    }
    test(`${width}px the PILOT panel opens, answers with a source, and confirms a card inline`, async ({ page }) => {
      const posted = await signedInAs(page, "owner");
      await page.setViewportSize({ width, height: 860 });
      await page.goto("/admin/#agents/SHIELD");
      await page.getByRole("button", { name: "Ask PILOT" }).click();
      const panel = page.getByRole("dialog", { name: "PILOT" });
      await expect(panel).toBeVisible();
      expect(await axe(page)).toEqual([]);
      await panel.getByRole("textbox").fill("What's the status?");
      await panel.getByRole("button", { name: "Ask" }).click();
      await expect(panel.getByText("From agent controls")).toBeVisible();
      await panel.getByRole("textbox").fill("Pause this agent");
      await panel.getByRole("button", { name: "Ask" }).click();
      await expect(panel.getByRole("group", { name: "Confirm: Pause SHIELD" })).toBeVisible();
      expect(posted.filter((p) => p.includes("/cards/"))).toEqual([]);
      expect(await axe(page)).toEqual([]);
      await panel.getByRole("button", { name: "Confirm" }).click();
      await expect(panel.getByText("Done. SHIELD paused.")).toBeVisible();
      expect(posted).toContain("POST /api/admin/v2/pilot/cards/11111111-1111-1111-1111-111111111111");
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
    });
  }
});

test("Home: the brief, the status banner, KPI cards that open their pages, and the plain activity feed", async ({ page }) => {
  await signedInAs(page, "owner");
  await page.goto("/admin/#home");
  await expect(page.getByText("12 households joined this week.")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Everything is OK." })).toBeVisible();
  await expect(page.getByText("SCOUT published a NAFDAC alert")).toBeVisible();
  // No raw ids or JSON on the page unless "details" is opened.
  expect(await page.locator("main").innerText()).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|"\w+":/);
  await page.getByRole("button", { name: /Spend this month/ }).click();
  await expect(page).toHaveURL(/#settings\/costs$/);
});

test("roles see only their menu items", async ({ page }) => {
  for (const [role, count] of [["owner", 6], ["support", 1], ["pharmacist", 1]]) {
    await signedInAs(page, role);
    await page.goto("/admin/");
    await expect(page.getByRole("navigation", { name: "Mission control" }).getByRole("link")).toHaveCount(count);
    await page.unrouteAll();
  }
});

test("the kill switch needs STOP AGENTS typed; a wrong answer sends nothing", async ({ page }) => {
  const posted = await signedInAs(page, "owner");
  await page.goto("/admin/#agents");
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("button", { name: "Kill switch" }).click();
  expect(posted).toEqual([]);
  page.once("dialog", (d) => d.accept("STOP AGENTS"));
  await page.getByRole("button", { name: "Kill switch" }).click();
  await expect.poll(() => posted).toContain("POST /api/admin/v2/agents/kill-switch");
});

test("a flag change asks for confirmation and is not sent if cancelled", async ({ page }) => {
  const posted = await signedInAs(page, "owner");
  await page.goto("/admin/#settings/flags");
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("row", { name: /refill/ }).getByRole("button", { name: "Save" }).click();
  expect(posted).toEqual([]);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("row", { name: /refill/ }).getByRole("button", { name: "Save" }).click();
  await expect.poll(() => posted).toContain("PUT /api/admin/v2/flags/refill");
});

test("a price change needs the new price typed", async ({ page }) => {
  const posted = await signedInAs(page, "owner");
  await page.goto("/admin/#settings/money");
  await page.getByLabel("New price").fill("2000");
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("button", { name: "Change price" }).click();
  expect(posted).toEqual([]);
  page.once("dialog", (d) => d.accept("NGN 2000"));
  await page.getByRole("button", { name: "Change price" }).click();
  await expect.poll(() => posted).toContain("PUT /api/admin/v2/money/prices");
});

test("revoking a sponsor batch needs the sponsor name typed", async ({ page }) => {
  const posted = await signedInAs(page, "owner");
  await page.goto("/admin/#settings/money");
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("button", { name: "Revoke" }).click();
  expect(posted).toEqual([]);
});

test("a pharmacist signs off a rule after confirming, and passes axe", async ({ page }) => {
  const posted = await signedInAs(page, "pharmacist");
  await page.goto("/admin/#data/rules");
  expect(await axe(page)).toEqual([]);
  page.on("dialog", (d) => d.accept(d.type() === "prompt" ? "Reviewed" : undefined));
  await page.getByRole("button", { name: "Sign off" }).click();
  await expect.poll(() => posted).toContain("POST /api/admin/v2/rules/READING_BP/signoff");
});

test("support sees People only and passes axe", async ({ page }) => {
  await signedInAs(page, "support");
  await page.goto("/admin/#people/support");
  await expect(page.getByText("Tickets").first()).toBeVisible();
  expect(await axe(page)).toEqual([]);
});

// The owner's 20 everyday questions, typed into the PILOT panel at each width. Each gets an answer
// with its source, and none of them sends a change (the API's PILOT tests check the tool chosen).
const TWENTY = ["What's the status?", "What needs me?", "How many households joined this week?", "How is retention looking?", "Which agent is costing the most?", "What did we spend this month?", "Did the last Play notification arrive?", "Which flags are on?", "Show me appeals SHIELD rejected this week", "How many open support messages?", "Is SCOUT running?", "What did FORGE do today?", "Any recalls this week?", "How many paying families?", "Who are the admins?", "Is the paywall on?", "What is the crash-free rate?", "Any alerts waiting?", "What did ECHO answer today?", "Show the agent status"];
for (const width of WIDTHS) {
  test(`${width}px PILOT answers the owner's 20 everyday questions with a source`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "widths are set in the test");
    const posted = await signedInAs(page, "owner");
    await page.setViewportSize({ width, height: 860 });
    await page.goto("/admin/#home");
    await page.getByRole("button", { name: "Ask PILOT" }).click();
    const panel = page.getByRole("dialog", { name: "PILOT" });
    for (const [i, q] of TWENTY.entries()) {
      await panel.getByRole("textbox").fill(q);
      await panel.getByRole("button", { name: "Ask" }).click();
      await expect(panel.getByText("From agent controls")).toHaveCount(i + 1);
    }
    expect(posted.filter((p) => p.includes("/pilot/ask"))).toHaveLength(20);
    expect(posted.filter((p) => p.includes("/cards/"))).toEqual([]);
    expect(await axe(page)).toEqual([]);
  });
}
