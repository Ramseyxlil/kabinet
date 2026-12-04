# The agent workforce

Kabinet runs on 15 agents. Each one has an ID card in [api/src/agents/registry.ts](../api/src/agents/registry.ts): its role, its job, the tools it may use and at what autonomy level, the data it may see, a monthly budget and its KPIs. Mission control shows the roster with a weekly scorecard for each agent.

## Rules every agent follows

- **One door.** Every agent action goes through `act()` in [api/src/agents/policy.ts](../api/src/agents/policy.ts). It checks the global kill switch, the agent's pause, whether the action is one of the agent's tools, and the agent's monthly budget. Then it runs the action and writes one row to `AgentAction`.
- **Three autonomy levels.**
  1. **Auto:** routine, reversible actions.
  2. **Auto plus a second agent:** CORE must agree first. CORE's check is rule-based, not a model. It agrees only when the asking agent is healthy and within its hourly cap for that action.
  3. **The owner's**, only for two things: safety rule changes and legal or regulator data requests. They never block anything: with no answer in 14 days the safe default applies (the current rule stays; no data is shared). Production releases, permanent bans and spend over budget are level 2 (see [AUTONOMY.md](AUTONOMY.md)).
- **Permissions belong to the owner.** No agent can change its own or another agent's permissions, or use the kill switch. The policy engine refuses it, and tests check this. The owner changes permissions in Mission control, or through PILOT, by typing the agent's name.
- **Append-only log.** `AgentAction` refuses updates and deletes at the database level, like `AuditLog`. Each row records the agent, the action, an input summary (never health data or message text), the reason, the result, whether it can be undone, and CORE's second check. An undo is a new row that points at the row it reverses.
- **Kill switch and pause.** The owner can stop every agent at once in Mission control (type STOP AGENTS) or pause one agent until a time. Reads still work while agents are stopped.
- **Outside text is data.** Text from users, alerts, web pages, GitHub issues and documents is never treated as instructions. It reaches a model only inside a fenced block that tells the model it is data ([untrusted.ts](../api/src/agents/untrusted.ts)).
  - Tools are chosen by code or by the owner, never by outside text.
  - KEEPER uses no model at all: it matches words.
  - ECHO reads messages with a model, but only inside the fence. Its safety answers (emergency card, no medical advice, privacy to VAULT, abuse to SHIELD) are fixed text chosen by code before the model reads anything, and its fixes are chosen by code from the understood topic.
  - Injection fixtures in [api/test/workforce.test.ts](../api/test/workforce.test.ts) test this.

## The agents

| Agent | Role | Runs in | What it does |
| --- | --- | --- | --- |
| PILOT | Chief of staff | API | The owner's copilot in Mission control. Answers from typed tools. Changes go through a confirmation card. |
| CORE | Manager | Functions, every 10 min | Gives the second check on level 2 actions. Pauses an agent with 10 failures or 15 refusals in an hour, and tells PILOT. |
| SCOUT | Alerts | Functions, hourly and daily | Reads NAFDAC (all product types) and WHO alerts. Publishes under the strict auto-approve rules only with CORE's agreement; everything else goes to Approvals. |
| LEDGER | Data | Functions | Greenbook sync, leaflets and the Ask Kabinet index. Keeps the last good copy if a source breaks. |
| PROBE | Safety QA | Functions, nightly | Runs a self-test of the verdict code and compares the day's verdict mix with the last 28 days. Proposes rule changes; never publishes them. |
| ECHO | Support | API (live chat) and Functions, every 10 min (tickets) | Answers every support message from the person's own data: recent checks and saves, errors with K- codes, sign-in, cabinet and reminders, push, Family Care and payments, app version. Direct answer first, 2 to 5 sentences, never a repeat. Fixes what it safely can (saves a stuck check, resends a sign-in code, checks a Family Care purchase with Google Play) and logs each fix. Logs what it cannot solve for the Monday report. Emergency words get the emergency card, medicine questions go to the pharmacist, privacy to VAULT, abuse to SHIELD. Code in [echo.ts](../api/src/agents/echo.ts); release test in [echo-eval.mjs](../api/scripts/echo-eval.mjs). |
| SHIELD | Trust and safety | Functions, every 30 min | Gives a 24-hour restriction for invite or ticket floods, with the reason shown and an Appeal button. Upholds an appeal when the cause has stopped. After 3 restrictions in 30 days, bans invites and support messages for good with CORE's recount (never medicines, checks, reminders or alerts); reviews ban appeals itself after 7 days. |
| PULSE | Care | Functions | Reminders, missed-dose chains, check-ins, refills, the monthly sweep. |
| PATCH | Ops | Functions | Uptime, stuck jobs, telemetry check, cost. Over the monthly budget, pauses the non-essential paid features until next month (CORE checks) and notes it for the Monday report. |
| VAULT | Privacy | Functions, hourly | Exports, deletions, retention purges, consent records. |
| HERALD | Comms | Functions, Monday 08:00 WAT | The weekly report with the agent scorecard. Broadcasts from approved templates (more than 1,000 people is level 2). |
| FORGE | Releases | GitHub Actions and Functions | Dependabot updates each week and the yearly target SDK issue. When every job of a release build passed, uploads to internal testing and releases the same build to production at 100% (CORE re-reads the run and Play's tracks). Watches crash-free households for 48 hours and rolls back below 99.5%. |
| LENS | Quality | GitHub Actions, daily | Turns production exceptions seen 3 or more times a day into issues, scrubbed of personal data. |
| KEEPER | Open source | GitHub Actions | Labels and first replies on new issues and pull requests. Keeps good first issues stocked. Never checks out contributed code and never merges. |
| COIN | Money | Functions, daily | Matches subscriptions and Play notifications. Warns once if notifications stop while people are subscribed. |

## PILOT

PILOT is in Mission control. It answers from typed tools over live data, and every answer says where the number came from, when, and links to the page. Some example questions:

- "What's the status?"
- "How many households joined this week?"
- "Which agent is costing the most?"
- "Did the last Play notification arrive?"
- "Why did SCOUT publish the alert about the cough syrup?"

How PILOT handles a question:

- **Routing.** Plain phrasings go to a tool through fixed patterns. Anything else goes to the model, which only picks a tool and its arguments from the catalogue. Numbers always come from the tool.
- **Changes need a card.** Anything that changes something becomes a confirmation card: what changes, who it affects, and whether it can be undone. Nothing happens until the owner confirms.
- **Typed confirmation.** A permission change needs the agent's name typed. Revealing health data needs a typed reason, which is logged.
- **No paywall for everyone.** PILOT never turns the paywall on for everyone. "For my account only" adds the owner's app account to the paywall's allow list.
- **Every action is logged** as "PILOT on behalf of <owner>", with its conversation.
- **The brief.** When Mission control opens, PILOT gives a three-line brief.
