# Kabinet build report

Public build status of Kabinet. Setup-specific details (resource names, links, running costs, DNS records and the owner's manual steps) are kept in the private operations repo.

## v2.0 status

| Phase | What | Status |
| --- | --- | --- |
| 0 | Open source prep | Done (29 Nov 2026), see below |
| 1 | Glitch audit, stability and observability | Done (2 Dec 2026), see below |
| 2 | Information architecture and app rebuild | Done (2 Dec 2026), see below |
| 3 | New features | Done (2 Dec 2026), see below |
| 4 | Agent workforce | Done (2 Dec 2026), see below |
| 5 | Mission control rebuild | Done (2 Dec 2026), see below |
| 6 | Safety suite, tests, hardening and release | In release (2 Dec 2026), see below |

### Phase 6 and the hardening pass (2 Dec 2026)

- **Safety suite:** 410 fixture packs covering every verdict path, plus emergency routing in five languages. It found five gaps, all closed by making verdicts stricter; see DECISIONS.
- **Agents approve what they can verify (maker-checker).** SCOUT publishes a NAFDAC alert only when every name, number and batch is on NAFDAC's own page and CORE's live re-read agrees. Only five kinds of decision still need the owner, batched weekly unless urgent. See `docs/AUTONOMY.md`.
- **PILOT:** bulk approval with one card and typed "APPROVE <count>", each item logged with Undo; one-sentence "I can't" replies with an alternative; no repeated replies; a brief whose first line is what needs the owner. 100 of 100 owner questions pass.
- **Ingredient alerts:** a NAFDAC alert about every medicine with an ingredient (Levamisole, Public Alert 030/2026) matches packs by ingredient. Amber, NAFDAC's own advice sentence, "Talk to your pharmacist", never "fake".
- **Test traffic is never real use.** The first PROBE rollback came from tests: green "rose from 40% to 73%" because the load test, the review account and emulator runs checked registered test packs while the day had no real checks. PROBE, analytics and the investor metrics now leave out the review account, its phones, and test devices (the app marks itself on our emulators and on Play's pre-launch devices). The 71 undone alerts were re-published through the maker-checker: 67 published, 4 general notices held, 0 households matched.
- **Found by the emulator matrix and fixed:**
  - Sign-in could wait forever for push registration on a phone without Play services.
  - At the largest font the Snap buttons could be pushed off the screen, and a camera error from the gallery round trip could hide "Use this photo".
  - Android 9 and older: a notification tap while the photo picker was open could start a second copy of the app.
  - Test pushes used up the review household's daily room for real alerts.
- **Clean-up:** load-test, e2e and live-ask data deleted from production; the review account's leftover test packs removed.

### Phase 5: Mission control rebuild (2 Dec 2026)

- **Six menu items and PILOT everywhere:** Home, Approvals, Agents, People, Data and Settings, with a bottom bar on a phone and a side bar on a wide screen.
  - "Ask PILOT" on every page opens a side panel (full screen on a phone) with the conversation, voice input, suggested questions for that page and inline confirmation cards.
  - PILOT knows the page: "pause this agent" on SHIELD's page pauses SHIELD.
- **Home:** PILOT's brief and chat box, a status banner ("is everything OK and does anything need me"), and KPI cards that open their pages: households, checks, verdict split, spend against budget, crash-free rate, support, paying families, recalls delivered and Family Care families. Also retention by signup week and a plain-sentence agent activity feed.
- **Approvals:** one card per item with what happened, why, the evidence and Approve or Reject.
- **Agents:**
  - The roster of all 15 agents, each with its ID card (job, autonomy table, data, budget and KPIs).
  - Its action log with Undo, and its scorecard.
  - Pause and resume each agent, Pause all, and the kill switch (type STOP AGENTS).
- **People:** users and families, restrictions and appeals (uphold, reject or lift), and support. Health data stays behind a typed reason.
- **Data:**
  - The alerts queue, the Greenbook and leaflets.
  - Rules with versions, the difference against the last approved version, approval (type APPROVE RULES) and rollback.
  - The translation review queue and recent Play notifications.
- **Settings:** feature flags and the kill switch, the paywall, prices in Google Play (type the new price), sponsor codes, budget and limits, broadcasts, app quality, roles, and audit log export as CSV.
- **Live:** Azure Web PubSub pushes agent actions, approvals and notes, so pages update without a refresh.
- **No raw ids or JSON on any screen** unless "Details" is opened.
- **Investor metrics** (weekly active households, week 1 to 4 retention by signup week, packs checked, amber and red, recalls delivered to a matching household, Family Care families, paid conversion, week-on-week growth) are on Home, in PILOT's answers and in the Monday email, from one definition. No personal data.
- **Phase 4 deploy:** the API's tests failed in CI on a timing bug, so the Web App was not deployed but the Function App was. The Function App was rolled back to Phase 3 (down for about 10 minutes during the rollback) and the Functions deploy now waits for the API's database migration. Details are in DECISIONS.

| Check | Result |
| --- | --- |
| API tests | 335 passed (10 new: Home, metrics, live events, restrictions, rule versions, audit export, page context) |
| Functions tests | 49 passed |
| Mission control in Playwright with axe (WCAG 2.2 AA), every page and the PILOT panel at 360, 768 and 1280 pixels | 50 passed: no violations, no horizontal scroll |
| Site and admin browser tests, phone and desktop | 114 passed |
| Flutter tests | 248 passed, crawler 65 passed |

### Phase 4: agent workforce (2 Dec 2026)

- **15 agents with ID cards** (role, job, tools with an autonomy level each, data allowed, monthly budget, KPIs), listed in `docs/AGENTS.md`, with a weekly scorecard in the roster API and in HERALD's Monday report.
- **One policy engine on every action:**
  - It checks the kill switch, the agent's pause, its tools and its budget.
  - Level 2 needs CORE's rule-based agreement (hourly caps, health). Level 3 waits for the owner (the five owner approvals only).
  - Every action goes into an append-only log that the database will not let anyone edit, with Undo where possible.
  - No agent can change permissions or use the kill switch.
- **PILOT** in Mission control's API:
  - It handles the owner's example questions from typed tools, each answer with its source, time and link, plus a three-line brief.
  - Changes show a confirmation card first; release approvals and permission changes need typed confirmation.
  - It never turns the paywall on for everyone, and every action is logged as "PILOT on behalf of" the owner, with the conversation.
- **The agents' work:**
  - SCOUT publishes NAFDAC alerts only with CORE's agreement.
  - SHIELD gives 24-hour restrictions, with the reason and an Appeal button in the app.
  - ECHO gives first replies from help pages, with privacy and abuse handoffs, never medical advice.
  - PROBE runs a nightly self-test and verdict-mix watch.
  - COIN warns if Play notifications stop.
  - PATCH warns 60 days before the Azure credits end.
  - CORE pauses a misbehaving agent and tells PILOT.
  - LENS, KEEPER and FORGE run in GitHub Actions; Dependabot sends weekly updates.
- **Outside text is data:** injection fixtures for alerts, tickets and issues. ECHO and KEEPER use no model.
- **Safety:** PROBE's first run found that the verdict function alone would call an expired pack green when the expiry rule had not reported it. In the app the rule always runs first, so no person saw it; the verdict function now guards it too. A support message with emergency words now shows the emergency card.
- **Also:** the Ask Kabinet index query was made cheaper after some runs timed out in production. Drafts of the new strings are in the review queue (579 strings).

| Check | Result |
| --- | --- |
| API tests | 325 passed (58 new: policy engine, CORE, injection fixtures, PILOT's 15 example questions and cards, SHIELD, ECHO, PROBE, COIN, credits) |
| Functions tests | 49 passed; bundle builds with the agents |
| GitHub agent scripts (LENS, KEEPER, FORGE) | 4 passed |
| Flutter tests | 248 passed, crawler 65 passed (restriction notice and appeal) |

### Phase 3: new features (2 Dec 2026)

- **Ask Kabinet:** questions about a person's medicines are answered only from leaflet text and Kabinet's help pages, found by vector search inside Azure SQL (`VECTOR(512)`, `text-embedding-3-small`). Every answer quotes its source; a quote that is not word for word in the leaflet is dropped, doses appear only as exact quotes, and anything not found says "I could not find this in the leaflet. Ask your pharmacist." Azure AI Content Safety checks every question (and prompt shields catch attempts to override the instructions) and every answer. No question text is stored or logged.
- **Emergency card:** emergency words in English, Pidgin, Yoruba, Hausa or Igbo, anywhere a person types (Ask Kabinet, the diary, support), show the fixed "Go to a clinic or pharmacist now" card with a call button, before any model runs.
- **Health profile:** a timeline per person (medicines, readings, lab results, vaccines, documents), lab reports read with Azure AI Document Intelligence and confirmed value by value (unclear values must be corrected or ticked), export as PDF and as FHIR R4 (Patient, AllergyIntolerance, Condition, MedicationStatement, Immunization, Observation). Kabinet never interprets a result.
- **Per-item sharing:** each lab result is private until the person shares it with their family carers, one by one; carers see the timeline only when the person shares health, never documents or where a vaccine was given.
- **Immunisation tracker:** the NPHCDA schedule (23 doses) with due, overdue and given, behind the `immunisation` flag until the owner approves the schedule file.
- **Leaflet-stated interactions:** amber, with the exact leaflet sentence and "Ask your pharmacist before taking both", behind the `leaflet_interactions` flag.
- **WHO alerts:** the WHO medical product alerts are read daily and can only ever give amber ("WHO has warned about a product like this"); red for authenticity still comes only from an approved NAFDAC alert. Alerts has For you, All NAFDAC and WHO tabs with category filters.
- **Home products:** cosmetics, food, herbal, household and device alerts matched to products a person adds by name; new alerts in these categories wait for approval.
- **Pharmacy finder:** nearest pharmacies by distance only (Azure Maps), from a red or amber verdict and from Me, with call and directions. Only an approximate location is sent.
- **Prices:** the owner can read and change each base plan's price per region through the Play Developer API, with a typed confirmation and an audit entry (the Mission control screen comes in Phase 5). Existing subscribers keep their price. The paywall stays off.
- **Payments:** restore purchases, Manage in Play and "any member can pay" were checked in code and tests. The license-tester purchase on a device is still to be done by the owner.
- **Languages:** drafts of the 62 new strings in Yoruba, Hausa and Igbo (572 strings in all), in the review queue.

| Check | Result |
| --- | --- |
| API tests | 267 passed (31 new: Ask Kabinet, emergency words, interactions, WHO, pharmacies, health profile, per-item sharing, prices) |
| Functions tests | 49 passed (3 new: knowledge index, WHO list) |
| Flutter tests | 246 passed, crawler 65 passed (Ask, emergency card, home products, pharmacies, alerts tabs, health profile) |
| Accessibility checks on every screen (labels, 48 dp targets, contrast) | Passed, including the new screens |

### Phase 2: information architecture and app rebuild (2 Dec 2026)

- **`docs/IA.md`** maps every tab, flow and screen, what each needs (nothing, the phone, or an account), and where each v1.1 screen went.
- **Tabs:** Today, Cabinet, Snap (centre, the only door to the camera), Family, Me. Alerts open from the bell on Today; the Cabinet tab carries the recall count.
- **Welcome:** language first (English, Pidgin, Yoruba, Hausa, Igbo, all selectable), then what Kabinet does, then privacy, then Today. Three screens, no permission prompts, no sign-up.
- **No sign-up wall.** Without an account, people, packs, reminders, doses and consent stay on the phone. Every check still runs against the person: the app sends their health details and active packs with the check, the server uses them for that check only and never stores them (a duplicate-ingredient bug in this path was caught by the new tests and fixed). An account is asked for only for sync, backup, Family Care, the health profile, payment and support history, on one sheet with one sentence saying why.
- **Sign-in:** "Continue with Google" (Android Credential Manager, ID token verified on the API against Google's keys, the app's OAuth client ids and a verified email) and email code. Both reach the same account for the same email. The Google button appears once `GOOGLE_OAUTH_CLIENT_IDS` is set.
- **Guest to account:** one repeatable request moves people, packs and recent doses; the phone deletes nothing until the server answers; a failed import is retried at the next sign-in. A phone whose session ended is never treated as a guest.
- **Snap:** mode chips (Medicine, Prescription, Lab result, Discharge sheet). "Check what we read" shows the part of the photo each value came from; the NAFDAC number, batch or expiry read below 85% confidence must be corrected or ticked as checked before any verdict.
- **Verdicts:** green lists every check that passed, now including "checked for this person, nothing flagged" (or "checked the medicine only"); amber leads with what could not be confirmed and what to do; red leads with the warning, then what to do now, then why, and "Draft a report to NAFDAC".
- **Cabinet:** filters Active, Finished, Expired and Recalled, search by name, ingredient or NAFDAC number, lazy list.
- **Me:** account card, five languages, voice, appearance (Light by default), notifications with quiet hours and lock screen names, privacy with export and delete, about with BRAND_CREDIT, the source link and the contact address.
- **Languages:** Azure Translator drafts of all 510 app strings in Yoruba, Hausa and Igbo ship with the app and are seeded into a review queue (owner or pharmacist approves or corrects; every review is in the audit log). Approved text reaches phones without a release. Safety text (red and emergency cards, recall steps, "talk to a pharmacist") shows in English until a reviewer approves it.

| Check | Result |
| --- | --- |
| API tests | 236 passed (10 new: guest checks, guest import, Google sign-in, translations) |
| Functions tests | 46 passed |
| Flutter tests | 231 passed, crawler 62 passed (guest mode, new welcome, tabs, confirm checks, verdict layout) |
| Accessibility checks on every screen (labels, 48 dp targets, contrast) | Passed, including the new screens |

### Phase 1: glitch audit, stability and observability (2 Dec 2026)

- **Glitch audit on Android 13 (API 33).** Every launch path, tab and notification type was recorded on v1.1.0 and on the fixed build. Eleven glitches with causes and fixes are in `docs/GLITCH_AUDIT.md`. The main ones: a widget tap or link opened a second (then third) copy of the app; the camera could open by itself on launch; a notification permission prompt appeared on every launch; the camera permission prompt came back after the user said no; pushes showed a grey square in a "Miscellaneous" channel; one recall could show twice; Taken and Snooze opened the app.
- **On the fixed build** every path lands on the right screen with one activity and one task: icon (fresh, warm, after force stop, update and reboot), widget, invite link, dose notification (warm and cold, Back goes to Today). The camera never opens at launch. Notifications are asked for once, after a screen that says why. A real push shows the Kabinet glyph on the NAFDAC alerts channel, private on the lock screen.
- **Known issues 1 to 3 from v1.1.0:** 1 (second copy of the app) fixed and confirmed on API 33; 2 (camera jobs failing with snapshots) fixed by booting camera and launch jobs cold; 3 (full matrix) runs once in Phase 6, as agreed.
- **Notifications:** six channels shared by app and server, white glyph, grouping, quiet hours (default 22:00 to 07:00; NAFDAC alerts always sound), stable tags so nothing shows twice, Taken and Snooze without opening the app, and the lock screen says "Kabinet reminder" unless names are turned on.
- **Performance (API 33 emulator, profile mode):** cold start median 2.20 s (worst 2.41 s) with a signed-in cabinet, under the 2.5 s target. Tab switching averages 4.0 ms build time, p90 10.1 ms. Tabs are now built during idle time after start, and the cabinet list is lazy (only rows on screen are built and described to TalkBack). Some frames (3 to 8%) still go over 16 ms, with large variation between identical runs because the emulator renders in software on four shared virtual cores. A real-device measurement is still needed before "no frame over 16 ms" is called met.
- **Observability.** Successful Function invocations, including Play pushes answered 204, were never recorded because `Host.Results` was at Error; now every request is recorded. The Web App sent no telemetry at all; it now sends request and exception records by route pattern (no ids, tokens or query strings), flushed on shutdown. Ingestion sampling went from 25% to 100%. Instance churn (about 1,600 a day) came from seven frequent timers each scaling from zero; they now run from one 2-minute scheduler. Always-ready stays at 0 (about $21 a month for no user benefit). A telemetry check every 15 minutes emails the owner if request records stop while traffic flows.
- **Payments check:** a Play Console test notification sent on 2 Dec 2026 at 07:54 UTC is in recentRtdn with handled "test" and kind "test".
- **Cost:** the Notification Hubs namespace had availability zones on (Azure's default, about $11.29 a day). It was replaced with a Free namespace without zones; all 78 installations and the FCM credential were copied and a test push was accepted. The temporary emulator VM was deleted at the end of the phase.
- **Repository:** the old repo kept Action logs naming Azure resources and still served pre-rewrite commits, so a fresh public repo was created from the clean history; the old one stays private.

| Check | Result |
| --- | --- |
| API tests | 226 passed (11 new: telemetry, push payload) |
| Functions tests | 46 passed (9 new: scheduler, telemetry check) |
| Flutter tests | 225 passed |
| Glitch audit, fixed build, API 33 | Every launch path: one activity, right screen, no crashes |

### Phase 0: open source prep (29 Nov 2026)

- **Secret scan** of the full history (106 commits) with gitleaks 8.21 and TruffleHog 3.88: no real secrets. Three gitleaks findings are false positives (two built-in Azure role ids, one fake test token) and are allowlisted in `.gitleaks.toml`.
- **Setup-specific values moved out:** the deploy parameters, subscription, tenant and object ids, resource and Key Vault names, the reviewer login, the Google project, workload identity and Pub/Sub names, the live site address, internal and cost reports. Code reads them from environment variables (`docs/CONFIGURATION.md`); placeholders are in `infra/main.parameters.example.json` and `.env.example`. A history rewrite removes them from old commits too.
- **Health data removed:** a real incident had named a person's medicine; the report and two tests now use a neutral medicine.
- **Open source files:** AGPL-3.0 licence, README, contributing guide, code of conduct, security policy, roadmap, issue, pull request and discussion templates, labels, funding, devcontainer.
- **`BRAND_CREDIT`** (default "Built by Stonfa Labs") drives the credit on the site, in `/api/config` and in the app's About screen; `SOURCE_URL` adds the source link.
- **Local dev stack:** `docker compose up --build` runs the API, the Functions, the website and Mission control with SQL Server in a container, Azurite, a fake Greenbook and NAFDAC site, and fake model, speech, email, push and Play clients. Mission control signs in as a local owner. The fakes load only with `KABINET_LOCAL=1` and refuse `NODE_ENV=production`. `node dev/smoke.mjs` checks it end to end.
- **CI for a public repo:** pull requests run the fast tests only; the crawler runs on main; the safety suite, the signed build and the emulator matrix run only on `v*` tags whose commit is on `main`; superseded pull request runs are cancelled; signing keys and deploy credentials live in the `production` environment only.

| Check | Result |
| --- | --- |
| API tests (vitest) | 215 passed (209 existing + 6 new local-mode guard tests) |
| Functions tests | 37 passed |
| Flutter tests (unit, widget, round trip, navigation, sturdiness) | 225 passed |
| Admin typecheck, site build | Passed |
| Local stack smoke test (`dev/smoke.mjs`): health, BRAND_CREDIT, site, sign-in, green, amber, unreadable photo never green, Mission control local owner, foreign admin token refused, Play check, Greenbook sync, alerts poll and the test recall | 14 of 14 passed |
| gitleaks and TruffleHog on the full history and on the rewritten history | No secrets |

Tested on Windows on ARM. There, SQL Server 2022 and the real Azure Functions host crash under amd64 emulation, so the stack ran with the arm64 SQL image and the local Functions runner (both supported by `.env` switches). The real Functions host target was not run on this machine.

## 1. Site scores

Measured in CI on the built site with Lighthouse (mobile, simulated throttling, three runs per page, median shown and asserted) and with axe-core through Playwright on mobile (Pixel 7) and desktop. Both run in the `site quality` job of `api.yml`, and the deploy job needs it, so a regression blocks the deploy. The Lighthouse reports are kept as the `lighthouse-reports` artifact of each run.

| Page | Performance | Accessibility | Best practices | SEO | Page weight | LCP | axe violations |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Landing | 100 | 100 | 100 | 100 | 70 KB | 0.6 s | 0 |
| Privacy | 100 | 100 | 100 | 100 | 71 KB | 0.6 s | 0 |
| Terms | 100 | 100 | 100 | 100 | 70 KB | 0.6 s | 0 |
| Delete account | 100 | 100 | 100 | 100 | 71 KB | 0.6 s | 0 |

What keeps the landing page fast on slow machines: the stylesheet and the small preference script are inlined, so first paint waits on no extra request; the looping animations start only after the page has loaded and the browser is idle; sections below the fold are not laid out until they come near the screen; and fallback fonts are sized to match Plus Jakarta Sans, so text does not move when the web font arrives.

The same 32 Playwright checks (axe on WCAG 2.0, 2.1 and 2.2 A and AA rules, keyboard order, 200% text at 320 px without sideways scrolling, reduced motion, the accessibility dialog, no dead links) pass against the live site. The landing page is about 84 KB on disk against a 250 KB budget that the build enforces.

What the landing page has: original doodle characters (a medicine pack, a bottle, a phone with a check, a heart) animated with opacity and transform only; a "Pause animations" toggle; animations off when the system asks for reduced motion; a floating accessibility button whose dialog sets text size, high contrast, stop animations, dyslexia-friendly spacing, underlined links, a bigger focus ring and read aloud, with a reset. Settings are remembered on the device. Open Graph and Twitter cards, favicons and an apple touch icon are in place. The call to action is "Join early testing", an email link with the subject "Kabinet early tester", until `PLAY_URL` in `site/src/content.mjs` is set.

## 2. What runs itself

Every agent writes each decision to the `AgentRun` table, visible read-only on the admin **Agents** page. When an agent needs a person, it sends one approval email (never a duplicate) and waits up to 72 hours. A reminder goes at 36 hours. If nobody answers, the safe default applies. Approval links open `/approve/{token}`: Microsoft sign-in, then the decision is posted. Opening the link alone changes nothing. Tokens are signed with a Key Vault key, single use and expire after 72 hours. The emails need no typing: each field is shown next to the exact sentence it came from, uncertain fields are highlighted with the reason, and the buttons are Approve, Reject and (optional) Edit.

| Agent | Runs | Does by itself | Asks you when | Safe default if no answer |
| --- | --- | --- | --- | --- |
| Alert triage | Hourly, straight after the alerts poll | Auto-approves alerts from nafdac.gov.ng of a qualifying type (counterfeit, recall, unregistered, or substandard named as falsified) whose NAFDAC numbers appear exactly in the notice and are in the Greenbook (or named as falsified), with extraction confidence 0.85 or more. Auto-skips non-medicines and foreign-only notices. | Anything else | Not published |
| Alert retract | On request from admin or an email | Restores every affected pack to its exact earlier verdict (green goes back to green, even with stacked alerts) and tells the household | Never | Not applicable |
| Greenbook health | Nightly 02:00 WAT sync | Checks each page for a sudden drop or strange data, falls back to the last good copy, freezes updates when the source looks broken | The source looks broken | Stay frozen on the last good data |
| Amber resolver | Daily 06:00 WAT | Re-checks amber results against new Greenbook data and upgrades them when the product is now found | Never | Not applicable |
| Leaflet agent | Hourly backfill | Downloads SmPC PDFs, scores text quality, retries scanned or poor ones with the vision model, clears cached explanations when a leaflet changes | Never | Not applicable |
| Output reports | Every 5 minutes | Hides a reported explanation at once, sorts the report, and keeps safety reports hidden | A report says the text is unsafe | Stay hidden |
| Ops and cost | Every 15 minutes (uptime probe every 5) | Re-runs stuck jobs, tightens the daily snap cap when model spend is heading over its ceiling, projects Azure spend against the $70 budget, and sends deferred pushes that are due | The site is down for more than 10 minutes, spend is heading over budget, or a data job is frozen | Keep running and keep alerting |
| Privacy | Hourly at :10 | Runs deletion requests, purges photos past 90 days, builds data exports (zip, 7-day link) | Never | Not applicable |
| Weekly digest | Monday 08:00 WAT | Emails one summary: users, snaps, verdict mix, alerts handled, approvals waiting, health reveals with their reasons, cost | Not applicable | Not applicable |
| Broadcast sender | Every 2 minutes | Sends approved broadcasts in batches | A broadcast goes to more than 1,000 users | Not sent |

Live state today: 99 alerts. 26 were auto-skipped, 1 is approved (Public Alert 042/2026), and 72 wait for you. The 72 came from the 24-month backlog, so triage handled them silently and sent one summary email instead of 72. Each has its own approval waiting in admin and by link. 9,048 Greenbook products, 3,371 leaflets with text.

## 3. How real-time Kabinet is

Measured on the live system on 21 November 2026. A short-lived timing alert was raised on a pack held by the Play reviewer account; the deployed function triaged it, auto-approved it, matched it and pushed to the phone. The alert was then retracted (the pack went back to exactly its earlier verdict) and deleted. Script: `api/scripts/measure-realtime.ts`.

**From a NAFDAC notice to the phone:**

| Hop | Time |
| --- | --- |
| NAFDAC publishes, until the poll picks it up | Up to 60 minutes (hourly at 5 past, asking only for posts changed since the last run) |
| Poll run (read, extract fields) | p50 3.9 s, p95 3 min over the last 6 runs (the slow ones extract new notices with the model) |
| Stored, triaged and auto-approved | 0.98 s |
| Approved, matched to packs | 0.08 s |
| Matched, notification created | 1.3 s |
| Notification, push accepted by Notification Hubs | 0.24 s |
| Push accepted, shown on the phone | about 10 s (test push: 12.5 s from request to the notification shade) |
| Whole server path in one call (triage to push accepted, including waking the function) | 9.6 s |
| SMS | Off |
| Email | Sent in the same step when push is not available; delivery time not measured |

So a qualifying alert reaches the phone **within about 60 minutes of NAFDAC publishing it, and about 10 seconds after the poll sees it**. An alert that needs you is emailed as soon as the poll sees it. Once you approve, matching and the push run in the same request, well within the 1-minute target.

**Snap to verdict** (20 live checks of the fixture packs, alternating green and amber, all verdicts correct):

| Step | p50 | p95 |
| --- | ---: | ---: |
| Photo read | 3.3 s | 4.8 s |
| Confirm to verdict | 0.3 s | 1.0 s |
| **Total** | **3.5 s** | **7.3 s** |

A first-time explanation of a product adds about 7 seconds once; after that it is cached.

The app also checks for alerts when it opens, when it comes back to the front, and every 3 hours in the background (WorkManager), so a missed push is caught within 3 hours at most.

## 4. Operator controls

All are in the admin dashboard. Every action needs an allowed admin email, Microsoft sign-in, and a sign-in from the last 30 minutes (the page asks you to sign in again if not). Every action is written to the audit log.

| Control | What it does |
| --- | --- |
| Maintenance mode | Message in English and Pidgin and an optional end time. The API answers 503 for everything except `/api/config` and `/api/health`. The app shows a calm full-screen page with the message and a retry button. |
| Feature switches | Snaps, explanations, documents, sharing, sign-ups, push, SMS and email, each with its own message to users. |
| Minimum and latest version | Below the minimum, the app shows a full-screen "Please update". Below the latest, it shows a small update note that can be dismissed. |
| Banner | Info, warning or critical, in English and Pidgin, with an optional link and an end time. |
| Users | Search by masked email or phone. A user page shows the household, devices, packs and recent activity. Health details stay hidden until you type a reason. The reveal is logged and listed in the weekly digest. Actions: suspend (with reason), sign out everywhere, reset today's snap limit, resend the last notification, export data, delete. |
| Broadcasts | Pick a segment and channels, write in both languages, preview who receives it, then send. Sends to more than 1,000 users go through the email approval. |
| Audit log | Append-only. A database trigger blocks every update and delete, so not even the API can change it. |

Destructive actions need you to type a confirmation word: SUSPEND, SIGN OUT (everywhere) or DELETE. A suspended user sees: "Your account is paused. Contact abdulrafiu@izusoft.tech." The app reads `/api/config` when it opens, when it comes back to the front, and every 30 minutes while open.

Tests: 104 API tests (including every control: maintenance 503 and its exceptions, each feature switch, version gates, banner expiry, suspend and session revocation, reveal logging, typed confirmations, the 30-minute sign-in rule, broadcast preview and the 1,000-user approval, the append-only audit log), 31 Functions tests and 69 Flutter tests (including the maintenance, update, paused, banner, feature switch, inbox and channel toggle screens), plus 41 golden screens.

## 5. Safety notes

- Verdicts come only from code: the Greenbook lookup, alerts a person (or the strict triage rules above) approved, and the rules engine in `api/src/rules/rules.v1.json`. The model never decides safety and never writes a dose. Any sentence it writes with a number is removed; doses appear only as exact quotes from the stored leaflet.
- All 8 rules are marked pending pharmacist review. The plain-language list is `docs/RULES_FOR_PHARMACIST_REVIEW.md`.
- Amber never says "fake". Every red tells the user to talk to a pharmacist or doctor today.
- Known gaps: age and pregnancy rules fire only on clear leaflet sentences; about 3,400 of 6,174 linked SmPCs have text so far; no drug-drug interaction rules beyond duplicate ingredients; the privacy policy and terms have not been reviewed by a lawyer; Family Care is hidden behind a flag.

## 6. Test results

| Suite | Result |
| --- | --- |
| API (rules, NRN and dates, snap pipeline, agents and approvals, notifications, operator controls) | 104 passed |
| Functions (scrapers on saved responses, agents, deferred pushes, retract unwinding) | 31 passed |
| Flutter widget, flow and control tests | 69 passed |
| Golden screens at 1080 x 1920 | 41 rendered |
| Site: axe and Playwright, live and in CI | 32 passed |
| Site: Lighthouse, 4 pages | 100 / 100 / 100 / 100 |
| Release APK v1.0.2 on an emulator against the live system (v1.0.3 changes only the tablet layout) | Passed: green, amber, reviewer sign-in, red, real push in 12.5 s |

## 7. Quality pass (shipped in v1.1.0)

At your request there is no separate v1.0.4: every fix below ships in v1.1.0 (code 6), and the new features sit behind their flags with your defaults, so the fixes are what users feel first.

### Root causes and fixes

**Camera: the second photo was skipped.** After the front photo, the app replaced the camera screen with a new one for the side. Flutter builds the new screen before it disposes the old one, so a second camera controller tried to open while the first still held the camera. The open failed and the error was swallowed, so the side step looked skipped. Fix: one camera screen and one controller for both photos, a review step after each photo (Use this photo or Retake), an explicit Skip, Back from the side returns to the front review, and the step and photos survive Android closing the app while the camera is open.

**Add to cabinet: Save failed (22 Nov 2026).** The server logs show every `POST /api/packs` between 04:47 and 04:54 UTC returned 200: the pack was saved. The error came after the save, on the phone. Reminder notification ids were `(packId.hashCode & 0x0FFFFFFF) * 16 + slot`, which overflows a 32-bit int for about half of all packs. The notification plugin rejects such ids, so scheduling the 08:00 and 20:00 reminders threw, the screen showed the generic error, and pressing Save again created duplicates. Fix: ids from a 32-bit FNV-1a hash kept below 2^30 (pinned by a test), reminders never fail the save (a separate "Saved, but reminders could not be set" message), and the server de-duplicates by snap so a retry returns the same pack.

**Mark as finished failed** for the same reason: changing the status cancels and reschedules reminders with the same ids. Same fix. Every pack action now does a full round trip with the result shown from the server's answer:

| Action | Result |
|---|---|
| Save to cabinet (with leaflet times, expiry reminder) | Pass |
| Save offline, then online (queued and sent) | Pass |
| Retry a save (no duplicate) | Pass |
| Mark as finished, back to active | Pass |
| Edit reminder times, expiry reminder off | Pass |
| Day-3 check-in on and off | Pass |
| Remove a pack | Pass |
| Mark a dose taken, missed, snoozed, undo (saved to the server) | Pass |
| Add, edit and remove a person, health details | Pass |
| Notification settings | Pass |

**Notification tap opened onboarding (the urgent bug).** The notification plugin opens the app with the launcher intent plus FLAG_ACTIVITY_NEW_TASK. With the empty task affinity, Android started a second MainActivity, so two Flutter engines read secure storage at the same time; one read failed, and flutter_secure_storage's default `resetOnError` deleted the stored values. The refresh token and the onboarded flag were gone, the next call got 401, the app treated that as a new user and wiped its cache, and the tap itself was dropped because no screen was ready. App Insights showed the 08:00:10 UTC requests from the phone: two config calls, then cabinet 401, me/notifications 401, cabinet 401, and no refresh attempt. The account, the household, the pack and a valid refresh token (until 2027-02-20) were all still on the server. Fix: the server is the source of truth; `resetOnError` is off and reads retry 3 times; a storage error shows "We couldn't open your saved data" with Retry, then "Sign in again" with the email filled in; a 401 asks the same person to sign in again and keeps the cabinet; local data is deleted only on Sign out or Delete account; onboarding never shows for an existing account (markers outside the encrypted store hold only onboarded, language and the email, removed on sign out and delete); a notification tap is queued until the app is ready and opens the dose screen on top of Today.

**One activity per tap, and pickers stay open.** singleTask fixed the double start but closed the photo picker and file chooser whenever Kabinet was brought back. Kept: **singleTop plus a small LaunchActivity trampoline**. A launcher tap brings the existing task forward unchanged (pickers stay open); a notification tap is handed to the one MainActivity in the existing task. The emulator checks this with `dumpsys activity` after every tap.

**Android 13: the app did not open at all (found in the 1.1.0 matrix).** Not a crash. When the home screen icon moved to the three icon aliases (Classic, Doodle, Night), LaunchActivity was left with only the `kabinet://join` link filter. Android 13 and later only deliver an explicit start to an exported activity when it matches one of its filters, so the start was refused ("Intent does not match component's intent filter ... Access blocked") and the app never opened. Fix: LaunchActivity also matches a plain start and the notification tap action. Every API 33 job passes since.

**"Tapping Snap after saving did nothing" (API 26 and API 33 launch paths).** The Snap tab worked: the camera screen opened. The next step, Home and then the launcher icon, started a second MainActivity on a fresh Today, so the user lost the snap step they were on. LaunchActivity recognised Kabinet's existing task only by the class name of its base or top activity; a task started another way (a notification, an icon alias, adb) did not match. The same failure is in the 1.0.4 code, so it was older than Phase 2. Fix: Kabinet keeps one task, so any other live task of the app is it; a launcher tap now only brings it forward (pickers stay open), and notification, widget and link starts go to the one MainActivity. New widget test: save a pack, go to Today, tap Snap, the snap screen opens, three times in a row; the emulator launch-path check stays.

**Pushes that never arrived on some phones.** Notification Hubs accepts 20 installation tags per send, and the sender cut the list at 20. An account with more than 20 installs (the shared test account had 37) missed pushes on its newest phones. Fix: send in batches of 20, newest devices first.

**Test infrastructure found on the way** (not app bugs): the shared review account hit the 20-person limit and the daily photo check limit from many runs (it now has 200 people and no photo limit), a job turning push off for the shared account (the driver switches it back on), parallel jobs consuming each other's sign-in challenge (verify returned **400 code_expired**, not a rate limit; the review account's fixed code now signs in without a pending challenge), and the Android 11 file chooser and Android 13 photo picker needing extra taps.

### New error messages

Every failure shows a specific message in English or Pidgin, a Retry button when retrying can help, and a small code (`K-<ACTION>-<STATUS>`) that is also logged to `/api/client-errors` (no message text, no health data). Support can look a code up in admin.

| When | Message (English) |
|---|---|
| No internet | You're offline. Connect to the internet and try again. |
| No internet while saving | You're offline. We'll save this when you're back online. |
| Slow network | This is taking too long. Check your connection and try again. |
| Signed out while saving | Please sign in to save to your cabinet. We've kept what you entered. |
| Health consent missing | To save this for a family member, first agree to store their health details. |
| Server error | Our server had a problem. Try again in a moment. |
| Server error while saving | Our server had a problem. We've saved your entry and will try again. |
| Reminders could not be set | Saved. We couldn't set the reminders on this phone. Open the pack to try again. |
| Camera busy | The camera didn't open. Close other camera apps and try again, or choose from gallery. |
| Camera permission off | Kabinet can't use the camera. Allow it in your phone settings, or choose from gallery. |
| No browser, email or phone app | No app on this phone can open this link... (and email or phone versions) |
| Saved data unreadable | We couldn't open your saved data on this phone. Nothing has been deleted. Try again. |
| Still unreadable | We still can't open your saved data. Sign in again to get your cabinet back from our server. Nothing on this phone has been deleted. |
| Anything else | That didn't work. Try again. If it keeps happening, send us the code below. |

### Glitches found and fixed

| Glitch | Before | After |
|---|---|---|
| Tab state | Switching tabs rebuilt screens and lost scroll | Tabs are built once and kept (scroll and inputs kept) |
| Nav bar | Selection showed late and labels shifted | Fixed layout, selection shows in the same frame |
| Layout shift | Buttons jumped when long text wrapped; overflow at 200% text | Scroll-safe layouts; tested at 200% text and 360 x 640 dp |
| Back navigation | Back from a verdict went to "who is it for" | Back closes the verdict |
| Startup | Blank white screen on API 30 while push set up | First frame draws at once; push starts after |
| Crashes | Unhandled error while reporting an error offline | Fixed; the crawler fails on any uncaught exception |

### Doodles

Seven doodles (9.8 KB of SVG in total, limit 400 KB), the same cast as the website: empty states, the verdict cards (happy, thinking, concerned), success messages. They stay still with Reduce motion or the phone's Remove animations setting and are hidden from TalkBack. Before and after renders: `app/test/goldens/`.

### Tests

| Suite | Where | Result |
|---|---|---|
| Unit, widget, round trip, navigation, sturdiness, launch paths, camera with a fake camera | Every push | 221 passed |
| Tap every control on every screen (crawler) | Every push | All screens, no uncaught exceptions |
| Goldens (every screen, 1080 x 1920) | Every push | Rendered |
| API | Every API push | 206 passed |
| Functions | Every push | 37 passed |
| Emulator matrix: API 26, 30, 33 (notifications denied), 35, low RAM, 360 x 640 dp, 7-inch and 10-inch tablets, 200% font with the largest display size in landscape, airplane mode, camera both photos, camera with Don't keep activities, every launch path on API 26, 30, 33, 35 and low RAM | Tags and manual runs | Release gate (last complete run, 45044871013): API 35 phone passed; API 33 phone, both camera runs and API 33 launch paths failed (see Known issues). Earlier full run 45040841105: API 33 notifications denied, airplane mode, 360 x 640, camera both photos and camera with Don't keep activities passed after the Android 13 fix; API 26, 30, 34 tablets and low RAM passed the green, amber and red checks in run 45035250366. |
| Performance (profile mode, API 30 emulator with a software GPU) | After the release | Frame build time 1.4 to 6.7 ms on average for app start, tab switching, a 50-pack cabinet, opening a verdict, the voice note and the doodle screens; raster times of about 120 ms come from the emulator's software GPU, not from the app. Cold start (`am start -W`): 3.7 to 4.9 s after the first install run (7.4 s), above the 3 s target on this emulator; a phone measurement needs Test Lab (needs a device lab). |

A failing job blocks the release: the publish job needs every other job.

## 8. Version 1.1.0 (code 6)

Every feature is behind its own flag in admin > Feature flags, with on or off, a percentage rollout, a minimum app version and an allow list. Changes reach open apps within a minute (the app checks config every 60 seconds; the server caches for 30). Shipped defaults: on for Family Care, refill, clash watch, diary, doctor card, monthly sweep, voice-first (the user still turns it on), widget, weekly voice digest, antibiotic course, malaria test question, discharge mode, BP and sugar; off for clinic QR, fasting, G6PD checks (pgx_checks), pharmacy licence check and the paywall. New rules show nothing until a pharmacist signs them off in admin > Rules and content, even when the flag is on.

| Feature | What was built |
|---|---|
| 2.1 App icons | Classic, Doodle, Night: adaptive (foreground, background, monochrome for themed icons), round and legacy PNGs for every density, 512 px Play icon. Settings > Appearance switches them through activity aliases (new one on before the old ones off, no restart). |
| 2.2 Themes | System, Light, Dark, High contrast; switch in place, routes and inputs kept. Verdict badge colours identical in every theme. Dark doodles. Goldens of 10 main screens in every theme. |
| 2.3 Refill | Run-out from pack size and doses marked taken (or by date, asked once if nothing is being marked); Today card 3 days before; push at 09:00; "Share refill list" with product, strength and pack size only. |
| 2.4 Clash watch | Every new or edited pack, and every health details change, re-checks the person's whole active cabinet with the rules file. Amber card with "Ask your pharmacist" and share; red only when a rule says red. Signing off G6PD rules re-checks every cabinet. |
| 2.5 Diary | Text or voice (Azure Speech; the recording is not kept), encrypted, per pack and date. Red flag words give the fixed red card and a one-tap call to the emergency contact. The day-3 check-in links to it. |
| 2.6 Doctor visit card | Large text screen and PDF. Clinic QR (off by default): a read-only page on the site for 24 hours, revocable, no login, never cached or indexed, token kept out of server logs. |
| 2.7 Fasting | Dates and eating hours; before and after preview; moves doses only when the leaflet says the time does not matter, keeping the same gaps; otherwise "Ask your pharmacist before changing these times"; turns back by itself at the end. |
| 2.8 Monthly sweep | First Saturday 10:00 WAT push and a checklist of expired, finished and recalled packs with Remove and reviewed disposal text. |
| 2.9 Voice-first | Reads screen titles, verdicts and reminders with the phone's speech engine, larger text and buttons, a mic for Snap, What do I take now, Mark taken and Read my cabinet, matched to a fixed list. Silent while TalkBack is on. |
| 2.10 Widget | Small and medium, today's doses for the chosen person, Taken works without opening the app (queued if offline), light and dark. |
| 2.11 Weekly digest | Sunday 18:00 WAT; numbers from code in a fixed template, read by Azure Speech; text in the inbox. |
| 2.12 Health extras | G6PD and genotype (explained, optional, encrypted; G6PD matches are amber only, genotype has no rules); antibiotic course countdown from the leaflet; malaria test question; discharge mode (tick each medicine on a discharge sheet; times only after sign-off); BP and sugar log with trend chart and reviewed thresholds; pharmacy licence check **not built** (see below). |
| 2.13 Family Care | Owner, Caregiver, Member, Dependant; up to 6 people, 2 families per account; invite links (7 days, one use); dependants and claim links; sharing per item; acting for someone ("done by"); missed dose chain with consent and quiet hours; shared recall alerts; emergency card; family digest. Permissions in `docs/FAMILY_CARE.md`, enforced on the API. |
| 2.14 Payments | Built to `docs/PAYMENTS.md`: Play Billing in the app, server verification with subscriptionsv2, RTDN through Pub/Sub to an Azure Function, double payment refund, payer leaves, takeover, early families rule, sponsor codes, workload identity federation. Dark until the paywall flag is on. |
| 2.15 Admin | 12 sections, roles Owner, Pharmacist, Support with least privilege on every admin path, confirm steps, typed names for destructive actions, audit log with before and after, CSV export. |
| 2.16 Settings and store | Appearance, Features (a switch per optional feature), lock screen text, Send feedback. Privacy policy and terms updated (effective 1 December 2026). Store listing with the "not a medical device" sentence. |

### Pharmacy licence check (2.12f): not built

The Pharmacy Council of Nigeria site has a "Verify Premises" page, but I found no public API, open data file or terms that allow automated lookups. Following your instruction, I did not build it; the flag `pharmacy_check` stays off. To build it, PCN would need to give written permission or an official feed. Sources: [pcn.gov.ng](https://pcn.gov.ng/), [Annual licensing](https://pcn.gov.ng/registrations/annual-licensing/).

### Lock screen and push privacy

Local reminders now say "Kabinet reminder" and "Tap to open." unless the user turns on "Show medicine names on the lock screen". Server pushes for alerts say "NAFDAC alert" without the medicine; missed dose alerts name neither the person nor the medicine. The inbox inside the app keeps the full text.

## Not done, or done differently

| Item | Status and why |
|---|---|
| Separate v1.0.4 release | Skipped at your request: all fixes ship in v1.1.0. |
| Pharmacy licence check (2.12f) | Not built: no public API or permission from PCN (see section 14). Flag off. |
| Firebase Test Lab on 3 phones | Blocked: the Google Cloud project has no billing account (needs a device lab). |
| Billing tests with license testers on a phone | Blocked on the Google Cloud and Play Console setup in `docs/PAYMENTS.md`. Every case is covered on the server with a fake Play client (`api/test/care.integration.test.ts`). |
| Editing Play prices from admin (monetization API) | Not built. Admin > Money shows the plan settings and list prices and links to Play Console, where prices, price increase notices and legacy prices are managed. Needs the Play service account first. |
| Rules versions with diff and rollback, translations editor | Not built in admin. Rules live in `api/src/rules/rules.v1.json` and `rules.v2.json`, so history, diff and rollback are in git; admin shows every rule with its sign-off. Strings are in `app/lib/l10n.dart` and `l10n_care.dart`. |
| Speech minutes per feature in Costs | Not tracked separately; Azure Speech shows in the per-service cost. |
| Crash charts inside admin | Admin > Quality shows app error codes and version adoption; crash and latency charts stay in Application Insights. |
| TalkBack on an emulator | Not run on an emulator. Every screen passes Flutter's accessibility guideline checks (labels, tap target size, contrast) in `screens_test.dart`, and voice-first stays silent while TalkBack is on. |
| Themes goldens | 10 main screens in Light, Dark and High contrast (System follows the phone, so it matches Light or Dark). |

## Known issues (v1.1.0 pre-release)

Status after v2.0 Phase 1: issues 1 and 2 are fixed (see Phase 1 above); issue 3 is covered by the Phase 6 matrix run.

1. **The launcher icon can open a second copy of the app on a fresh Today.** Cause: LaunchActivity (the launcher entry) looks for Kabinet's existing task to bring it forward. It first matched by activity class names, which missed tasks started by a notification, an icon alias or adb. The next version matched any other task but also required `numActivities > 0`, and the emulator log (`KabinetLaunch: tasks=2 existing=false`) shows Android does not fill that in, so it still started a second MainActivity. The user loses the step they were on (it looked like "Snap does nothing"). Fixed in commit c71a8f3 (only the task id decides), which is **not** in the published pre-release APK (built from ac550e2). Left to do: confirm on the API 33 launch-path job (run 45059277054 was in progress at hand-over) and ship as v1.1.1.
2. **Emulator snapshot caching made the camera jobs fail.** Cause: the snapshot was created with the camera off and restored with the emulated camera on, and restored emulators showed "not responding" dialogs, so taking a photo failed in both camera jobs and API 33 phone failed in the snapshot step. Commit c71a8f3 creates the snapshot with the same camera option and a new cache key. Left to do: confirm in the next run; if the camera jobs still fail with snapshots, turn snapshot caching off for camera and launch jobs. This is a test-setup issue, not an app bug.
3. **Full matrix not yet green.** Per your rule, it must be green before submitting to Play. Still to confirm after the fixes above: API 26 and 30 phones and launch paths, tablets, 200% font, 360 x 640, low RAM, app icons on API 26, 30, 33 and 35, and the performance job (now working with `--no-dds`).
