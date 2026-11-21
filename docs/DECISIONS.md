# Decisions

Each entry says what we chose and why. Newest entries go at the bottom of each section.

## Preflight (2026-11-21)

- Azure subscription: "<subscription-name>" (`<subscription-id>`), tenant `<tenant-id>`. Quota type is Sponsored, spending limit off.
- GitHub account: `Ramseyxlil`, token scopes include `repo` and `workflow`.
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
- **Reviewer login** uses `play-reviewer@example.com` (on the owner's own domain; no email is ever sent to it because the reviewer path skips sending) and a fixed code in Key Vault.

## Follow-up decisions (2026-11-21)

- **Contact details.** Every placeholder contact is now the owner's address on izusoft.tech: the site footer, privacy, terms and delete pages, the store listing, the support email, the budget alert contact, the scraper User-Agent and the paused-account screen. `example.com` remains only in test data (API integration test, app test harness and catalogue).
- **Early testing.** The site shows "Join early testing" as a mailto link with the subject "Kabinet early tester" while `PLAY_URL` in `site/src/content.mjs` is empty. Setting `PLAY_URL` swaps it for the Play link. The app's update buttons use `playStoreUrl` from `/api/config` and fall back to the Play listing URL for the package.
- **Alerts poll** moved from every 3 hours to hourly, asking NAFDAC only for posts with `modified_after` the last watermark. Alert matching also runs straight after an approval (through the agent trigger) instead of waiting for the nightly run.
- **Approvals** are signed with a Key Vault key, single use and expire after 72 hours. A link click alone decides nothing: the page signs in with Entra and posts the decision. When nobody answers, each agent applies its safe default (keep frozen, keep hidden, do not publish).
- **SMS** is built against ACS Messaging Connect with the sender "KABINET" but stays off (`SMS_ALERTS_ENABLED=false`) until the partner account and sender registration exist. Critical messages fall back to email while SMS is off.
- **Quiet hours** are 21:00 to 07:00 WAT for normal pushes. Deferred pushes are stored with their `nextAllowed` time and sent by the 07:00 WAT job (and the 15-minute ops run). Critical alerts ignore quiet hours.
- **Firebase config.** `google-services.json` holds the Firebase API key, so it stays out of the repo. Release builds write it from the `GOOGLE_SERVICES_JSON` GitHub secret; local builds read it from `app/android/app/` (ignored by git). Without it the app still builds, just without push.
- **Operator actions** need an admin email, Entra sign-in and a sign-in from the last 30 minutes (checked from the ID token's `auth_time`). The audit log is append-only, enforced by a database trigger, not only by the API.
