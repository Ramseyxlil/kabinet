# Health apps declaration

Play Console > Policy > App content > Health apps.

## Health features (tick these)

- **Medication and treatment management**: checking medicine packs, medicine information from the leaflet, dose reminders, expiry reminders.
- **Health and safety alerts**: showing public NAFDAC recalls and alerts, and matching them to packs the user saved.
- **New in 1.1.0, also tick: Health and symptom tracking / personal health records**: the "How are you feeling?" diary, blood pressure and sugar log, and the doctor visit card made from the user's own records.
- **New in 1.1.0, also tick: Caregiving**: Family Care lets caregivers follow medicines for people who share with them.
- **New in 2.0.0, already covered by personal health records**: the health profile (lab results the user confirms, vaccines, export for a clinic). Kabinet does not interpret results. The vaccine schedule is off until the owner approves it.

Do not tick: clinical decision support, diagnosis, disease management, health research, physical activity, nutrition, sleep, mental health, reproductive health tracking, medical device features, or anything that connects to a medical device.

## Is your app a medical device?

**No.** Kabinet is not a medical device and does not diagnose, treat, cure, or prevent any medical condition. Kabinet is informational. It does not diagnose, treat, cure or prevent any disease, and it does not calculate doses. It has no regulatory clearance as a medical device in any country, and it does not claim any.

## What the app does and does not do (for the reviewer notes field)

Kabinet compares a medicine pack against public NAFDAC data (the Greenbook register and public alerts), reads the expiry date, and checks for a short list of clear clashes for the person taking it (the same ingredient in two active medicines, a stated allergy, and clear age or pregnancy statements written in the product's leaflet). The result is green, amber or red, with reasons. Red always tells the user to talk to a pharmacist or doctor today.

AI is used only to read text from photos, to reword the medicine's own leaflet into plain English or Nigerian Pidgin, and, in Ask Kabinet, to find and quote the passage of the leaflet that answers a question (a quote that is not word for word in the leaflet is dropped; with no source, the answer is "I could not find this in the leaflet. Ask your pharmacist."). Emergency words show a fixed "Go to a clinic or pharmacist now" card before any AI runs. The AI does not make safety decisions. Dose numbers are never written by the AI. Doses are shown only as exact quotes from the leaflet. Every AI-written text has a "Report this" button.

The disclaimer shown on the first screen, on every result, in the store listing and on the website: "Kabinet checks NAFDAC registration, alerts and the pack label. It doesn't diagnose and doesn't replace your pharmacist or doctor."

## Government or health organisation affiliation

**None.** Kabinet uses NAFDAC's public information but is not made by, endorsed by or connected to NAFDAC. The listing says so.

## Sensitive health data

Health details are optional, stored only after explicit in-app consent, encrypted field by field, never sold, never used for ads, and deletable at any time.
