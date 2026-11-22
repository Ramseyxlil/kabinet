# Payments: Family Care on Google Play

Family Care is free at launch (every family has the `launch_free` entitlement). Everything below is built and tested, and stays dark until the `paywall_family_care` flag is turned on in admin. Live selling waits for the organisation developer account.

## How it works

- One product, `family_care`, with two auto-renewing base plans: `monthly` and `yearly`. A one-month free trial offer for new families.
- Prices: Nigeria NGN 1,500 a month and NGN 15,000 a year. United Kingdom GBP 3.99 a month and GBP 39.90 a year. United States USD 4.99 a month and USD 49.90 a year. Other regions use Play's converted price. The app always shows Play's live price; product and base plan ids come from `/api/billing/plans` (admin: Money), never from the app.
- The subscription belongs to the family. The app sets `obfuscatedAccountId` to the family id. The API verifies every purchase with `purchases.subscriptionsv2.get`, checks the family id, acknowledges it, and grants `family_care` to the whole family (`api/src/services/billing.ts`).
- If two members pay at once, the first is kept; the second is revoked with a full refund through the Play Developer API and both are told in the app.
- If the payer cancels or leaves, the family stays covered until the period ends. Everyone sees "Family Care ends on [date]. Anyone can take over." and any member can subscribe.
- Everyone sees who pays and until when, never the payer's Google account or card.
- Real-time developer notifications (RTDN): Pub/Sub topic `projects/<google-project>/topics/play-billing`, authenticated push to the Azure Function `play-rtdn`. The function checks Google's signed token (issuer, audience, service account), then the API re-reads the purchase from Play. Handled: purchase, renewal, recovery, grace period, on hold, pause, cancel, expire, revoke, refund (voided purchases).
- Early families rule: when the paywall turns on, `launch_free` families keep Family Care forever (default) or get N days of grace, chosen in admin.
- Sponsor codes: admin creates a batch (sponsor name, seats, end date); codes are shown once as CSV; people redeem in the app. The app never shows or links to any payment outside Google Play.
- Promo codes and trials are created in Play Console and work through Play itself.

## Access from Azure to the Play Developer API

Preferred: workload identity federation. The Function and Web App managed identity gets an Entra token; Google STS exchanges it; the service account is impersonated. No key file exists. Set these app settings (Function App and Web App): `GOOGLE_WIF_PROVIDER`, `GOOGLE_PLAY_SA`, optional `GOOGLE_WIF_AZURE_AUDIENCE` (default `api://AzureADTokenExchange`), `RTDN_AUDIENCE`, `RTDN_PUSH_SA`, `PLAY_PACKAGE`.

Fallback, only if federation cannot be set up: a service account key stored as the Key Vault secret `play-sa-key`. Never in the repo.

## Status (22 November 2026)

Done in project `<google-project>` (number <google-project-number>): the four APIs, the service accounts `kabinet-play-billing` and `kabinet-rtdn-push`, the workload identity pool `azure` with provider `kabinet-azure` (limited to the Function App and Web App identities `<function-app-identity-object-id>` and `<web-app-identity-object-id>`), the topic `play-billing` and the authenticated push subscription `play-billing-to-azure`. In Play Console `kabinet-play-billing` has app access to Kabinet. The five settings are on both App Services and in `infra/main.bicep`.

Provider `kabinet-azure` settings that work (checked from the Function App on 22 November 2026):

- Issuer: `https://login.microsoftonline.com/<tenant-id>/v2.0`
- Allowed audience: `fb60f99c-7a34-4190-8149-302f77469936`
- The Azure token is still requested for `api://AzureADTokenExchange/.default`; its `aud` claim comes back as the id above and its `sub` is the identity's object id.

With these, the Function App exchanges its token at Google STS, impersonates `kabinet-play-billing` and calls the Play Developer API (read-only `monetization.subscriptions.list` for `com.stonfagames.kabinet` answered with success).

## Manual steps for Ramsey

### Google Cloud (project <google-project>)

1. Enable APIs: **Google Play Android Developer API**, **Cloud Pub/Sub API**, **IAM Service Account Credentials API**, **Security Token Service API**.
2. Create a service account `<play-billing-sa>@<google-project>.iam.gserviceaccount.com` (no keys).
3. Workload identity federation: IAM > Workload Identity Federation > create pool `azure` and an **OIDC provider** `kabinet-azure` with issuer `https://login.microsoftonline.com/<your Entra tenant id>/v2.0` and allowed audience `fb60f99c-7a34-4190-8149-302f77469936` (the `aud` of the managed identity token that Azure issues for `api://AzureADTokenExchange`; Azure sends v2.0 tokens, so the `https://sts.windows.net/...` issuer does not match). Attribute mapping: `google.subject = assertion.sub`. Add a condition so only the Kabinet managed identity can use it: `assertion.sub == "<object id of the Web App and Function App identity>"` (one provider condition per identity, or `in [...]`).
4. On the service account, grant **Workload Identity User** (`roles/iam.workloadIdentityUser`) to `principal://iam.googleapis.com/projects/<project number>/locations/global/workloadIdentityPools/azure/subject/<identity object id>` for each identity.
5. Pub/Sub: create topic `play-billing`. Grant **Pub/Sub Publisher** on the topic to `google-play-developer-notifications@system.gserviceaccount.com`.
6. Create a second service account `<rtdn-push-sa>@<google-project>.iam.gserviceaccount.com` for signing pushes. Create a **push subscription** on `play-billing` to `https://<function-app-host>/api/play-rtdn`, with **Enable authentication** using `kabinet-rtdn-push@...` and audience `https://<function-app-host>/api/play-rtdn`. Set the Function settings `RTDN_PUSH_SA` and `RTDN_AUDIENCE` to those two values.
7. Send me the project number, pool and provider names, so I can set `GOOGLE_WIF_PROVIDER` = `//iam.googleapis.com/projects/<number>/locations/global/workloadIdentityPools/azure/providers/kabinet-azure` and `GOOGLE_PLAY_SA` = `<play-billing-sa>@<google-project>.iam.gserviceaccount.com`. (Or set them yourself in the two App Services.)

### Play Console

1. Users and permissions: invite `<play-billing-sa>@<google-project>.iam.gserviceaccount.com` with app access to Kabinet and the permissions **View financial data**, **Manage orders and subscriptions**.
2. Monetize > Monetization setup > Real-time developer notifications: topic `projects/<google-project>/topics/play-billing`, notification content **Subscriptions, voided purchases and all one-time products**. Press **Send test notification** (the Function logs `handled: test`).
3. Monetize > Subscriptions: create product `family_care` with base plans `monthly` (1 month, auto-renewing) and `yearly` (1 year, auto-renewing). Set prices: NG 1,500 and 15,000; GB 3.99 and 39.90; US 4.99 and 49.90; other regions: use Play's converted price. Add an offer `trial` (free trial, 1 month, eligibility: new customer acquisition, never had this subscription).
4. Setup > License testing: add the Gmail accounts of testers, license response **RESPOND_NORMALLY**.
5. Payments profile: check that merchant payouts can be received for a Nigerian developer. As of this writing Google Play lists Nigeria among the countries where developers can sell (merchant account), with payouts in USD to a supported bank; confirm in the Payments profile, because live selling also waits for the organisation account.

## Testing with license testers

With testers set up and the flag `paywall_family_care` on for an allow list (admin > Feature flags), run on a test phone:

| Case | Expected |
|---|---|
| Buy monthly | Family covered, payer shown, entitlement `play_subscription` |
| Renewal (test subscriptions renew every 5 minutes) | End date moves forward |
| Cancel in Play | Covered until the end; "Family Care ends on [date]. Anyone can take over." |
| Grace period (test card "declined" then fix) | Still covered while in grace |
| On hold | Not covered; family told; recovery brings it back |
| Refund from Play Console | Access revoked |
| Restore purchases | Re-verified from Play |
| Two members pay at once | First kept, second refunded and revoked, both told |
| Payer leaves the family | Covered until the end of the period |
| Another member takes over | New payer shown |
| Sponsor code | Covered until the sponsor's date; second use refused |
| Promo code from Play Console | Works through Play, verified like any purchase |
| Paywall off | Everyone covered, no Subscribe button |
| Paywall on, early families forever | launch_free families stay covered |

The server side of every row is covered by automated tests in `api/test/care.integration.test.ts` with a fake Play client. The on-device rows need the steps above first.
