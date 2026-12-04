# Decisions

Each entry says what we chose and why. Newest entries go at the bottom of each section.

## Preflight (2026-11-21)

- Azure: one subscription with a sponsored quota and the spending limit off. Its ids are kept in the private operations repo, not here.
- GitHub: the token used for setup needs the `repo` and `workflow` scopes.
- Tools installed for this build: pnpm 9, Azure Functions Core Tools 4.17, Temurin JDK 17 (portable, in `~/sdk`), Flutter stable (in `~/sdk/flutter`). Bicep 0.48 and the Android SDK (platforms 35 and 36, build-tools 35 and 36) were already present.

## Region

- All resources go in **South Africa North**. Every service we need is offered there: App Service B1 Linux, Flex Consumption Functions, Azure SQL Basic, Storage, Key Vault, Azure OpenAI, Speech, Communication Services.
- Azure OpenAI uses `gpt-4.1-mini` (version 2025-04-14) with the **GlobalStandard** deployment type. It is the only type offered for this model in South Africa North. The resource and stored data stay in South Africa North. Prompts may be processed in any Azure region. The privacy policy says this.
- Communication Services is a global resource. Its data location is set to **Africa**.

## Runtime

- The brief asks for Node 20. Node 20 reached end of life on 2026-04-30 and App Service no longer offers it. We use **Node 24 LTS** for the Web App and the Function App (supported until 2029-04-30).
- Prisma 7.10 with the `@prisma/adapter-mssql` driver adapter. It runs without a native query engine, connects with an Entra token from managed identity, and bundles cleanly.
- The API and Functions are bundled with esbuild into single files, so deploys do not depend on `node_modules` layout.

## Database

- **Azure SQL Basic (5 DTU, 2 GB)** at $0.235 a day, about $7.15 a month in South Africa North.
- Serverless General Purpose costs $0.699 per vCore hour with a 0.5 vCore minimum. Our timer jobs run every 3 hours and the app has daytime traffic, so the database would rarely pause. That makes it roughly $60 to $85 a month. Basic is far cheaper and has enough room for the Greenbook (about 9,000 products) plus leaflet text.
- Upgrade path: move to S0 or serverless when DTU use stays above 70%.
- SQL uses Entra-only authentication. The SQL admin is an Entra group (`kabinet-sql-admins`) that holds the owner account and the CI identity. The Web App and Function App get contained database users.

## Phone OTP (section 3.4)

- Azure Communication Services **cannot send SMS to Nigerian (+234) numbers** today. Toll-free numbers reach only the US, Canada and Puerto Rico. Alphanumeric sender IDs cover a fixed list of European countries. Short codes, 10DLC and mobile numbers do not cover Nigeria. Source: learn.microsoft.com, ACS SMS concepts and SMS FAQ (checked 2026-11-21).
- The only Microsoft-documented route is **Messaging Connect** (preview, partner Infobip). It needs an Infobip account and API key.
- So v1 sign-in uses **email OTP through ACS Email** with an Azure managed sender domain. The SMS code path exists behind the `OTP_SMS_ENABLED` flag and an `OtpProvider` interface.
- Azure managed email domains have low send limits. A custom email domain lifts them. This is listed in the report.

## Data sources

- Greenbook (`greenbook.nafdac.gov.ng`) serves its product table from a server-side DataTables JSON endpoint on its home page. We read that JSON instead of parsing HTML. robots.txt allows everything. We send at most 1 request a second with a User-Agent naming Kabinet.
- NAFDAC alerts (`nafdac.gov.ng/category/recalls-and-alerts/`) is a WordPress site. Category id 29 is "Recalls and Safety Alerts". We read posts through the public WordPress REST API (`/wp-json/wp/v2/posts?categories=29`). robots.txt only blocks `/wp-admin/`.

## Secrets and keys

- JWTs are signed with an RSA key held in Key Vault (`jwt-signing`). Signing calls Key Vault, so the private key never leaves it.
- Health fields are encrypted with AES-256-GCM. The data key is a Key Vault secret (`field-encryption-key`) created once by the bootstrap script.

## Later decisions (2026-11-21)

- **Speech** starts on the free F0 tier (0.5 million neural characters a month). Voice notes are cached per product, language and leaflet text, so most snaps cost nothing. Move to S0 ($15 per million characters) once monthly characters pass 0.5 million.
- **Functions** use Flex Consumption (FC1). Linux Consumption is being retired. Schedules are in UTC: Greenbook sync 01:00 UTC (02:00 WAT), alert matching 01:30 UTC, alerts poll every 3 hours, leaflet and detail backfill hourly, purge every 6 hours.
- **Greenbook crawl** reads the full product list nightly (about 91 requests). Product detail pages (for manufacturer names) and SmPC PDFs are fetched by an hourly backfill within a time budget, so the first full pass spreads over several days at 1 request a second.
- **Leaflets** that are scanned images are transcribed by the vision model, capped at 15 documents per run to limit cost.
- **Budget** set to $70 a month, the estimated cost at 1,000 weekly active households rounded up. Alerts go to the subscription Owner role and the Azure sign-in email.
- **GitHub OIDC**: GitHub now sends subjects in the immutable form `repo:owner@<id>/name@<id>:...`. Both forms are registered as federated credentials.
- **Admin from the command line**: the Azure CLI is pre-authorised on the "Kabinet Admin" app so the owner can call the admin API with `az account get-access-token`. The admin allow list still applies.
- **Branch protection** on `main` requires the three test checks (`api test and build`, `functions test and build`, `android test`). Admins are not blocked, so direct pushes by the owner still deploy. Because the workflows use path filters, a pull request that touches only docs will wait for checks that never run; merge those as admin or edit the rule.
- **Goldens** render with platform fonts, which differ between Windows and Linux. CI regenerates them (proving every screen renders) instead of comparing pixels. The committed goldens are the Windows renders used for store screenshots.
- **Reviewer login** uses a fixed address on the owner's own domain (Key Vault secret `reviewer-email`; no email is ever sent to it because the reviewer path skips sending) and a fixed code in Key Vault.

## Follow-up decisions (2026-11-21)

- **Contact details.** Every placeholder contact is now the owner's address on izusoft.tech: the site footer, privacy, terms and delete pages, the store listing, the support email, the budget alert contact, the scraper User-Agent and the paused-account screen. `example.com` remains only in test data (API integration test, app test harness and catalogue).
- **Early testing.** The site shows "Join early testing" as a mailto link with the subject "Kabinet early tester" while `PLAY_URL` in `site/src/content.mjs` is empty. Setting `PLAY_URL` swaps it for the Play link. The app's update buttons use `playStoreUrl` from `/api/config` and fall back to the Play listing URL for the package.
- **Alerts poll** moved from every 3 hours to hourly, asking NAFDAC only for posts with `modified_after` the last watermark. Alert matching also runs straight after an approval (through the agent trigger) instead of waiting for the nightly run.
- **Approvals** are signed with a Key Vault key, single use and expire after 72 hours. A link click alone decides nothing: the page signs in with Entra and posts the decision. When nobody answers, each agent applies its safe default (keep frozen, keep hidden, do not publish).
- **SMS** is built against ACS Messaging Connect with the sender "KABINET" but stays off (`SMS_ALERTS_ENABLED=false`) until the partner account and sender registration exist. Critical messages fall back to email while SMS is off.
- **Quiet hours** are 21:00 to 07:00 WAT for normal pushes. Deferred pushes are stored with their `nextAllowed` time and sent by the 07:00 WAT job (and the 15-minute ops run). Critical alerts ignore quiet hours.
- **Firebase config.** `google-services.json` holds the Firebase API key, so it stays out of the repo. Release builds write it from the `GOOGLE_SERVICES_JSON` GitHub secret; local builds read it from `app/android/app/` (ignored by git). Without it the app still builds, just without push.
- **Operator actions** need an admin email, Entra sign-in and a sign-in from the last 30 minutes (checked from the ID token's `auth_time`). The audit log is append-only, enforced by a database trigger, not only by the API.

## Exceptions to "Azure only"

Every Google piece lives in one Google Cloud project (named in the private operations repo). Nothing else runs outside Azure.

- **Firebase Cloud Messaging** in that Google Cloud project: Android push has to go through FCM. Azure Notification Hubs sends to FCM v1 with the project's service account key, which is kept in Key Vault.
- **Google Play real-time developer notifications** for subscriptions (v1.1.0) also have to start in Google Cloud: Play publishes to a Pub/Sub topic in the same project, and an authenticated push subscription delivers each message to an Azure Function. Each handled message is recorded in the `Event` table (type `play_rtdn`) without the purchase token, order id or person.
- **Google Play Billing and the Play Developer API** (purchase checks, refunds, the read-only product check and, from v2.0, price editing) are called from Azure through workload identity federation, so no Google key file exists.
- **Google Sign-In** (v2.0, optional): "Continue with Google" uses Android Credential Manager. The API verifies the Google ID token against Google's public keys and the app's OAuth client id; Google sees only that the person signed in to Kabinet. Email code sign-in stays available, and an account is never required.
- **Firebase Test Lab** in the same project runs Robo tests on physical phones (Infinix, TECNO, Samsung A-series) within the free daily quota. Its results bucket was created by Test Lab itself.

## Quality pass decisions (v1.0.4, 22 Nov 2026)

- **Reminder notification ids** are a 32-bit FNV-1a hash of the pack id, kept below 2^30, times 16 slots. Android needs signed 32-bit ids, and the same pack must get the same ids in every run so old reminders can be cancelled. The old formula used `String.hashCode`, which put about half of all packs out of range and made saving and finishing those packs fail on the phone.
- **Reminders never undo a save.** The server save comes first; if the phone refuses to schedule reminders, the pack stays saved and the user is told the reminders were not set.
- **One snap makes one pack.** A repeated `POST /api/packs` for the same snap returns the existing pack, so retries and offline replays never create duplicates.
- **Saves made offline** (packs and dose answers) are queued on the phone, shown as "Saving...", and sent on the next refresh. Only offline, server and sign-in errors are queued; anything else (for example a date the server rejects) is shown at once so the user can fix it.
- **Doses are saved per reminder slot** in a `DoseLog` table, unique by pack and slot time. "Taken" is never overwritten by a later snooze or missed answer.
- **Errors** are mapped once (`app/lib/errors.dart`) to a specific message in English and Pidgin, a short code such as `K-SAVE-500`, and whether a retry helps. Unexpected ones are logged to `ClientError` with the code, screen, action, status and app version only. The table cannot hold free text: the API accepts codes that match a fixed pattern.
- **One camera for both snap steps.** A single screen owns one camera controller for the front and side photos, releases it in the background and opens it again on resume. The front photo and step are kept on disk for a day, so a closed app comes back to the side photo.
- **Bottom bar** is a fixed-layout widget instead of the Material bar, so the selected tab changes in the same frame and the Snap button never moves. Tabs are built once and kept.
- **Doodles** are the website's characters exported to SVG by `site/tools/export-doodles.mjs` (one source for both). They move by transform only, are hidden from TalkBack, and stay still with the phone's remove animations setting or the app's Reduce motion switch.
- **API logs** go to Log Analytics through diagnostic settings (`AppServiceConsoleLogs`, `AppServiceHTTPLogs`). Before this, the Web App's request logs existed only in the container log files.
- **Release pipeline.** Tags build the signed AAB and APK as an artifact, run twelve emulator configurations and a profile-mode performance run, and publish the GitHub Release only when every job passes.

## Open source (v2.0 Phase 0, 29 Nov 2026)

- **Licence:** AGPL-3.0, so anyone who runs a changed Kabinet as a service must share their changes.
- **Setup-specific values** (subscription, tenant and object ids, resource and Key Vault names, the reviewer login, the Google project, workload identity and Pub/Sub names, internal and cost reports) live in a private operations repo. The public repo has placeholder config (`infra/main.parameters.example.json`, `.env.example`) and documents every setting in `docs/CONFIGURATION.md`.
- **Public credit** comes from one setting, `BRAND_CREDIT` (default "Built by Stonfa Labs"), read by the site build, the API's `/api/config` and the app's About screen.
- **Local dev mode** (`docker compose up`) runs the API, Functions, site and Mission control against SQL Server in a container, Azurite, a fake Greenbook and NAFDAC server built from the test fixtures, and fake model, speech, email, push and Play clients. The fakes load only when `KABINET_LOCAL=1` and refuse to load when `NODE_ENV=production`.
- **CI on a public repo:** pull requests run only the fast tests; the emulator matrix and the safety suite run on release tags; superseded runs are cancelled; release builds run only for tags whose commit is on `main`; signing keys and deploy credentials are only in the GitHub `production` environment, which pull requests from forks cannot reach.

## v2.0 Phase 1 (2 Dec 2026)

- **Public repo from a clean copy.** The old repo kept 134 Action logs that named Azure resources and still served the commits from before the history rewrite. Instead of waiting for GitHub to purge them, the old repo was renamed and kept private, and a new repo with only the clean history became the public one. CI reads every setup value from secrets, so GitHub masks them in logs.
- **Notification Hubs without availability zones.** Azure turns zone redundancy on by default for new namespaces in regions that have zones, and bills it separately (about $350 a month, even on the Free tier). It can only be chosen when a namespace is created, so the namespace was replaced on 2 Dec (installations copied, nothing lost) and the Bicep sets `zoneRedundancy: 'Disabled'`. That did not work: in South Africa North Azure forces zone redundancy on, whatever the setting, so the replacement `nh2` was billed the same meter ($11.29 a day, seen 3 Dec). On 3 Dec the hub moved to `nh3-kabinet-2xsild`, Free, in UK West, a region without availability zones and the nearest that offers Notification Hubs. `api/scripts/nh-copy-installations.ts` copied all 7 installations and the FCM v1 credentials came across unchanged; a test push reached two emulators through it in 4.9 and 10 seconds; then `nh2` was deleted. The hub holds only push addresses and push text that never names a medicine or a person, and the privacy policy names the region.
- **Every request reaches Application Insights.** The Functions host recorded only failed invocations (`Host.Results` at Error), so successful Play pushes left no record. Requests, exceptions and events are never sampled, ingestion sampling is 100%, and noisy SDK and start-up logs are at Warning.
- **Web App telemetry without an SDK.** The API is bundled into one ES module, which the Application Insights SDK and OpenTelemetry cannot hook. A small module sends request and exception records to the ingestion endpoint, batched and flushed on shutdown, by route pattern only (no ids, tokens or query strings).
- **One scheduler instead of seven frequent timers.** On Flex Consumption each non-HTTP function scales on its own and back to zero, so the 2 to 15 minute timers started about 1,600 instances a day. They now run from one 2-minute timer. Always-ready instances stay at 0: one 2,048 MB instance would cost about $21 a month for no user benefit (a Bicep parameter turns it on).
- **Telemetry check.** Every 15 minutes the ops agent compares platform request counts with Application Insights and emails once if records stop or most go missing. PATCH runs it in Phase 4.
- **API 33 emulator on a temporary Azure VM.** The development laptop is Windows on Arm, where Google's emulator cannot run an API 33 image. A D4s_v5 Linux VM with nested virtualization ran the audit and the fix checks; it is deleted at the end of Phase 1.
- **Infra changes applied directly, full Bicep deploy held back.** A what-if of `infra/main.bicep` against production shows drift beyond Phase 1: the OpenAI deployment would lose its content filter policy (`raiPolicyName`), the Function App deployment storage value would change, and several storage and site settings would be rewritten. The Notification Hubs hub is declared with empty properties, so a full redeploy could also drop its FCM credential, which what-if cannot show. Phase 1's three infra changes (App Insights sampling 100%, Monitoring Reader for the Function App, the `WEB_APP_NAME` setting) were applied with the Azure CLI and match the Bicep. Bringing the Bicep in line with production, so a full deploy is a no-op, is scheduled before the Phase 6 release.

## v2.0 Phase 2 (2 Dec 2026)

- **Azure Translator on S1, not F0.** The subscription's single free Translator account belongs to another project, so Kabinet has its own S1 account (no monthly fee, $10 per million characters; the first drafts of every app string in Yoruba, Hausa and Igbo are about 90,000 characters, under $1). The key is in Key Vault as `translator-key`.
- **Guest checks are the same checks.** A guest's people and packs live on the phone. So that every rule still runs against the person (age, pregnancy, allergies including classes, conditions) and their active cabinet (duplicates), the app sends them with each check. The server uses them for that check only, never stores them, and ignores them for a signed-in household.
- **Google and email reach one account.** A verified Google email signs in to the same account that email codes for that address reach. Google ID tokens are checked against Google's keys, issuer, the app's OAuth client ids (`GOOGLE_OAUTH_CLIENT_IDS`) and `email_verified`.
- **Guest to account in one repeatable request.** People are matched by the phone's local id, packs by their snap, doses by pack and time, so a retried import never duplicates; the phone deletes nothing until the server answers.
- **Low confidence means 85%.** A field read below 0.85 is highlighted; for the NAFDAC number, batch and expiry the person must correct it or tick that they checked it against the pack before any verdict (safety principle 3). 0.85 matches the alert triage threshold; the Phase 6 extraction tests will tune it against measured field accuracy.
- **Field boxes come from the vision model.** The model reports where it read each value; the boxes are approximate, so the crop is padded and falls back to the whole photo.
- **Green says who it was checked for.** A fourth passed check, "checked for {person}: nothing flagged", or "checked the medicine only" when no person was chosen, so a green never implies a person check that did not happen.
- **Alerts left the tab bar.** The five tabs are Today, Cabinet, Snap, Family and Me; a matching recall is the first card on Today and a Cabinet filter, and the full lists open from the bell.

## v2.0 Phase 3 (2 Dec 2026)

- **Content Safety on S0.** The subscription's one free Content Safety account belongs to another project, so Kabinet has its own S0 account (about $0.38 per 1,000 text checks; every Ask Kabinet question and answer is checked).
- **Leaflet search inside Azure SQL.** Leaflet and help-doc chunks are embedded with `text-embedding-3-small` at 512 dimensions and stored in a `VECTOR(512)` column in the existing database, searched with `VECTOR_DISTANCE`. No separate search service. The Basic tier's 2 GB holds them (the database used 365 MB before).
- **Emergency words are not a rule switch.** Safety principle 8 (emergency words anywhere show the fixed "Go to a clinic or pharmacist now" card) is always on, in Ask Kabinet, the diary and support. The side-effect red flag rules (for example a rash) stay off until signed off, as before. The emergency phrases are in `api/src/rules/emergency.json`; Yoruba, Hausa and Igbo phrases are short hand-picked phrases pending review by native speakers, because the machine drafts mistranslated several signs (one turned "fits" into "it suits").
- **Azure Maps in West Europe.** Maps accounts are not offered in South Africa North. Pharmacy searches send only the word pharmacy and an approximate location (no health data, no account), so the region does not hold personal data.
- **Document Intelligence on S0.** The free account belongs to another project; the layout model reads lab results at about $0.01 a page. Kabinet stores what the person confirms and never interprets results.
- **Lab results are private until shared one by one.** Sharing "health" with family shows conditions, allergies, medicines, readings and vaccines; a lab result shows only after the person turns on "Share with family carers" for that result. Documents and where a vaccine was given never show to carers. Dependants are managed by their carers, so carers see all of theirs.
- **Price changes through the Play Developer API.** The owner changes one base plan's price in one region at a time and types the new price (for example "NGN 2000") to confirm. Play keeps existing subscribers on their old price. Every change is in the audit log with the price before and after.

## v2.0 Phase 4 (2 Dec 2026)

- **Agents on Durable Functions and the API, not Azure AI Foundry Agent Service.** Every agent action must pass one policy engine, write one append-only row and be testable offline with the same code. Foundry agents would add a second runtime, a per-thread cost and a model in the loop for decisions that are rules today. The agents use the existing Azure OpenAI deployment only where language is needed: PILOT's routing of unusual questions and broadcast drafts. Foundry can host PILOT later without changing the policy engine.
- **CORE's second check is rules, not a model.** A level 2 action goes ahead only if the asking agent has fewer than 3 failures in the last hour and is under its hourly cap for that action (for example 20 alert publications, 1 large broadcast, 3 refunds). A model could be talked into agreeing; a cap cannot.
- **ECHO and KEEPER use no model.** They match words to help articles and labels. Text from users and GitHub can then never steer them, and they cost nothing.
- **SHIELD restricts for 24 hours, never bans.** Floods (more than 15 family invites or 8 support messages in a day) pause that one thing for 24 hours. The reason is shown in Me with an Appeal button. SHIELD upholds an appeal by itself only when the flood has stopped; it never rejects one alone. Permanent bans are proposals for the owner.
- **LENS, KEEPER and FORGE run in GitHub Actions** with the workflow's own token, so no GitHub token is stored in Azure.
  - LENS reads exceptions with the same federated Azure login as the deploys, and never reads custom properties.
  - KEEPER never checks out contributed code.
  - FORGE's weekly updates are Dependabot pull requests that run the full CI. FORGE never uploads to Google Play.
- **The paywall allow list counts while the paywall is off.** "Turn the paywall on for my account only" puts the owner's app account on the paywall's allow list. `paywallOnFor()` treats a family with that account as behind the paywall while everyone else stays free.
- **Replying to HERALD's email.** Azure Communication Services sends email but cannot receive it, so PILOT cannot read replies yet. The Monday email has an "Ask PILOT about this" button that opens Mission control. A true reply-by-email needs an inbound mailbox for the owner's domain (Microsoft Graph or a forwarding rule), which needs the owner's login. Any change from an email reply would still need a Confirm in Mission control with Entra sign-in.
- **A second guard against an expired green.** PROBE's first self-test found that the verdict function alone would call an expired pack green when rule R2 had not reported it. In the app, rule R2 always runs first, so no person saw this. The verdict function now adds the expired red itself when R2 is missing.
- **Azure credits warning.** PATCH reads the end date from the `AZURE_CREDITS_END` app setting (for example 2027-06-30) and warns weekly from 60 days before. Until the owner sets it, PATCH has no date to warn about.

## v2.0 Phase 5 (2 Dec 2026)

- **Live updates on Azure Web PubSub, Free tier.** The Web PubSub service (20 connections, 20,000 messages a day, no cost) has local keys turned off. The Web App and the Function App publish with their managed identities (Web PubSub Service Owner). Events carry an agent name, an action and a status, never personal data. Open pages reload what they show on each event, and every minute without one.
- **PILOT's voice input uses the browser's speech recognition.** That is Chrome and Edge on Android and desktop. Owner commands are short and English, so Azure Speech is not needed here. Where the browser has no speech recognition, the microphone button is hidden.
- **Rule versions.** The rules in the code have a version key (the v1 and v2 rule versions plus a hash of every rule's id, severity, text and flag). The owner approves a version by typing APPROVE RULES; Mission control shows the difference against the last approved version.
  - **Optional rules roll back at once:** their sign-off is withdrawn, so the rule gate switches them off.
  - **Launch rules roll back by reverting the code,** because they are part of every check; Mission control says so and FORGE can open that pull request.
- **Crash-free rate.** The app now sends one code (K-CRASH-APP) per launch that hits an uncaught error, with no message, stack or screen content. The crash-free rate is the share of weekly active households with no such code.
- **The Functions deploy waits for the database.** In Phase 4 the API's tests failed in CI, so the Web App was not deployed. The Function App was deployed anyway, and its new agent code needed tables that only the API's start-up migration creates.
  - **What happened:** the CORE watch failed for about 20 minutes. Alert triage was not affected, because no new alert arrived in that window.
  - **Roll back:** the Function App was rolled back to the Phase 3 build. The first rollback zip had Windows path separators, so the functions were down for about 10 minutes until it was re-zipped.
  - **The fix:** the API's health check now reports the newest migration it has applied, and the Functions deploy waits for it. If the API is not deployed, the Functions are not deployed either.
  - **The test:** the SHIELD test that failed in CI found a real timing bug (activity in the same millisecond as a restriction counted as later activity); it is fixed.

## v2.0 Phase 6 (2 Dec 2026)

- **The safety suite found five gaps, all closed by making the verdict stricter.** None turned a check that is red today into anything milder.
  1. **Unknown registration status:** a Greenbook entry with no status counted as registered (green). It is now amber.
  2. **Unread batch on a batch recall:** when a NAFDAC alert names some batches and the pack's batch could not be read, no check fired. The check now gives amber ("we could not read the batch on your pack").
  3. **Placeholder batch:** a batch of "??" from a smudged label counted as read. A batch with no letter or digit is now unread.
  4. **Age:** a leaflet that gives children a use only from some age ("children over 6 years") left a younger child green. That child now gets the existing amber "not clear for this age" (R5B). This change to a launch rule's reading is in the pharmacist review list.
  5. **ECHO's medical words:** ECHO missed some medical questions ("how many tablets", "pregnancy"). Its word list is wider, and those questions get the "ask your pharmacist" reply.
- **Family-wide duplicates (safety principle 6) are a new amber check behind `family_duplicates`, off until approved.** The same ingredient in another person's active pack in the household gives an amber reason to keep the packs apart. It is new, so per principle 9 it waits for the owner's sign-off (it is in the rules list in Mission control).
- **A NAFDAC number run together without a separator ("A41001") is not read as a number:** amber, never green. The confirm screen asks for it in the usual form.

## Hardening pass (2 Dec 2026)

- **Agents approve what they can verify (maker-checker).**
  - SCOUT publishes a NAFDAC alert only when every product name, NAFDAC number and batch is written on NAFDAC's own page, and CORE's independent re-read of the live page agrees.
  - A disagreement is retried by re-reading both sides from the live page, and the agreed read must pass the page checks again. Only a conflict that survives that reaches the owner, naming the field.
  - SHIELD's restrictions need CORE's recount; ECHO's replies pass a second rule; LEDGER freezes on anomalies.
  - See `docs/AUTONOMY.md`.
- **The reader's self-reported confidence no longer decides anything.** SCOUT stores an evidence confidence instead: the share of fields found on the page.
- **Alerts without a NAFDAC number:**
  - **Batch-only alerts** match a pack only on the exact batch with an agreeing name (red).
  - **Unregistered or falsified products** with no number match by name (amber only).
  - **"All batches"** means the whole product.
- **NAFDAC notices** (discontinued registrations, poisoning warnings, watchlists) are published as type "notice" and only ever give amber. Alerts typed "other" before this change keep their red.
- **Owner approvals batch weekly.** Only urgent ones email at once: an alert the agents could not verify, a broadcast the owner started, and a frozen Greenbook sync. Everything else waits for the Monday report, which has Approve all (PILOT, typed APPROVE <count>) and Review.
- **PROBE as an error budget for automation.** After agents publish alerts, a jump in red verdicts, or one alert matching an unusually large share of households (50 or more, and 20%), makes PROBE pause SCOUT, undo its last day of auto-approvals and tell the owner. A rise in green never does: publishing recalls can only make verdicts stricter.
- **Test traffic never counts as real use.** The first PROBE rollback (2 Dec) came from tests, not from SCOUT: green "rose from 40% to 73%" because the load test, the review account and the emulator runs checked registered test packs, and the day had no real checks at all. PROBE, analytics and the investor metrics now leave out:
  - the review account's households and members, and every phone it signs in on;
  - devices named `loadtest-`, `e2e-`, `liveask-` or `emulator-`;
  - test phones: the app gives itself an `emulator-` id when our emulator runs set `kabinet_test_device`, or when Firebase Test Lab (Play's pre-launch report) runs it.

  After the fix, the 71 undone alerts were re-published through the maker-checker: 67 published, 4 general notices held in the queue, 0 households matched.
- **A batch that could match a recall is always checked by the person.** When an approved NAFDAC alert lists batches for the product read (by NAFDAC number, or by name for an alert without one), the API marks the batch for checking, however sure the reading: the person ticks "I checked this against the pack" or corrects it. The real-world photo run read a worn "NC25551" as "NC2555" with high confidence; for a product with a batch recall that could have hidden the recall. A misread batch on a product no alert lists batches for cannot change the verdict.
- **Load: SQL Basic stays, with the numbers to know when to move.** Two profiles, 1,000 guest households for 30 minutes each, after caching recent alerts (30 s), today's token use (15 s) and the approved alert list (re-read only when an alert changes):
  - Busy hour (each household checks once in the 30 minutes, about 33 checks a minute): 99.9% of 1,003 checks answered, median 0.4 s, 95th percentile 1.1 s; SQL peaked at 63%.
  - Stress (each household every 5 minutes, about 180 a minute): checks time out; SQL Basic tops out near 39 checks a minute (about 2,300 an hour). 1,000 real households make a few hundred checks a day.
  - Move SQL to S1 or S2 when sustained use nears 30 checks a minute; the owner decides, as it changes the monthly cost.
- **Real-world photos run in two cells of 16.** A guest phone may check 20 packs a day, and that limit is never bypassed for tests.
- **A notification tap while the photo picker is open shows its screen at once.** Kabinet closes the picker it opened (it answers "cancelled") and opens the dose screen; as before, the tap ends the snap in progress, so the camera never comes back on its own; the home screen icon still brings the app back with the picker open. One exception, Android 8 and 9 when Android has also destroyed Kabinet's screen behind the picker: the one Kabinet task comes forward with the picker on top, and Back opens the dose screen. Before, that case started a second copy of the app.
- **One proxy hop.** The API trusts only Azure's front end for the client address. Before, a client could set X-Forwarded-For and slip past the per-IP limits.
- **Load testing has no bypass.** It runs from 20 GitHub runners with 50 households each, so the per-IP limits apply as they would to real users.
- **Ask Kabinet in Yoruba, Hausa and Igbo.** The question is also translated to English with Azure Translator to find the passage in the English leaflet. The answer is written in the person's language and quotes the leaflet word for word. It never answers part of a question.
- **The release rule, for every release (FORGE included):**
  1. Every test green (safety suite, PILOT set, API, Functions, Flutter, crawler, browser tests).
  2. Upload to Google Play's internal testing track.
  3. Check on a Play-signed build.
  4. Release the same build to production at 100%. Never staged, and never with a failing test.

  Releases go through the `play-release` function, which uses the same federated Google identity as billing. Production stays an owner approval (FORGE's `release.production` is level 3).
- **API deploys swap in from a staging slot, with no downtime.** Before, every API deploy restarted the one B1 instance in place, so users saw errors and timeouts for about 10 minutes while it started (migrations, Key Vault, first SQL connections). Now:
  1. The build goes to the `staging` slot.
  2. The workflow waits for `/api/health` there, then warms config and recent alerts.
  3. Then it swaps into production. Azure also waits for `/api/health` (`WEBSITE_SWAP_WARMUP_PING_PATH`) before switching traffic.
  4. If staging never gets healthy, production is untouched.

  Between deploys the slot is stopped. Slot identities do not swap, so the slot has its own identity with the same 10 roles and its own SQL user (`kabinet-2xsild-staging`, the same roles as the API, as it runs migrations).
  - Slots need Premium v3. P0v3 is the smallest with slots and cheaper than S1 here: $0.0965 an hour, about $70.45 a month, against $17.74 for B1 (+$52.71 a month; S1 would be $101.47). The slot itself adds no cost, as it runs on the same plan.
  - Test, 3 Dec: a deploy and swap (16:01 to 16:04 UTC) during the busy-hour load test. All 3,036 load-test requests returned 200. App Insights logged 3,802 API requests from 15:51 to 16:30 with no failures and no 5xx, p95 120 ms, slowest 1.65 s. A health probe every 2 seconds never failed.
  - The Function App (Flex Consumption) does not have the problem. A probe every 2 seconds through a full deploy (15:10 to 15:35) got 494 answers out of 494, the slowest 4.2 s. Flex starts the new code on fresh instances before it drops the old ones, so it stays as it is, at no extra cost.
- **Pharmacy finder: the pharmacy category, widening to 20 km, and OpenStreetMap as a second source.** On 3 Dec a search from Abuja returned no pharmacies. The API searched the word "pharmacy" within a fixed 5 km, and Azure Maps lists few Nigerian pharmacies outside Lagos. Counts from Azure Maps' pharmacy category (7326) on 4 Dec:

  | Place | 2 km | 5 km | 10 km | 20 km |
  | --- | ---: | ---: | ---: | ---: |
  | Abuja Wuse | 2 | 4 | 6 | 12 |
  | Abuja Garki | 3 | 5 | 6 | 11 |
  | Abuja Maitama | 0 | 2 | 6 | 11 |
  | Lagos Ikeja | 11 | 67 | 100+ | 100+ |
  | Lagos Lekki | 2 | 13 | 34 | 100+ |
  | Lagos Yaba | 17 | 100+ | 100+ | 100+ |
  | Kano | 0 | 3 | 9 | 9 |

  OpenStreetMap (Overpass, `amenity=pharmacy`) had far more in Abuja when it answered: 17 within 10 km of Wuse (Azure 6) and 32 within 20 km of Maitama (Azure 11). Now:
  1. Both sources are asked once, for 20 km.
  2. The results are merged: the same name within 150 m, or any two within 25 m, count as one pharmacy, keeping the fuller record.
  3. The smallest step (2, 5, 10 or 20 km) with at least five results is shown, nearest first.
  4. "Search a wider area" asks for 50 km.
  5. An empty result says so, with that button and Get help. Both sources failing is a coded error (K-...) with Get help, never a blank list.

  The public Overpass servers are often slow or busy, so OpenStreetMap is a bonus that is never required. Its wait is capped at 5 seconds, and its answers are kept for a day per area of about 2 km. Both sources get only a pharmacy search and the location rounded to about 100 m, with no health data, account or device. The privacy policy names both. If Overpass proves unreliable from Azure, the next step is a weekly import of Nigeria's OpenStreetMap pharmacies into SQL, so searches send nothing outside Azure.
- **Kabinet runs on its own (4 Dec 2026, the owner's decision).** Nothing in daily operation waits for the owner. Production releases (FORGE with CORE checking), permanent bans (SHIELD with CORE), spend over budget (PATCH), support (ECHO), alerts (SCOUT and CORE), translations and every other queue are handled by agents with a second agent checking. Each action is logged with Undo, the kill switch stays and PROBE keeps watching. Two kinds stay with the owner and default to safe after 14 days with no answer: safety rule changes (the current rule stays) and legal or regulator data requests (no data is shared). The owner's only regular contact is HERALD's Monday report. Details in AUTONOMY.md.
  - A production rollback cannot lower the version code on Play, so FORGE rebuilds the last good release's code (tag `prod-<version code>`) with a higher version code and releases that.
  - A permanent ban closes invites and support messages only. Nobody loses their medicines, checks, reminders or recall alerts.
  - Over budget, PATCH pauses only features that cost money per use and that nothing safety-related depends on. Fixed hosting is the larger part of the bill, so the budget is set at the expected run rate, not below it.
- **Family Care is easy to find.** With the paywall on, there was nowhere to pay unless a family already existed and was opened. Now a Family Care card is on Family and on Me. "Get Family Care" signs the person in first if needed ("Sign in to get Family Care"), asks for a family name if there is none, and lands on the plans: monthly and yearly, Play's own prices, and the free month when Play offers it. The paywall allow list also matches the owner's phones (any device an allow-listed account has used), and `/api/config` now applies the allow list (before, the flag read as off there for everyone).
