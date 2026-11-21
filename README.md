# Kabinet

Kabinet is a medicine checker for Nigerian households. You snap a medicine pack. Kabinet reads it, checks the NAFDAC registration number against NAFDAC's Greenbook, checks NAFDAC recalls and alerts, reads the expiry date, and checks the medicine against the person who will take it. It returns a green, amber or red verdict with reasons. Then it explains how to take the medicine in English or Nigerian Pidgin, as text and a voice note, using only the medicine's own leaflet.

> Kabinet checks NAFDAC registration, alerts and the pack label. It doesn't diagnose and doesn't replace your pharmacist or doctor.

- Android app: Flutter, package `com.stonfagames.kabinet`
- Backend: Azure only (South Africa North)
- Live site: https://<web-app-host>

## Safety model

- Verdicts come from code, never from the model: Greenbook lookup, approved NAFDAC alerts, the parsed expiry date, and the rules engine in [`api/src/rules/`](api/src/rules/) (rules as data in `rules.v1.json`).
- The model (Azure OpenAI `gpt-4.1-mini`) does two jobs only: read fields from photos into strict JSON, and reword stored leaflet text into plain English or Pidgin.
- Dose numbers are never written by the model. The explanation prompt forbids numbers, and any sentence with a number or number word is removed. Doses are shown only as verbatim quotes from the stored leaflet.
- Amber never says "fake". Red for authenticity only comes from NAFDAC alerts that a human approved in admin.
- Every rule is marked `pending_pharmacist_review`. See [docs/RULES_FOR_PHARMACIST_REVIEW.md](docs/RULES_FOR_PHARMACIST_REVIEW.md).

## Architecture

```mermaid
flowchart LR
  subgraph Phone["Android app (Flutter)"]
    UI[Screens] --> Cache[(Encrypted local cache)]
    UI --> LN[Local notifications]
    WM[WorkManager, every 6h] --> LN
  end

  subgraph Azure["Azure, <resource-group>, South Africa North"]
    WEB["App Service B1<br/>Fastify API /api/*<br/>Site / and Admin /admin"]
    FN["Function App (Flex Consumption)<br/>greenbook-sync, greenbook-backfill<br/>alerts-poll, alert-match, purge-deleted"]
    SQL[(Azure SQL Basic)]
    BLOB[(Storage: pack-photos, doc-photos,<br/>voice, share-cards, leaflets)]
    KV[Key Vault<br/>secrets, JWT signing key,<br/>field encryption key]
    OAI[Azure OpenAI<br/>gpt-4.1-mini]
    SPEECH[Azure AI Speech<br/>en-NG voices]
    ACS[Communication Services<br/>Email OTP]
    AI[App Insights + Log Analytics]
  end

  NAFDAC1[(greenbook.nafdac.gov.ng)]
  NAFDAC2[(nafdac.gov.ng alerts)]
  ADMIN[Owner in browser<br/>Microsoft Entra sign-in]

  UI -->|HTTPS + JWT| WEB
  WM -->|/api/alerts/mine| WEB
  ADMIN --> WEB
  WEB --> SQL & BLOB & KV & OAI & SPEECH & ACS
  FN --> SQL & BLOB & KV & OAI
  FN -->|1 req/s| NAFDAC1
  FN -->|WordPress REST| NAFDAC2
  WEB & FN --> AI
```

All service-to-service access uses managed identities. There are no connection strings or keys in app settings.

## Repo layout

| Path | What |
| --- | --- |
| `infra/` | Bicep modules (`main.bicep`), parameters, Entra setup and secrets bootstrap scripts |
| `api/` | Node 24, TypeScript, Fastify, Prisma 7 on Azure SQL. Rules engine, snap pipeline, admin API. Also holds shared libraries used by `functions/` |
| `functions/` | Azure Functions timer jobs. Bundled with esbuild, imports shared code from `api/src/lib` |
| `site/` | Pre-rendered public site: landing, privacy, terms, delete account |
| `admin/` | React + Vite admin dashboard, Microsoft Entra sign-in (MSAL) |
| `app/` | Flutter Android app |
| `store-listing/` | Play Console listing text, graphics, screenshots and form answers |
| `docs/` | Decisions log, rules for pharmacist review |

## Run locally

Requirements: Node 24, pnpm 9, Flutter 3.50, JDK 17, Android SDK 36, Azure CLI signed in (`az login`).

```bash
pnpm install
pnpm --filter @kabinet/api generate   # Prisma client
pnpm --filter @kabinet/api test       # rules, parsers, snap pipeline
pnpm --filter @kabinet/functions test # scrapers and jobs
pnpm --filter @kabinet/site build
pnpm --filter @kabinet/admin build

# Run the API against Azure resources with your own az login.
# You need roles on the resources (Key Vault Secrets User, Storage Blob Data Contributor, and so on).
cd api
SQL_SERVER=<sql-server>.database.windows.net KEY_VAULT_URL=https://<key-vault>.vault.azure.net/ \
STORAGE_ACCOUNT=<storage-account> OPENAI_ENDPOINT=https://<openai>.openai.azure.com/ pnpm dev
```

App:

```bash
cd app
flutter test --exclude-tags golden      # widget and flow tests
flutter test --tags golden --update-goldens   # render every screen to test/goldens
flutter run --dart-define=API_BASE=https://<web-app-host>
```

## Deploy

CI/CD runs on GitHub Actions with OIDC federated credentials (no stored Azure secrets).

| Workflow | Does |
| --- | --- |
| `infra.yml` | Bicep what-if on pull requests. Deploy on manual dispatch (`mode: deploy`) |
| `api.yml` | Test, build site, admin and API, deploy to the Web App, smoke test `/api/health` |
| `functions.yml` | Test, bundle and deploy the Function App |
| `android.yml` | Analyze and test. On tags `v*`, build the signed AAB and APK and attach them to the GitHub Release |

First-time setup, in order:

1. `az group create -n <resource-group> -l southafricanorth`
2. `GITHUB_REPO=owner/kabinet WEB_APP_NAME=kabinet-<suffix> bash infra/scripts/setup-entra.sh` (SQL admin group, admin app registration, GitHub deploy identity)
3. Put the printed ids in `infra/main.parameters.json`, then `az deployment group create -g <resource-group> -f infra/main.bicep -p infra/main.parameters.json`
4. `KV=kv-kabinet-<suffix> ADMIN_EMAILS=abdulrafiu@izusoft.tech ADMIN_OIDS=<owner object id> bash infra/scripts/bootstrap-secrets.sh`
5. `cd api && SQL_SERVER=... WEB_APP_NAME=... WEB_APP_ID=... FUNC_APP_NAME=... FUNC_APP_ID=... npx tsx scripts/sql-bootstrap.ts` (contained database users for the managed identities, then migrations)
6. Deploy the budget: `az deployment group create -g <resource-group> -f infra/modules/budget.bicep -p amount=<USD> startDate=<YYYY-MM-01> contactEmails='["abdulrafiu@izusoft.tech"]'`
7. Push to `main`.

The Web App applies database migrations on startup (`prisma/migrations/*/migration.sql`). To add a migration, change `api/prisma/schema.prisma` and run `npx prisma migrate diff --from-schema <old> --to-schema prisma/schema.prisma --script > prisma/migrations/000N_name/migration.sql`.

## Where the secrets live

| Secret | Where |
| --- | --- |
| Field encryption key, OTP and refresh-token peppers | Key Vault `kv-<web-app>` |
| JWT signing key (RSA, never exported) | Key Vault key `jwt-signing` |
| Admin allow list (`admin-emails`, `admin-oids`) | Key Vault |
| Snap cap and daily token ceiling (`config-*`) | Key Vault, editable from admin |
| Play reviewer login (`reviewer-email`, `reviewer-otp-code`) | Key Vault |
| Android upload keystore (base64), alias and passwords | Key Vault (`android-*`) and GitHub Actions secrets (`ANDROID_*`). The `.jks` file is kept outside the repo |
| Azure deploy identity | GitHub Actions variables (client, tenant and subscription ids only; OIDC, no secret) |

Nothing secret is committed. `.gitignore` blocks keystores, `key.properties` and local settings.

## Data sources

- NAFDAC Greenbook: the public DataTables JSON endpoint behind `https://greenbook.nafdac.gov.ng/`, plus product detail pages and linked SmPC PDFs. Polite crawling: 1 request per second, clear User-Agent, retries with backoff, resumable checkpoints.
- NAFDAC alerts: the public WordPress REST API for the "Recalls and Safety Alerts" category. Every alert waits for human approval in admin before it affects anyone.
