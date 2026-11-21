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
