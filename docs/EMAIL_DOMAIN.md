# Sending email from your own domain

Every email Kabinet sends comes from one address (the `ACS_EMAIL_SENDER` setting and the Key Vault secret `acs-email-sender`), display name "Kabinet", through Azure Communication Services (ACS) Email: sign-in codes, critical alert emails, approval emails, FYI and digest emails to the owner, account deletion and export emails, and broadcasts. Every email has the Reply-To from `EMAIL_REPLY_TO`, so replies reach a person.

- Link one customer-managed domain to your ACS email service and make it the only linked domain, so nothing can be sent from the Azure managed domain. The code also refuses an `azurecomm.net` sender (`api/src/lib/mailer.ts`).
- Azure gives you the exact DNS values in the portal (Email Communication Service > Provision domains > your domain > Verify).

## DNS records

| Purpose | Type | Host | Value |
| --- | --- | --- | --- |
| Domain ownership | TXT | `@` | `ms-domain-verification=<value from Azure>` |
| SPF | TXT | `@` | `v=spf1 include:spf.protection.outlook.com -all` (add your mailbox provider's include if the domain also sends ordinary mail) |
| DKIM | CNAME | `selector1-azurecomm-prod-net._domainkey` | `selector1-azurecomm-prod-net._domainkey.azurecomm.net` |
| DKIM | CNAME | `selector2-azurecomm-prod-net._domainkey` | `selector2-azurecomm-prod-net._domainkey.azurecomm.net` |
| DMARC | TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:<your address>` |

Keep a single SPF record, and keep `include:spf.protection.outlook.com` so the ACS verification stays valid. After a few weeks of clean DMARC reports, move the policy to `p=quarantine`.

## Checking a message

In Gmail open the message, then More (three dots) > Show original. The summary at the top should read `SPF: PASS`, `DKIM: 'PASS' with domain <your domain>` and `DMARC: 'PASS'`. `api/scripts/send-test-emails.ts` sends one example of each email type for this check.

New domains start with low ACS send limits (about 100 emails an hour). Ask Microsoft support to raise them before a large broadcast.
