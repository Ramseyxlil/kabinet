# Kabinet

Kabinet is a free, open source medicine checker for Nigerian households. You snap a medicine pack. Kabinet reads it, checks the NAFDAC registration number against NAFDAC's Greenbook, checks NAFDAC recalls and alerts, reads the expiry date, and checks the medicine against the person who will take it. You get a green, amber or red verdict that lists every check. Kabinet then explains how to take the medicine in plain language, as text and a voice note, using only the medicine's own leaflet.

> **Kabinet is not a medical device.** It checks NAFDAC registration, NAFDAC alerts and the pack label. It doesn't diagnose, doesn't give doses of its own and doesn't replace your pharmacist or doctor.

Built by Stonfa Labs. Contact: abdulrafiu@izusoft.tech.

| Green verdict | Amber verdict | Red verdict |
| --- | --- | --- |
| <img src="docs/emulator-screenshots/01-verdict-green.png" width="220" alt="A green verdict listing each check that passed"> | <img src="docs/emulator-screenshots/03-verdict-amber.png" width="220" alt="An amber verdict saying what could not be confirmed"> | <img src="docs/emulator-screenshots/06-verdict-red.png" width="220" alt="A red verdict with the warning first and what to do now"> |

## How verdicts work

A verdict is decided by code and rules files only. The model reads photos, finds leaflet passages and words sentences. It never decides safety, never diagnoses and never writes a dose.

| Check | Source | Can make it |
| --- | --- | --- |
| NAFDAC number found and active | NAFDAC Greenbook, synced nightly | Green only if found and active; otherwise amber |
| NAFDAC recall or alert for this product or batch | NAFDAC alerts that a person (or strict auto-approve rules) approved | Red |
| Expiry date read and in date | The pack photo, confirmed by the user | Red if expired; amber if unread or unconfirmed |
| Duplicate ingredient in the person's cabinet (including packs other family members added) | Rules engine | Red or amber, as the rule says |
| Stated allergy, including drug classes | The person's health profile | Red or amber, as the rule says |
| Age limit or pregnancy warning clearly stated in the leaflet | The stored leaflet | Amber or red, with the leaflet quote |

Rules live in [`api/src/rules/`](api/src/rules/) as data. New or changed rules ship switched off until the owner approves them.

### The never-false-green rule

Green appears only when **every** check passed on data the user confirmed: the NAFDAC number is in the Greenbook and active, no approved NAFDAC alert matches, the expiry date was read and is in date, and no rule fired for that person. Anything unknown, unread or unconfirmed is amber, never green. If the NAFDAC number, batch or expiry was read with low confidence, the user confirms or corrects it, next to the photo crop, before any verdict.

Amber never says "fake". A red for authenticity comes only from an approved NAFDAC alert. Every red says what to do now and tells the person to talk to a pharmacist or doctor today.

## Architecture

```mermaid
flowchart LR
  subgraph Phone["Android app (Flutter)"]
    UI[Screens] --> Cache[(Encrypted local cache)]
    UI --> LN[Local reminders]
  end

  subgraph Azure["Azure"]
    WEB["App Service<br/>Fastify API /api/*<br/>website and Mission control"]
    FN["Function App<br/>Greenbook sync, alerts poll,<br/>agents, Play notifications"]
    SQL[(Azure SQL)]
    BLOB[(Blob storage)]
    KV[Key Vault]
    OAI[Azure OpenAI]
    SPEECH[Azure AI Speech]
    ACS[Communication Services email]
    NH[Notification Hubs]
    AI[Application Insights]
  end

  subgraph Google["Google (the only non-Azure pieces)"]
    FCM[Firebase Cloud Messaging]
    PLAY[Play Billing and notifications]
  end

  GB[(NAFDAC Greenbook)]
  NA[(NAFDAC alerts)]

  UI -->|HTTPS| WEB
  WEB --> SQL & BLOB & KV & OAI & SPEECH & ACS & NH
  FN --> SQL & BLOB & KV & OAI & NH
  FN -->|1 request a second| GB
  FN --> NA
  NH --> FCM --> UI
  PLAY -->|Pub/Sub push| FN
  WEB & FN --> AI
```

Services talk to each other with managed identities. There are no connection strings or keys in app settings or in this repo. Why each piece was chosen is in [docs/DECISIONS.md](docs/DECISIONS.md).

| Path | What |
| --- | --- |
| `api/` | Node 24, TypeScript, Fastify, Prisma on Azure SQL. Rules engine, snap pipeline, admin API, shared libraries |
| `functions/` | Azure Functions: scrapers, agents, Play notifications |
| `app/` | Flutter Android app |
| `admin/` | Mission control (React, Vite) |
| `site/` | Public website (pre-rendered, no trackers) |
| `infra/` | Bicep for every Azure resource |
| `dev/` | Local dev stack: Dockerfile, fake Greenbook and NAFDAC site |
| `docs/` | Decisions, configuration, payments, rules for pharmacist review |

## Run it locally (one command)

You need Docker. No Azure, Firebase or Google account.

```bash
docker compose up --build
```

| What | Where |
| --- | --- |
| Website and API | http://localhost:8080 |
| Mission control (signed in as the local owner) | http://localhost:5173/admin/ |
| Functions | http://localhost:7071 |
| Fake Greenbook and NAFDAC alerts | http://localhost:8090/health |

The stack uses SQL Server in a container, Azurite, a fake Greenbook and NAFDAC site built from the test fixtures, and fake model, speech, email, push and Play clients. Functions run in a small local runner (timers on their schedules, HTTP functions, in-memory durable orchestrations) that works on any CPU; set `LOCAL_FUNCTIONS_TARGET=functions` in `.env` to use the real Azure Functions host instead (x86, or Apple Silicon with Rosetta).

On ARM Linux or Windows on ARM, SQL Server 2022 cannot run under emulation. Copy `.env.example` to `.env` and uncomment the two `LOCAL_SQL_` lines to use the arm64 SQL image.

Check the whole stack end to end (sign-in, green, amber and unreadable packs, Mission control, the scrapers and the recall):

```bash
node dev/smoke.mjs
```

 Sign-in codes are printed in the `api` log (`docker compose logs api`). The fake model reads only the fixture pack photos in [`api/test/fixtures/packs/`](api/test/fixtures/packs/); any other photo is read as blank, so you type the fields in and the verdict is amber, as it should be.

To run the Android app against the local stack:

```bash
cd app
flutter run    # the default API_BASE is http://10.0.2.2:8080, the local stack as seen from the emulator
```

Tests without Docker:

```bash
pnpm install
pnpm -r test                  # API, Functions, admin typecheck, site
cd app && flutter test
```

## Configuration

Every setting is an environment variable or a Key Vault secret, listed in [docs/CONFIGURATION.md](docs/CONFIGURATION.md). The public credit on the website, the app's About screen and this README comes from one setting, `BRAND_CREDIT` (default "Built by Stonfa Labs").

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Issues labelled `good first issue` are a good start. Anything that touches verdicts, rules or health data is labelled `safety` and needs a second review.

Security problems: please report them privately, as described in [SECURITY.md](SECURITY.md).

## Licence

[AGPL-3.0](LICENSE). If you run a changed Kabinet as a service, you must share your changes under the same licence.
