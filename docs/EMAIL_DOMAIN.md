# Kabinet email on izusoft.tech

Every email Kabinet sends comes from one address, **`kabinet@izusoft.tech`**, display name "Kabinet", through Azure Communication Services (ACS) Email: sign-in codes, critical alert emails, approval emails, FYI and digest emails to the owner, account deletion and export emails, and broadcasts. Every email has **Reply-To `abdulrafiu@izusoft.tech`**, so replies reach the owner.

- The domain `izusoft.tech` is a customer-managed domain on the email service `email-<web-app>`, linked to `acs-<web-app>`. It is the only linked domain, so nothing can be sent from the Azure managed domain. The code also refuses an `azurecomm.net` sender (`api/src/lib/mailer.ts`).
- The sender is set in `infra/modules/comms.bicep`, written to Key Vault as `acs-email-sender`, and passed to the Web App and Function App as `ACS_EMAIL_SENDER`. Reply-To is `EMAIL_REPLY_TO`.
- izusoft.tech's own mailboxes are on Google Workspace (MX `smtp.google.com`).

## DNS records

| Purpose | Type | Host | Value | Status |
| --- | --- | --- | --- | --- |
| Domain ownership | TXT | `@` | `ms-domain-verification=<domain-verification-value>` | Verified |
| SPF | TXT | `@` | `v=spf1 include:spf.protection.outlook.com include:_spf.google.com -all` | Verified (see note) |
| DKIM 1 | CNAME | `selector1-azurecomm-prod-net._domainkey` | `selector1-azurecomm-prod-net._domainkey.azurecomm.net` | Verified |
| DKIM 2 | CNAME | `selector2-azurecomm-prod-net._domainkey` | `selector2-azurecomm-prod-net._domainkey.azurecomm.net` | Verified |
| DMARC | TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:abdulrafiu@izusoft.tech` | Add this |

**SPF note:** the live record is `v=spf1 include:spf.protection.outlook.com -all`, which is enough for Kabinet's mail. It does not list Google, so mail you send yourself from the izusoft.tech Google mailbox can fail SPF. Replace it with the value in the table (one SPF record only; keep `include:spf.protection.outlook.com` so the ACS verification stays valid).

**DMARC:** `p=none` only reports and never blocks. After a few weeks of clean reports, move to `p=quarantine`.

## Checking a delivered email

In Gmail open the message, then More (three dots) > Show original. The summary at the top should read `SPF: PASS`, `DKIM: 'PASS' with domain izusoft.tech` and `DMARC: 'PASS'`. `api/scripts/send-test-emails.ts` sends one example of each email type for this check.

Send limits: a new custom domain starts with low ACS limits (about 30 emails a minute and 100 an hour). Ask Microsoft support to raise them before a large broadcast.
