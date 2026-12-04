// Mission control stub data, shared by the admin tests and the web audit.
export const FIXTURES = (now) => {
  const flags = Object.fromEntries(["snaps", "family_care", "paywall_family_care", "refill", "clinic_qr", "pgx_checks"].map((k) => [k, { on: k !== "paywall_family_care", message: { en: "Off", pcm: "Off" }, rolloutPct: 100, minAppVersion: null, allowList: [] }]));
  const tool = (describe, level = 1, reversible = true) => ({ describe, level, reversible });
  const agent = (name, role, extra = {}) => ({ name, role, job: `${role} work for Kabinet.`, runsIn: "functions", tools: { "x.run": tool("Do the routine job"), "x.big": { ...tool("A bigger change", 2), second: "CORE" } }, dataAllowed: ["counts"], monthlyBudgetUsd: 2, kpis: ["Done on time"], paused: false, pausedUntil: null, overrides: {}, spentUsd: 0.4, scorecard: { actions: 5, done: 5, refused: 0, failed: 0, needsOwner: 0 }, ...extra });
    return {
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
    "/api/admin/audit": { entries: [] },
    "/api/admin/deletion-requests": { requests: [] },
    "/api/admin/users": { users: [] },
    "/api/admin/broadcasts": { broadcasts: [] },
    "/api/admin/agents": { pending: [], decided: [], runs: [], week: [] },
    "/api/admin/alerts": { alerts: [] },
    "/api/admin/greenbook": { runs: [], products: 0 },
    "/api/admin/amber-products": { products: [] },
    "/api/admin/snaps": { snaps: [] },
  };
};
