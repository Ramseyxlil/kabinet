# Configuration

Kabinet reads non-secret settings from environment variables (App Service and Function App settings in Azure, `docker-compose.yml` locally) and secrets from Key Vault. Nothing secret is read from the environment in production. No value in this repo belongs to a real deployment: real values live with whoever runs that deployment.

## Environment variables

### Web App and Function App

| Variable | Needed | What |
| --- | --- | --- |
| `NODE_ENV` | yes | `production` in Azure. Local dev fakes refuse to load when it is `production`. |
| `PORT` | no | API port, default 8080. |
| `PUBLIC_BASE_URL` | yes | Public address of the site and API, for links in emails and the app (for example `https://kabinet.example.org`). |
| `KEY_VAULT_URL` | yes | `https://<vault>.vault.azure.net/` |
| `SQL_SERVER`, `SQL_DATABASE` | yes | `<server>.database.windows.net` and the database name (default `kabinet`). Auth is the managed identity. |
| `STORAGE_ACCOUNT` | yes | Blob storage account name. |
| `OPENAI_ENDPOINT`, `OPENAI_DEPLOYMENT` | yes | Azure OpenAI endpoint and deployment (default `gpt-4.1-mini`). |
| `SPEECH_ENDPOINT`, `SPEECH_REGION`, `SPEECH_RESOURCE_ID` | yes | Azure AI Speech. |
| `ACS_ENDPOINT`, `ACS_EMAIL_SENDER` | yes | Communication Services endpoint and the one sender address (see [EMAIL_DOMAIN.md](EMAIL_DOMAIN.md)). |
| `EMAIL_REPLY_TO` | no | Reply-To on every email. Default abdulrafiu@izusoft.tech. |
| `OWNER_EMAIL` | no | Where approvals, alerts and the weekly report go. Default abdulrafiu@izusoft.tech. |
| `ENTRA_TENANT_ID`, `ENTRA_ADMIN_CLIENT_ID` | yes | Entra tenant and the app registration that protects Mission control. |
| `FUNCTIONS_BASE_URL` | yes (Web App) | `https://<function-app-host>`; the API calls agent triggers there with the `functions-key` secret. |
| `NOTIFICATION_HUB_NAME` | no | Default `kabinet`. |
| `OTP_SMS_ENABLED`, `SMS_ALERTS_ENABLED` | no | SMS stays off (`false`). |
| `PLAY_PACKAGE` | no | Default `com.stonfagames.kabinet`. |
| `PLAY_STORE_URL` | no | The Play listing, once it is live. |
| `GOOGLE_WIF_PROVIDER`, `GOOGLE_PLAY_SA` | for payments | Workload identity provider and the Play billing service account. See [PAYMENTS.md](PAYMENTS.md). |
| `RTDN_AUDIENCE`, `RTDN_PUSH_SA` | for payments | Audience and signer of the authenticated Pub/Sub push to `/api/play-rtdn`. |
| `AZURE_SUBSCRIPTION_ID`, `AZURE_RESOURCE_GROUP` | no | Lets the ops agent and Mission control read month-to-date cost. Cost is hidden when unset. |
| `MONTHLY_BUDGET_USD` | no | Budget the ops agent compares spend against. |
| `LOG_WORKSPACE_ID` | no | Log Analytics workspace the ops agent queries. |
| `APPLICATIONINSIGHTS_CONNECTION_STRING` | no | Telemetry. |
| `STATIC_ROOT` | no | Folder with `site/` and `admin/` to serve. Set by the deploy package. |
| `BRAND_CREDIT` | no | The public credit on the site, the app's About screen and the README. Default `Built by Stonfa Labs`. |
| `SOURCE_URL` | no | Link to the source code, shown on the site and in the app when set. |
| `GOOGLE_OAUTH_CLIENT_IDS` | no | Web OAuth client ids (comma separated) whose Google ID tokens the API accepts for "Continue with Google". Empty hides the button in the app. |
| `AZURE_CREDITS_END` | no | Function App setting: the date the Azure credits end (YYYY-MM-DD). PATCH warns weekly from 60 days before. Empty means no warning. |

### Local dev stack only

Set in `docker-compose.yml`. Refused or ignored in production.

| Variable | What |
| --- | --- |
| `KABINET_LOCAL=1` | Loads the fakes in `api/src/dev/local.ts`. |
| `SQL_USER`, `SQL_PASSWORD`, `SQL_PORT` | SQL login to the SQL Server container. Throws if `NODE_ENV=production`. |
| `GREENBOOK_BASE`, `NAFDAC_BASE` | Point the scrapers at the fake sources server. |
| `LOCAL_BLOB_DIR` | Folder for the file-based blob store. |
| `LOCAL_FUNCTIONS_KEY` | Function key shared by the API and the local Functions host. |
| `FIXTURE_PACKS_DIR` | Where the fake model finds the fixture pack photos. |
| `LOCAL_SQL_PASSWORD` | Overrides the local SA password. |
| `LOCAL_SQL_IMAGE`, `LOCAL_SQL_PLATFORM` | Database image and platform. Default SQL Server 2022 (amd64). On ARM Linux or Windows on ARM: `mcr.microsoft.com/azure-sql-edge:latest` and `linux/arm64`. |
| `LOCAL_FUNCTIONS_TARGET` | `functions-runner` (default, any CPU) or `functions` (the real Azure Functions host, amd64). |

### Build time

| Where | Variable | What |
| --- | --- | --- |
| Site (Astro, `site/astro.config.mjs`) | `SITE_BASE`, `BRAND_CREDIT`, `SOURCE_URL` | Canonical address, public credit, source link. |
| Android app | `--dart-define=API_BASE=https://<host>` | API address. The default `http://10.0.2.2:8080` is the local stack seen from the emulator. |

## Key Vault secrets

Created by [`infra/scripts/bootstrap-secrets.sh`](../infra/scripts/bootstrap-secrets.sh) (`KV`, `RG`, `REVIEWER_EMAIL`, `ADMIN_EMAILS`, `ADMIN_OIDS`). Existing secrets are never overwritten.

| Secret | What |
| --- | --- |
| `field-encryption-key` | AES-256-GCM key for health fields. |
| `otp-pepper`, `refresh-pepper` | Peppers for sign-in codes and refresh tokens. |
| `approval-signing-key` | Signs approval links. |
| `jwt-signing` (key, not secret) | RSA key that signs app tokens; it never leaves Key Vault. |
| `admin-emails`, `admin-oids` | Owner allow list for Mission control. |
| `config-snaps-per-day`, `config-daily-token-ceiling` | Tunable limits. |
| `reviewer-email`, `reviewer-otp-code`, `reviewer-phone` | Fixed login for Google Play app review. |
| `functions-key` | Key the API uses to call agent triggers. |
| `notification-hub-connection`, `fcm-v1-*` | Push. |
| `acs-email-sender` | Sender address. |
| `play-sa-key` | Fallback Play service account key (empty when workload identity federation is used). |
| `sms-partner-key`, `sms-sender` | SMS, unused while SMS is off. |
| `android-keystore-*` | Backup of the upload keystore. |

## GitHub repository settings (for maintainers who deploy)

Setup values are stored as secrets, not variables, so GitHub masks them in public logs. Workflows read them through `env:`, never inline in a script.

Repository **variable**: `SOURCE_URL` (the public source link, not secret).

Repository **secret**: `PUBLIC_BASE_URL` (the site build in the `api test` job needs it; forks get an empty value and build against localhost).

**Secrets** in the `production` environment only (pull requests from forks cannot read them): `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`, `AZURE_RG`, `KEY_VAULT_NAME`, `WEB_APP_NAME`, `FUNC_APP_NAME`, `FUNC_URL`, `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`, `ANDROID_KEY_ALIAS`, `GOOGLE_SERVICES_JSON`, `INFRA_PARAMETERS_JSON` (base64 of your `infra/main.parameters.json`).

`infra/main.parameters.json` is git-ignored. Start from [`infra/main.parameters.example.json`](../infra/main.parameters.example.json).
