// The agent workforce: one ID card per agent. Permissions here are the defaults; only the owner can
// change them (Mission control or PILOT with a typed confirmation), never an agent.
//
// Autonomy levels, enforced by the policy engine on every tool call:
//   1  Auto: routine, reversible.
//   2  Auto plus a second agent: CORE (or the named agent) must agree first.
//   3  Owner: only the two kinds in OWNER_ONLY. They never block anything: each becomes an item
//      in Approvals and, with no answer in 14 days, the safe default applies and it closes itself.
//
// Kabinet runs on its own (owner's decision, 4 Dec 2026): releases, permanent bans, spending over
// budget and every queue are handled by agents with a second agent checking. Every action is
// logged with Undo, the kill switch stays, and PROBE keeps watching.

export type Level = 1 | 2 | 3;
export type AgentName =
  | "PILOT" | "CORE" | "SCOUT" | "LEDGER" | "PROBE" | "ECHO" | "SHIELD" | "PULSE"
  | "PATCH" | "VAULT" | "HERALD" | "FORGE" | "LENS" | "KEEPER" | "COIN";

/** The only things the owner decides. Never applied automatically, never blocking: with no answer
 * in 14 days the safe default applies (the current rule stays; no data is shared). */
export const OWNER_ONLY = ["safety_rule_change", "legal_request"] as const;
/** How long an owner item waits before the safe default applies and it closes itself. */
export const OWNER_DEFAULT_DAYS = 14;
/** Agents that keep running when spend is over budget: recall alerts and verdicts depend on them. */
export const ESSENTIAL: readonly AgentName[] = ["SCOUT", "CORE", "PROBE", "LEDGER", "PULSE"];
export type OwnerOnly = (typeof OWNER_ONLY)[number];

export type ActionSpec = { level: Level; reversible: boolean; second?: AgentName; ownerKind?: OwnerOnly; describe: string };

export type AgentCard = {
  name: AgentName;
  role: string;
  job: string;
  /** Where it runs: an Azure Function on the scheduler, the API, or GitHub Actions. */
  runsIn: "functions" | "api" | "github";
  tools: Record<string, ActionSpec>;
  dataAllowed: string[];
  monthlyBudgetUsd: number;
  kpis: string[];
};

const a = (level: Level, reversible: boolean, describe: string, extra: Partial<ActionSpec> = {}): ActionSpec => ({ level, reversible, describe, ...extra });

export const AGENTS: Record<AgentName, AgentCard> = {
  PILOT: {
    name: "PILOT", role: "Chief of staff", runsIn: "api",
    job: "The owner's copilot in Mission control. Answers from typed tools over live data and makes changes only after the owner confirms a card, through the same policy engine.",
    tools: {
      "read.*": a(1, true, "Read metrics, agents, audit, approvals, flags, alerts, costs, tickets, releases, payments"),
      "flags.set": a(1, true, "Turn a feature flag on or off"),
      "approvals.decide": a(1, true, "Approve or reject items in Approvals after the owner confirms (bulk needs APPROVE <count> typed)"),
      "flags.paywall_self": a(1, true, "Turn the paywall on or off for the owner's account only"),
      "agents.pause": a(1, true, "Pause or resume an agent"),
      "agents.run": a(1, true, "Ask an agent to run now"),
      "agents.undo": a(1, false, "Undo an agent's last reversible action"),
      // Not one of the five agent approvals: permissions are the owner's alone, so PILOT proposes and the owner types the name.
      "agents.permissions": a(3, true, "Change an agent's permissions (owner only)"),
      "broadcast.draft": a(1, true, "Draft a broadcast from a template (not sent)"),
      "release.approve": a(1, false, "Release a build to production now (FORGE also does this on its own when every test passes)"),
      "health.reveal": a(1, false, "Show a person's health data, with a typed reason"),
    },
    dataAllowed: ["metrics", "agents", "audit", "approvals", "flags", "alerts", "costs", "tickets", "releases", "payments", "rtdn"],
    monthlyBudgetUsd: 10,
    kpis: ["Answers with a source", "Confirmed changes without an undo", "Median answer time"],
  },
  CORE: {
    name: "CORE", role: "Manager", runsIn: "functions",
    job: "Watches every agent, gives the second check on level 2 actions, handles handoffs, pauses an agent that misbehaves and tells the owner through PILOT.",
    tools: { "second_check": a(1, true, "Agree or refuse a level 2 action"), "agents.pause": a(1, true, "Pause a misbehaving agent") },
    dataAllowed: ["agents", "audit"],
    monthlyBudgetUsd: 0,
    kpis: ["Second checks answered", "Agents paused for cause"],
  },
  SCOUT: {
    name: "SCOUT", role: "Alerts", runsIn: "functions",
    job: "NAFDAC (all product types) and WHO alerts: triage under the strict auto-approve rules, matching, retracts. Anything outside the rules goes to Approvals.",
    tools: {
      "alerts.poll": a(1, true, "Read new alerts"),
      "alerts.auto_approve": a(2, true, "Publish an alert that meets every auto-approve rule", { second: "CORE" }),
      "alerts.backlog_approve": a(2, true, "Publish an older alert from the backlog under the same rules", { second: "CORE" }),
      "alerts.auto_skip": a(1, true, "Skip an alert that is clearly not for Nigeria or not a product"),
      "alerts.retract": a(2, true, "Retract an alert", { second: "CORE" }),
      "alerts.to_approvals": a(1, true, "Hold an alert for a second read"),
      "alerts.decide": a(2, true, "Close a held alert after two independent reads (published if they agree, not published if they still differ)", { second: "CORE" }),
    },
    dataAllowed: ["alerts", "products"],
    monthlyBudgetUsd: 8,
    kpis: ["Hours from NAFDAC to phones", "Alerts auto-approved later retracted", "Backlog size"],
  },
  LEDGER: {
    name: "LEDGER", role: "Data", runsIn: "functions",
    job: "Greenbook sync, leaflets, the leaflet index and data quality. Freezes on the last good copy if a source breaks.",
    tools: {
      "greenbook.sync": a(1, true, "Sync the Greenbook"),
      "leaflets.index": a(1, true, "Index leaflets for Ask Kabinet"),
      "data.freeze": a(1, true, "Keep the last good copy"),
      "greenbook.unfreeze": a(2, true, "Resume the sync after two independent reads of the site look right", { second: "CORE" }),
      "explanations.decide": a(2, true, "Publish a regenerated explanation when every quote is in the leaflet word for word, or keep it hidden", { second: "CORE" }),
      "translations.review": a(2, true, "Approve a translation when a second, independent translation back to English matches", { second: "CORE" }),
    },
    dataAllowed: ["products", "leaflets"],
    monthlyBudgetUsd: 10,
    kpis: ["Products with a leaflet", "Days since last good sync"],
  },
  PROBE: {
    name: "PROBE", role: "Safety QA", runsIn: "functions",
    job: "Runs the safety suite nightly, flags odd verdict patterns, prepares rule changes for the owner. Never publishes a rule.",
    tools: {
      "safety.run": a(1, true, "Run the safety suite"),
      "verdicts.watch": a(1, true, "Compare verdict mix with the last 28 days"),
      "agents.pause": a(1, true, "Pause SCOUT when verdicts jump after auto-approvals"),
      "agents.undo": a(1, false, "Undo SCOUT's last batch of auto-approvals"),
      "rules.propose": a(3, false, "Propose a rule change", { ownerKind: "safety_rule_change" }),
    },
    dataAllowed: ["verdict counts", "safety fixtures"],
    monthlyBudgetUsd: 2,
    kpis: ["Suite pass rate", "Odd patterns found"],
  },
  ECHO: {
    name: "ECHO", role: "Support", runsIn: "functions",
    job: "Answers all support itself from the person's own data (checks, saves, errors, sign-in, reminders, Family Care, app version) and the whole chat, fixes what it safely can, hands privacy requests to VAULT and abuse to SHIELD, and logs what it cannot solve for the Monday report. Never medical advice.",
    tools: {
      "support.reply": a(1, true, "Reply from the person's own data and the help docs"),
      "support.handoff": a(1, true, "Hand a ticket to VAULT or SHIELD"),
      "support.fix": a(1, false, "Fix the asker's own problem: save a stuck check, resend a sign-in code, check a purchase with Google Play again"),
      "support.ticket": a(1, false, "Log a case it cannot solve for the Monday report"),
    },
    dataAllowed: ["tickets", "help docs", "the asker's own app state, checks, errors, account and Family Care"],
    monthlyBudgetUsd: 6,
    kpis: ["First reply time", "Tickets solved without the owner"],
  },
  SHIELD: {
    name: "SHIELD", role: "Trust and safety", runsIn: "functions",
    job: "Detects spam, scraping, fake accounts and harassment through Family invites. Temporary restrictions and permanent bans (CORE recounts first), always with the reason shown and an appeal, which SHIELD and CORE review. A ban never touches anyone's medicines, checks or recall alerts.",
    tools: {
      "restrict.temporary": a(2, true, "Restrict an account for up to 7 days, with the reason and an appeal", { second: "CORE" }),
      "appeal.decide": a(2, true, "Decide an appeal", { second: "CORE" }),
      "ban.permanent": a(2, true, "Ban an account from invites and support messages for good, after repeated restrictions", { second: "CORE" }),
    },
    dataAllowed: ["sign-in and invite counts", "events"],
    monthlyBudgetUsd: 1,
    kpis: ["Restrictions overturned on appeal", "Spam accounts stopped"],
  },
  PULSE: {
    name: "PULSE", role: "Care", runsIn: "functions",
    job: "Reminders, missed dose chains, check-ins, immunisation reminders, refills and the monthly sweep.",
    tools: { "care.remind": a(1, true, "Send a reminder"), "care.missed_chain": a(1, true, "Tell a caregiver about a missed dose (with consent)") },
    dataAllowed: ["schedules", "doses", "consented family links"],
    monthlyBudgetUsd: 2,
    kpis: ["Reminders delivered", "Doses taken after a reminder"],
  },
  PATCH: {
    name: "PATCH", role: "Ops", runsIn: "functions",
    job: "Uptime, self-healing, stuck jobs, scaling, cost against budget, the telemetry check. Warns 60 days before Azure credits run out.",
    tools: {
      "ops.restart": a(2, true, "Restart a stuck app", { second: "CORE" }),
      "ops.requeue": a(1, true, "Requeue a stuck job"),
      "ops.warn": a(1, true, "Note something for the owner's Monday report"),
      "cost.shrink": a(2, true, "Pause or shrink a non-essential cost to stay inside the budget (never recall alerts or verdicts)", { second: "CORE" }),
    },
    dataAllowed: ["metrics", "costs", "logs without personal data"],
    monthlyBudgetUsd: 1,
    kpis: ["Uptime", "Minutes to recover", "Spend against budget"],
  },
  VAULT: {
    name: "VAULT", role: "Privacy", runsIn: "functions",
    job: "Exports, deletions, retention purges, consent records and the NDPA request log.",
    tools: { "privacy.export": a(1, true, "Prepare an export the person asked for"), "privacy.delete": a(2, false, "Carry out a deletion the person confirmed", { second: "CORE" }), "privacy.purge": a(1, false, "Purge data past retention"), "privacy.legal": a(3, false, "Answer a legal or regulator request", { ownerKind: "legal_request" }) },
    dataAllowed: ["consents", "export and deletion requests"],
    monthlyBudgetUsd: 1,
    kpis: ["Days to finish a request", "Requests past 30 days"],
  },
  HERALD: {
    name: "HERALD", role: "Comms", runsIn: "functions",
    job: "The owner's only regular contact: the Monday 08:00 WAT report, for reading, not acting. Also user broadcasts from approved templates and release notes.",
    tools: { "report.weekly": a(1, true, "Send the Monday report"), "broadcast.send": a(1, false, "Send a broadcast from an approved template"), "broadcast.send_large": a(2, false, "Send a broadcast to more than 1,000 people", { second: "CORE" }) },
    dataAllowed: ["metrics", "templates"],
    monthlyBudgetUsd: 2,
    kpis: ["Report on time", "Broadcast opens"],
  },
  FORGE: {
    name: "FORGE", role: "Releases", runsIn: "github",
    job: "Weekly dependency updates, the yearly Play target SDK update and bug fixes as pull requests with tests. Releases to internal testing, then to production at 100% when every test passed (CORE re-checks the run), watches crashes for 48 hours and rolls back if crash-free users drop below 99.5%.",
    tools: {
      "pr.open": a(1, true, "Open a pull request"),
      "release.testing": a(1, true, "Release to the testing track"),
      "release.production": a(2, false, "Release to production at 100% when every test passed", { second: "CORE" }),
      "release.rollback": a(1, false, "Roll back: rebuild the last good release with a higher version code and release it"),
    },
    dataAllowed: ["the repository"],
    monthlyBudgetUsd: 0,
    kpis: ["Dependencies current", "Target SDK current"],
  },
  LENS: {
    name: "LENS", role: "Quality", runsIn: "github",
    job: "Crashes and errors from App Insights become GitHub issues with steps and logs, no personal data.",
    tools: { "issue.open": a(1, true, "Open or update an issue") },
    dataAllowed: ["error counts and stacks without personal data"],
    monthlyBudgetUsd: 0,
    kpis: ["Errors with an issue", "Days to fix"],
  },
  KEEPER: {
    name: "KEEPER", role: "Open source", runsIn: "github",
    job: "Triages issues and pull requests, labels, first replies, keeps good first issues stocked. Never merges without passing CI and a second check.",
    tools: { "issue.label": a(1, true, "Label and reply"), "pr.merge": a(2, false, "Merge a pull request with passing CI", { second: "CORE" }) },
    dataAllowed: ["public issues and pull requests"],
    monthlyBudgetUsd: 0,
    kpis: ["First reply time", "Good first issues open"],
  },
  COIN: {
    name: "COIN", role: "Money", runsIn: "functions",
    job: "Subscriptions, sponsor codes, refunds, matching Play payments and RTDN records to entitlements. Alerts the owner if RTDN deliveries stop.",
    tools: { "billing.reconcile": a(1, true, "Match Play records to entitlements"), "billing.refund": a(2, false, "Refund a duplicate charge", { second: "CORE" }), "billing.warn": a(1, true, "Warn the owner") },
    dataAllowed: ["subscriptions", "RTDN records", "entitlements"],
    monthlyBudgetUsd: 0,
    kpis: ["Payments matched", "Hours since last RTDN"],
  },
};

export const AGENT_NAMES = Object.keys(AGENTS) as AgentName[];
export const isAgentName = (s: string): s is AgentName => (AGENT_NAMES as string[]).includes(s);

/** The spec for an action, matching wildcards such as "read.*". */
export function specFor(card: AgentCard, action: string): ActionSpec | undefined {
  if (card.tools[action]) return card.tools[action];
  const wild = Object.keys(card.tools).find((k) => k.endsWith(".*") && action.startsWith(k.slice(0, -1)));
  return wild ? card.tools[wild] : undefined;
}
