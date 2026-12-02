# Monthly running cost estimate (v2.0)

These are estimates at Azure list prices in USD (December 2026), before any credits. Actual spend for this deployment is in the private operations repo and in Mission control (Settings, Budget and costs). The budget alert is set at $70 a month.

## Assumptions

- **An active household in a month:**
  - 6 medicine checks;
  - 2 Ask Kabinet questions;
  - 0.1 lab report pages read;
  - 0.2 pharmacy searches;
  - 2 emails;
  - about 30 reminders and pushes.
- **A check:**
  - Model reading: about 3,500 input and 400 output tokens on `gpt-4.1-mini`, at $0.40 and $1.60 per million.
  - Leaflet explanations: written once per product, then cached.
  - Voice notes: cached per product too.
- **An Ask Kabinet question:**
  - one embedding;
  - about 2,500 input and 300 output tokens;
  - three Content Safety records (question, answer and prompt shield), at $0.38 per 1,000.
- **PILOT:** the owner only. Plain questions use fixed patterns and no model; only unusual phrasings and broadcast drafts call the model.
- **Function App:** Flex Consumption with **no always-ready instances** (the default). One always-ready 2,048 MB instance would add about $21 a month (`alwaysReadyInstances` in `infra/modules/functions.bicep`).

## Table

| Service | Plan | Idle | 1,000 households | 10,000 households |
| --- | --- | ---: | ---: | ---: |
| App Service (API, site, Mission control) | B1, B2 at 10,000 | $13.14 | $13.14 | $26.28 |
| Azure SQL Database (data and leaflet vectors) | Basic, S0 at 10,000 | $4.90 | $4.90 | $15.00 |
| Azure Functions (scheduler, agents, alerts) | Flex Consumption, 0 always-ready | $1.30 | $2.00 | $4.00 |
| Storage (photos, Durable Functions state) | Standard LRS | $2.00 | $3.00 | $10.00 |
| Azure OpenAI: checks and explanations | gpt-4.1-mini, Global Standard | $0.50 | $15.20 | $152.00 |
| Azure OpenAI: Ask Kabinet and embeddings | gpt-4.1-mini, text-embedding-3-small | $0.05 | $3.00 | $30.00 |
| PILOT's model use | gpt-4.1-mini | $0.10 | $0.10 | $0.20 |
| Azure AI Content Safety | S0 | $0.00 | $2.30 | $23.00 |
| Azure AI Document Intelligence (lab reports) | S0, layout | $0.00 | $1.00 | $10.00 |
| Azure AI Speech (voice notes, diary) | F0, S0 from about 3,000 households | $0.00 | $0.00 | $15.00 |
| Azure AI Translator (string drafts, one-off) | S1 | $0.00 | $0.50 | $0.50 |
| Azure Maps (pharmacy finder) | Gen2 | $0.00 | $0.90 | $9.00 |
| Notification Hubs (push) | Free (500 devices), Basic above | $0.00 | $10.00 | $10.00 |
| Azure Web PubSub (Mission control live updates) | Free | $0.00 | $0.00 | $0.00 |
| Azure Communication Services (email) | Pay as you go | $0.01 | $0.50 | $5.00 |
| Application Insights and Log Analytics | Pay per GB, 5 GB free | $0.00 | $2.00 | $25.00 |
| Key Vault | Standard | $0.05 | $0.10 | $0.30 |
| **Total** | | **about $22** | **about $59** | **about $335** |

## Notes

- **The biggest variable cost is reading photos with the model** (about 2 US cents per active household per month). Explanation and voice caching keep the rest small.
- **Scaling steps:**
  - **Notification Hubs:** Free covers 500 devices. Move to Basic ($10, 200,000 devices) before that.
  - **Speech:** F0 covers 5 hours of speech to text and 0.5 million characters of text to speech a month. Move to S0 when the monthly quota runs out.
  - **Log Analytics:** the daily cap is 0.3 GB. Raise it to 1 GB a day at about 5,000 households so request records are not dropped.
  - **SQL and App Service:** move to S0 and B2 at about 5,000 to 10,000 households, when Mission control's response times or DTU use say so.
- **Agents cost almost nothing on their own:**
  - Most are rules on the scheduler. ECHO and KEEPER use no model.
  - LENS, KEEPER and FORGE run in GitHub Actions, which is free for a public repository.
  - Each agent has a monthly budget in its ID card; going over needs the owner.
- **What is not included:** Google Play's service fee on subscriptions, and the Google Cloud project used for push, Play notifications and Google Sign-In (free at these volumes).
