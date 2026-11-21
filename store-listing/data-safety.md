# Data safety form answers

Play Console > Policy > App content > Data safety. These answers match the code in this repo as of version 1.0.0.

## Overview questions

| Question | Answer |
| --- | --- |
| Does your app collect or share any of the required user data types? | **Yes** |
| Is all of the user data collected by your app encrypted in transit? | **Yes** (HTTPS only, TLS 1.2+; App Service `httpsOnly`) |
| Do you provide a way for users to request that their data is deleted? | **Yes**. In the app (Settings > Delete everything) and at https://<web-app-host>/delete-account |

## Data shared with third parties

**None.** All processing is by Microsoft Azure acting as our service provider, which Play does not count as sharing. Sharing a check card on WhatsApp is started by the user, so it is not sharing either.

## Data collected

For every type below: **Collected: Yes. Shared: No. Processed ephemerally: No. Encrypted in transit: Yes.**

| Category | Data type | Required or optional | Purposes | Notes |
| --- | --- | --- | --- | --- |
| Personal info | Email address | Optional (needed only to save a cabinet, set reminders or add family) | App functionality, Account management | Stored encrypted, plus a keyed hash for lookup. Used for sign-in codes |
| Personal info | Name | Optional | App functionality | Names or nicknames the user gives the people in their household |
| Health and fitness | Health info | Optional | App functionality | Age group, sex, weight, pregnancy or breastfeeding, allergies, conditions. Only after explicit consent. Encrypted field by field with a Key Vault key |
| Photos and videos | Photos | Optional (the user can type the NAFDAC number instead) | App functionality | Pack photos, and optional prescription or hospital note photos. Deleted after 90 days |
| App activity | App interactions | Optional | Analytics, App functionality | Events such as dose taken, check-in answered, card shared, app opened. Sent only to our own API |
| App activity | Other user-generated content | Optional | App functionality | Medicines saved to the cabinet, reminder times, "Report this" feedback, NAFDAC report drafts |
| Device or other IDs | Device or other IDs | Required | App functionality, Fraud prevention, security and compliance | A random ID created by the app (not the Android ID or advertising ID). Used for checks without an account and for daily limits |

## Data types NOT collected

Location (approximate or precise), phone number (SMS sign-in is not live in 1.0.0), financial info, messages, contacts, calendar, audio recordings, music, files and docs, web browsing, installed apps, crash logs, diagnostics from the device, advertising ID.

Note: if SMS sign-in is turned on later (`OTP_SMS_ENABLED`), add **Personal info > Phone number** with the same answers as Email address.

## Security practices section

- Data is encrypted in transit: **Yes**
- You can request that data be deleted: **Yes**
- Committed to follow the Play Families Policy: **No** (the app is for adults 18+)
- Independent security review: **No**
