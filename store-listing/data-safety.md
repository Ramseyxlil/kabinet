# Data safety form answers

Play Console > Policy > App content > Data safety. These answers match the code in this repo as of version 1.1.0. The rows marked **New in 1.1.0** are the changes to make in Play Console before releasing 1.1.0.

## Overview questions

| Question | Answer |
| --- | --- |
| Does your app collect or share any of the required user data types? | **Yes** |
| Is all of the user data collected by your app encrypted in transit? | **Yes** (HTTPS only, TLS 1.2+; App Service `httpsOnly`) |
| Do you provide a way for users to request that their data is deleted? | **Yes**. In the app (Settings > Delete everything) and at <PUBLIC_BASE_URL>/delete-account |

## Data shared with third parties

**None.** (1.1.0: a family member sees only what another adult chose to share in the app; Play counts user-initiated sharing inside the app as not sharing.) All processing is by Microsoft Azure acting as our service provider, which Play does not count as sharing. Sharing a check card on WhatsApp is started by the user, so it is not sharing either.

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
| Health and fitness | Health info (**New in 1.1.0**, extends the row above) | Optional | App functionality | Also: G6PD status, genotype, diary notes, blood pressure and sugar readings, doses marked taken. Encrypted |
| Audio | Voice or sound recordings (**New in 1.1.0**) | Optional | App functionality | Spoken diary notes and voice commands. Sent to Azure Speech to turn into text, then discarded: tick **Processed ephemerally: Yes** |
| Financial info | Purchase history (**New in 1.1.0**) | Optional | App functionality, Account management | Family Care subscription state and end date from Google Play. No card details |
| Personal info | Name (**New in 1.1.0**, extends the row above) | Optional | App functionality | Names people use inside a family, and an emergency contact name |
| Personal info | Phone number (**New in 1.1.0**) | Optional | App functionality | Only an emergency contact's phone number, if the user adds one, for the one-tap call on the emergency card |
| Health and fitness | Health info (**New in 2.0.0**, extends the rows above) | Optional | App functionality | Also: lab results the user confirms and vaccines given. Encrypted. Questions to Ask Kabinet are processed and not stored: tick **Processed ephemerally: Yes** for them |
| Location | Approximate location (**New in 2.0.0**) | Optional | App functionality | Only when the user taps "Find a pharmacy": rounded to about 100 m, sent to Azure Maps for that search, never stored. Tick **Processed ephemerally: Yes** |
| App info and performance | Crash logs (**New in 2.0.0**) | Optional (sent automatically) | Analytics | One fixed code per launch that hits an unrecoverable error. No message, stack or screen content |
| Device or other IDs | Device or other IDs | Required | App functionality, Fraud prevention, security and compliance | A random ID created by the app (not the Android ID or advertising ID). Used for checks without an account and for daily limits |

## Data types NOT collected

Precise location, messages, contacts, calendar, music, files and docs, web browsing, installed apps, diagnostics from the device, advertising ID. (Approximate location and crash logs are collected from 2.0.0, as listed above.) (Phone number, purchase history and voice recordings are collected from 1.1.0, as listed above.)

Note: if SMS sign-in is turned on later (`OTP_SMS_ENABLED`), add **Personal info > Phone number** with the same answers as Email address.

## Security practices section

- Data is encrypted in transit: **Yes**
- You can request that data be deleted: **Yes**
- Committed to follow the Play Families Policy: **No** (the app is for adults 18+)
- Independent security review: **No**
