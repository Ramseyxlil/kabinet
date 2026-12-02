# Kabinet v2.0 information architecture

This is the map of the v2.0 app: the tabs, every flow and every screen, what each screen shows, where it leads and what it needs (nothing, the phone, or an account). It is written before the rebuild and kept up to date with it. Features that arrive in Phase 3 (Ask Kabinet, health profile, immunisation, home products, WHO alerts, pharmacy finder) have their place here so the structure does not change again.

## Principles that shape the structure

- **Calm.** Nothing happens that the user did not ask for: no camera, permission prompt, sound or popup at launch. Launch lands on Today, or on the screen a notification asked for, with Back going to Today.
- **Snap is the only door to the camera.** The centre button opens it; nothing else does, including at launch.
- **No sign-up wall.** Everything that works on one phone works without an account. An account is asked for only at the moment it is needed, with one sentence saying why.
- **Safety first on every verdict.** Green only when every check passed on confirmed data; amber says what could not be confirmed and what to do; red puts the warning first. Verdicts come from code and rules, never from the model.
- **Light theme by default**, doodles everywhere (small on red screens), five languages, TalkBack and 200% text.

## Tabs

| Tab | Purpose | Badge |
| --- | --- | --- |
| Today | What needs doing now: doses, alerts, refills, family | None |
| Cabinet | Every pack and home product, by person | Recalled count |
| Snap (centre) | Check a medicine or read a document | None |
| Family | People, their status today, invites, emergency cards | Missed doses |
| Me | Account, health profile, settings, help, privacy | None |

Alerts are no longer a tab. A matching recall is the first card on Today and a "Recalled" filter in Cabinet; the full alert lists (For you, All NAFDAC, WHO) open from the bell on Today's header.

## Accounts: guest, then account

| Works without an account (stored on the phone) | Needs an account (asked at that moment) |
| --- | --- |
| Snap, verdicts, voice notes, leaflet | Sync across phones and backup |
| Ask Kabinet | Family Care (people on other phones) |
| Alerts (For you is matched on the phone) | Health profile on the server, sharing, export as PDF or FHIR |
| Cabinet, reminders, diary on this phone | Payment (Family Care subscription) |
| People in the household on this phone | Live support with ticket history |

The prompt is one sheet: a sentence saying why ("To use Family Care, the people you care for need to see the same cabinet. That needs an account."), then **Continue with Google** (Android Credential Manager; the API verifies the Google ID token) or **Use my email** (6-digit code), and **Not now**. When a guest signs up, everything on the phone (people, packs, reminders, dose history, diary, preferences) moves into the account in one request; nothing is deleted on the phone until the server confirms. The same request is safe to repeat.

## Flows

### Welcome (first run only)

1. **Language**: English, Pidgin, Yoruba, Hausa, Igbo, each in its own language, with a sample sentence read aloud on tap. No other choice on this screen.
2. **What Kabinet does**: one doodle, three short lines (check a medicine, get reminders, hear about recalls). Continue.
3. **Your privacy**: one paragraph and a link to the full policy. Start.

Then Today. No permission prompts and no sign-up during welcome. Camera permission is asked when Snap is first tapped; notification permission when reminders are first set, after a screen that explains why.

### Snap

```
Snap button
  -> mode chips: Medicine (default) | Prescription | Lab result | Discharge sheet
  -> camera: front photo -> review (Use this photo / Retake)
  -> camera: side photo with the NAFDAC number -> review (or "Skip, the front shows everything")
     (also from the camera: Choose from gallery, Type the NAFDAC number)
  -> reading (progress, never longer than the network allows; offline keeps the snap queued)
  -> Confirm what we read: each field (name, NAFDAC number, batch, expiry, strength) with the
     photo crop beside it; low-confidence fields highlighted and must be confirmed or corrected
     before any verdict
  -> Who is it for: people chips, "Just checking"
  -> Verdict (green, amber or red, see below)
  -> How to take it (leaflet quotes, voice note) -> Add to cabinet (times, reminders) -> Saved
```

Prescription, lab result and discharge sheet modes use the same camera and confirm screens and end in the right place (the person's medicines, the health timeline, discharge ticking).

### Verdicts

| Verdict | Shows | Actions |
| --- | --- | --- |
| Green | "Registered and in date" and every check that passed, each with a tick (Greenbook found and active, no NAFDAC alert, expiry read and in date, no rule fired for this person) | How to take it, Add to cabinet |
| Amber | Exactly what could not be confirmed (for example "We could not read the expiry date") and what to do ("Check the date on the pack, or ask your pharmacist") | Retake, Type it, Ask a pharmacist (pharmacy finder), Add anyway |
| Red | The warning first, in large text; then what to do now; the NAFDAC alert with its date and number; "Talk to a pharmacist or doctor today"; doodle small | Call, Find a pharmacy, Draft a report to NAFDAC, Remove from cabinet |

Amber never says fake. Red authenticity comes only from an approved NAFDAC alert.

### Notification taps

Any tap closes what is open, selects Today, then opens the screen the notification is about (dose, check-in, expiry, alert, family person, digest, sweep). Back returns to Today. Taken and Snooze on a dose reminder work without opening the app.

### Account prompts

Triggered only by: Sync or Backup in Me, Family Care, Health profile on the server (sharing or export), Payment, and support history. Each shows the one sheet above. "Not now" returns to where the user was, with their input kept.

## Screens

Need: **none** (works offline and without an account), **phone** (stored on this phone), **account**.

### Today

| Screen | Shows | Leads to | Need |
| --- | --- | --- | --- |
| Today | Greeting; recall card when an alert matches a pack; next doses with Taken and Snooze; "Continue your snap" (only after Android closed the app mid-snap); family status; refill and expiry cards; vaccines due (Phase 3); Ask Kabinet button | Dose, Alert detail, Pack detail, Family person, Ask Kabinet, Alerts (bell) | none |
| Dose | The pack, the time, the leaflet's dose quote, Taken, Snooze 30 min, Missed | Pack detail | phone |
| Check-in (day 3) | "Are they getting better?" with three answers; worse leads to the fixed red card | Diary | phone |
| Expiry reminder | Pack, expiry date, what to do | Pack detail, Monthly sweep | phone |
| Alerts | Tabs For you, All NAFDAC, WHO (Phase 3); filters for medicines, food, infant formula, cosmetics, herbal | Alert detail | none |
| Alert detail | Title, product, batches, date, source and number, what to do, matched packs | Pack detail, Draft NAFDAC report | none |
| Ask Kabinet (Phase 3) | Chat and voice, answers only from stored leaflets and help docs with the quote and section | Leaflet, Pharmacy finder | none |
| Emergency card | Fixed text "Go to a clinic or pharmacist now" and a call button | Phone dialler | none |

### Cabinet

| Screen | Shows | Leads to | Need |
| --- | --- | --- | --- |
| Cabinet | Person chips and "Home products"; filters Active, Finished, Expired, Recalled; search; lazy list | Pack detail, Home product | phone |
| Pack detail | Verdict and its checks, course progress, reminders, diary, leaflet and voice note, Mark finished, Remove | Edit reminders, Diary, Leaflet, Doctor card | phone |
| Edit reminders | Times, expiry reminder, day-3 check-in | Pack detail | phone |
| Diary | Entries by date, text or voice (the recording is not kept) | Emergency card on red-flag words | phone |
| Leaflet | Stored leaflet text by section, voice note | Ask Kabinet | none |
| Monthly sweep | Expired, finished and recalled packs with Remove and disposal text | Pack detail | phone |
| Home product (Phase 3) | Food, formula, cosmetic or herbal product and its alerts | Alert detail | phone |

### Snap

| Screen | Shows | Leads to | Need |
| --- | --- | --- | --- |
| Camera | Mode chips, step (1/2, 2/2), frame, shutter, gallery, type the number | Photo review | none |
| Photo review | The photo, Use this photo, Retake | Camera, Reading | none |
| Type the NAFDAC number | One field with the format shown | Confirm | none |
| Reading | Progress; offline: "We will check this when you are back online" | Confirm | none |
| Confirm what we read | Each field with its photo crop; low-confidence fields highlighted | Who is it for | none |
| Who is it for | People chips and Just checking | Verdict | none |
| Verdict | See Verdicts | How to take it, Add to cabinet, Draft NAFDAC report | none |
| How to take it | Leaflet dose quotes only, voice note | Add to cabinet | none |
| Add to cabinet | Times from the leaflet, reminders, expiry reminder, check-in | Why reminders (first time), Saved | phone |
| Why reminders | Why notifications are needed, then the system prompt once | Saved | phone |
| Draft NAFDAC report | Prefilled report text to copy or share; nothing is sent by Kabinet | Share sheet | none |

### Family

| Screen | Shows | Leads to | Need |
| --- | --- | --- | --- |
| Family | People with roles and today's status, missed dose chain, invites | Person, Invite, Emergency card | phone (household); account (Family Care) |
| Person | Their cabinet, today's doses, health details (consent first), emergency card | Pack detail, Health details | phone |
| Add or edit person | Name, age group, pregnancy and breastfeeding, allergies (including classes), conditions | Person | phone |
| Invite | Link to share (7 days, one use) | Share sheet | account |
| Join family | The family, the inviter, Accept or Decline | Family | account |
| Emergency card | Name, conditions, allergies, medicines, contact | Share | phone |

### Me

| Screen | Shows | Leads to | Need |
| --- | --- | --- | --- |
| Me | Account or "Save your cabinet to an account", health profile, settings, help, privacy, about | Each below | none |
| Account | Sign in or out, email, Google, sync status, delete account | Sign-in sheet | account |
| Health profile (Phase 3) | Timeline of conditions, allergies, medicines, immunisations, BP, sugar, weight, visits, labs, documents | Item, Export | phone; account to share or export |
| Theme | Light (default), Dark, High contrast | | none |
| App icon | Classic, Doodle, Night | | none |
| Language | The five languages; safety text not yet reviewed shows English beside it | | none |
| Voice-first | Reads screens aloud, mic for common actions; silent while TalkBack is on | | none |
| Notifications | Reminders on or off, quiet hours, lock screen names, channels | System settings | phone |
| Help and live support | Help articles, chat with support (Phase 4) | | none; account for history |
| Privacy | What is stored and where, consent, Export my data, Delete my data | | phone or account |
| About | Version, BRAND_CREDIT, open source link, licences, contact abdulrafiu@izusoft.tech | | none |

### Full-screen states (any time)

Maintenance, Please update, Account paused, Storage error (retry, then sign in again), Offline banner. None of them deletes anything on the phone.

## Where v1.1 screens go

| v1.1 | v2.0 |
| --- | --- |
| Alerts tab | Today recall card, Cabinet "Recalled" filter, Alerts from the bell |
| Settings (gear on Today) | Me tab |
| Permissions screen in onboarding | Removed; camera asked on first Snap, notifications on first reminder |
| First snap screen in onboarding | Removed; Today shows "Snap a medicine" when the cabinet is empty |
| Sign in screen at "Add to cabinet" | Only when an account is needed; guests save to the phone |
| Appearance, Features | Me > Theme, App icon, and per-feature switches under Me > Settings |
| Doctor card, Readings, Fasting, Discharge | Pack detail, Person and Health profile |

## Accessibility

- Every control has a TalkBack label; decorative doodles are hidden from TalkBack.
- Every screen works at 200% text without clipping or sideways scrolling.
- Contrast AA in Light and Dark, AAA in High contrast; verdict colours are never the only signal (icon and words too).
- Voice-first mode reads titles, verdicts and reminders and accepts a fixed set of spoken commands.
- Yoruba, Hausa and Igbo strings start as Azure Translator drafts in the Mission control review queue. Safety text (red cards, emergency card) in a language ships only after review; until then that language shows the English safety text beside it.
