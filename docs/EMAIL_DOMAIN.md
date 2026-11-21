# Sending Kabinet email from izusoft.tech

Kabinet sends sign-in codes, approval emails, alerts and exports through Azure Communication Services (ACS) Email. Today it uses the Azure-managed sender `DoNotReply@<acs-resource-id>.azurecomm.net`, which has low hourly send limits.

The domain `izusoft.tech` has been added to the email service `email-<web-app>`. It is not verified yet. To verify it, add these DNS records at the DNS host for izusoft.tech:

| Purpose | Type | Name (host) | Value | TTL |
| --- | --- | --- | --- | --- |
| Domain ownership | TXT | `@` (izusoft.tech) | `ms-domain-verification=<domain-verification-value>` | 3600 |
| SPF | TXT | `@` (izusoft.tech) | `v=spf1 include:spf.protection.outlook.com -all` | 3600 |
| DKIM 1 | CNAME | `selector1-azurecomm-prod-net._domainkey` | `selector1-azurecomm-prod-net._domainkey.azurecomm.net` | 3600 |
| DKIM 2 | CNAME | `selector2-azurecomm-prod-net._domainkey` | `selector2-azurecomm-prod-net._domainkey.azurecomm.net` | 3600 |

**SPF warning:** a domain can have only one SPF record. If izusoft.tech already has one (for example `v=spf1 include:_spf.google.com ~all` for Google Workspace), do not add a second. Add `include:spf.protection.outlook.com` to the existing record instead, for example `v=spf1 include:_spf.google.com include:spf.protection.outlook.com ~all`.

## After the records are added

1. Azure portal > Email Communication Services > `email-<web-app>` > Provision domains > `izusoft.tech`. Press Verify for Domain, then SPF, then DKIM and DKIM2. Each can take up to an hour.
2. Communication Services > `acs-<web-app>` > Email > Domains > Connect domain > `izusoft.tech`.
3. Add a sender username `kabinet` (so mail comes from `kabinet@izusoft.tech`).
4. Set the app setting `ACS_EMAIL_SENDER=kabinet@izusoft.tech` on the Web App `<web-app>` and the Function App `func-<web-app>` (or set `ACS_EMAIL_SENDER` in `infra/main.bicep` and redeploy).
5. Ask Microsoft support to raise the send limits for the custom domain if you expect more than about 100 emails an hour.
