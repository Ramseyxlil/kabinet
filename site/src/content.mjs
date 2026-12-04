// Page content for the public site. Plain language, short sentences.
/** Google Play listing URL. Empty until the listing is live; the site then shows "Join early testing". */
export const PLAY_URL = "";

export const SITE = {
  name: "Kabinet",
  owner: "Abdulrafiu Izuafa",
  /** Public credit (BRAND_CREDIT at build time). */
  credit: process.env.BRAND_CREDIT || "Built by Stonfa Labs",
  /** Source code link (SOURCE_URL at build time); hidden when empty. */
  source: process.env.SOURCE_URL ?? "",
  developer: "Stonfa Games",
  contact: "abdulrafiu@izusoft.tech",
  effectiveDate: "9 December 2026",
  disclaimer: "Kabinet checks NAFDAC registration, alerts and the pack label. It doesn't diagnose and doesn't replace your pharmacist or doctor.",
};

export const privacy = () => `
<article class="wrap prose">
<h1>Privacy policy</h1>
<p class="meta">Effective date: ${SITE.effectiveDate}</p>
<p>This policy explains what Kabinet collects, why, and what you can do about it. It is written for the Nigeria Data Protection Act 2023 (NDPA) and Google Play's User Data policy.</p>

<h2>Who we are</h2>
<p>The data controller is <strong>${SITE.owner}</strong>, who publishes Kabinet on Google Play as ${SITE.developer}. Contact: <a href="mailto:${SITE.contact}">${SITE.contact}</a>.</p>

<h2>What we collect</h2>
<ul>
<li><strong>Nothing, if you do not sign up.</strong> You can check medicines, keep a cabinet and get reminders without an account. Then your people, packs and reminders stay on your phone, and a check sends the pack and, if you chose someone, that person's age group, allergies and other medicines, for that check only. We do not keep them.</li>
<li><strong>Your sign-in identifier.</strong> Your email address, or the email of the Google account you sign in with (we receive only your verified email from Google). We store it encrypted, plus a keyed hash so we can find your account.</li>
<li><strong>Household and person profiles.</strong> The names you give the people you care for (for example "Mama" or "Tobi").</li>
<li><strong>Health details.</strong> For each person, if you choose to add them: age group, sex, weight, whether they are pregnant or breastfeeding, allergies and conditions, G6PD status, genotype and an emergency contact. These are sensitive personal data. We only store them after you give explicit consent in the app.</li>
<li><strong>Diary notes.</strong> If you use "How are you feeling?", the note you type or speak, the date and which medicine it is about. Spoken notes are turned into text and the recording is not kept.</li>
<li><strong>Blood pressure and sugar readings.</strong> If you log them: the numbers, the date and time.</li>
<li><strong>Lab results and vaccines.</strong> If you add them to a health profile: the values you confirm from a lab report (name, value, unit, reference range and date), and vaccines given with the date and, if you add it, the place. Kabinet stores what you confirm and never interprets a result. These are sensitive personal data, stored only after your consent, encrypted.</li>
<li><strong>Questions to Ask Kabinet.</strong> The question is checked and answered, then discarded. We keep only that a question was asked, not its text.</li>
<li><strong>Your approximate location, only when you ask for the nearest pharmacy.</strong> Rounded to about 100 metres and used for that search only. We never store it.</li>
<li><strong>Doses taken.</strong> When you mark a dose taken, missed or snoozed, and who marked it.</li>
<li><strong>Family Care.</strong> If you join or start a family: the family name, the names people use in it, each person's role, what each adult chose to share, and missed dose alert settings.</li>
<li><strong>Subscriptions.</strong> If you pay for Family Care through Google Play: the purchase token Google gives us (stored encrypted), the plan, its state and its end date. Google handles the payment; we never see your card or your Google account.</li>
<li><strong>Feedback.</strong> Messages you send us from Settings, and the error code shown on screen if there was one.</li>
<li><strong>Photos.</strong> Photos of medicine packs you snap. If you choose to snap a prescription, hospital note or lab result, that photo too.</li>
<li><strong>Medicines and reminders.</strong> The packs you save to your cabinet, what we read from them, their verdicts, and the reminder times you set.</li>
<li><strong>Usage events.</strong> Simple events such as "dose taken", "check-in answered", "shared a card" and "app opened". These go only to our own server. We use no third-party analytics or advertising tools.</li>
<li><strong>Device ID.</strong> A random ID created by the app, so a first check works without an account and so we can apply daily limits.</li>
<li><strong>Technical logs.</strong> Request logs and error reports, kept for 30 days. If the app hits an error it cannot recover from, it sends one code, with no message or screen content.</li>
</ul>

<h2>Why we collect it</h2>
<ul>
<li>To check a medicine against NAFDAC's register and alerts, its expiry date, and the person who will take it.</li>
<li>To explain how to take a medicine, using its leaflet, as text and a voice note.</li>
<li>To schedule reminders and check-ins, and to tell you if NAFDAC issues an alert for a pack in your cabinet.</li>
<li>To keep the service safe and working: preventing abuse, fixing errors, and counting how the app is used.</li>
<li>For Family Care: to show the people you look after what each of them chose to share with that family, and to send missed dose alerts that the person agreed to.</li>
<li>To find refills, clashes, red flag words and readings past a threshold, using fixed reviewed rules, never AI.</li>
<li>To make a doctor visit card you can share as a PDF or, if you choose, as a read-only clinic link that ends after 24 hours.</li>
</ul>
<p>We do not sell your data. We do not use it for advertising. We do not use your photos or health details to train AI models.</p>

<h2>Legal basis</h2>
<ul>
<li><strong>Health details and document photos:</strong> your explicit consent, given on the consent screen in the app. You can withdraw it at any time in Settings. You can still check medicines without giving it.</li>
<li><strong>Account, cabinet and reminders:</strong> to provide the service you asked for.</li>
<li><strong>Security logs and abuse limits:</strong> our legitimate interest in keeping the service safe.</li>
</ul>

<h2>How the AI features work</h2>
<p>Kabinet uses Azure OpenAI, run by Microsoft, for two jobs only: reading the text on photos you take, and rewording the medicine's leaflet into plain English or Pidgin. The AI does not decide whether a medicine is safe. Verdicts come from fixed rules, NAFDAC data and the expiry date. Dose numbers are never written by the AI. They are shown only as exact quotes from the leaflet. Every AI-written text in the app has a "Report this" button.</p>

<h2>Who processes your data</h2>
<p>All our servers run on <strong>Microsoft Azure</strong>, which processes data for us under contract.</p>
<ul>
<li>Database, photo storage, encryption keys, voice notes and the app server: Azure region <strong>South Africa North</strong> (Johannesburg).</li>
<li>Azure OpenAI: the service is set up in South Africa North with a "Global" deployment. Microsoft may process a request in another Azure region to answer it. Microsoft does not use this data to train its models.</li>
<li>Emails (sign-in codes, alerts and account messages): Azure Communication Services, with data location <strong>Africa</strong>. They come from kabinet@izusoft.tech; replies go to ${SITE.contact}.</li>
<li>Azure AI Content Safety (South Africa North) checks Ask Kabinet questions and answers for harmful content. Azure AI Document Intelligence (South Africa North) reads lab reports you photograph. Azure Maps (West Europe) and OpenStreetMap's public Overpass servers receive only a search for pharmacies and your location rounded to about 100 metres when you ask for the nearest pharmacy. They receive no health data, no account and nothing that identifies your phone, and the location is not stored.</li>
<li>If you choose "Continue with Google", Google confirms your email address to us. We receive nothing else from your Google account.</li>
<li>Google Play processes Family Care payments. We receive only the subscription state from Google's Play Developer API and real-time notifications, through Google Cloud Pub/Sub. Push notifications are delivered by Firebase Cloud Messaging, through Azure Notification Hubs in the UK West region, which holds only your phone's push address. Push and lock screen text never names a medicine or a person.</li>
</ul>
<p>Some of these locations are outside Nigeria. We rely on Microsoft's contractual safeguards for these transfers, as the NDPA allows.</p>
<p>When you choose to share a card on WhatsApp, or open NAFDAC's reporting page, that information goes to WhatsApp or NAFDAC under their own policies. The share card shows only the product name, the verdict, the expiry date and a link. It never shows a person's name or health details.</p>
<h2>Family Care and sharing</h2>
<ul>
<li>Nothing is shared with a family by default. Each adult chooses, item by item, what the family's caregivers can see: cabinet, doses taken, alerts, diary, health details, and blood pressure and sugar. You can change this at any time, and leaving a family ends access at once.</li>
<li>Children and other dependants without a phone are managed by the family's owner and caregivers. A dependant can later take over their own profile.</li>
<li>Lab results are private even when you share health details: each result is shown to the family's caregivers only if you share that result, and you can stop at any time. Documents and where a vaccine was given are never shown to caregivers.</li>
<li>Your Google account and payment details are never shown to the family. The family sees only who pays and until when.</li>
<li><strong>Clinic view.</strong> A clinic QR code opens a read-only copy of the doctor visit card for 24 hours, without a login. You can stop it at any time. It is off unless you create one.</li>
</ul>

<h2>How long we keep it</h2>
<ul>
<li>Account, people, cabinet and reminders: until you delete them or your account.</li>
<li>Pack and document photos: deleted automatically after 90 days.</li>
<li>Diary notes, readings and dose records: until you delete them, the person or your account.</li>
<li>Clinic links: they stop working after 24 hours or when you stop them.</li>
<li>Subscription records: as long as the law requires for payment records, without health data.</li>
<li>Records of checks made without an account: 12 months.</li>
<li>Sign-in codes: deleted after one day.</li>
<li>Technical logs: 30 days.</li>
<li>Database backups: 7 days. Deleted data leaves the backups within that time.</li>
</ul>

<h2>Security</h2>
<ul>
<li>All traffic is encrypted in transit (HTTPS, TLS 1.2 or newer).</li>
<li>All stored data is encrypted at rest by Azure.</li>
<li>Health details and sign-in identifiers are also encrypted field by field with a key held in Azure Key Vault.</li>
<li>Our services sign in to each other with managed identities. There are no shared passwords in our code.</li>
<li>The admin dashboard needs Microsoft sign-in with two-step verification. Support staff cannot see health data, and a pharmacist reviewer sees only the rules. Viewing health data or a pack photo needs a written reason and is logged.</li>
<li>On your phone, the cached cabinet is stored encrypted.</li>
</ul>

<h2>Your rights</h2>
<p>Under the NDPA you can:</p>
<ul>
<li><strong>Access and export</strong> your data: Settings, then "Export my data".</li>
<li><strong>Correct</strong> it: edit any person or pack in the app.</li>
<li><strong>Delete</strong> it: Settings, then "Delete everything", or use our <a href="/delete-account">delete account page</a>. We remove it from the app at once and erase it fully within 24 hours.</li>
<li><strong>Withdraw consent</strong> for health details: Settings, then "Consent and what we store".</li>
<li><strong>Object</strong> to processing, or ask us to limit it, by writing to <a href="mailto:${SITE.contact}">${SITE.contact}</a>.</li>
<li><strong>Complain</strong> to the Nigeria Data Protection Commission (NDPC) if you think we have not handled your data properly.</li>
</ul>
<p>We answer requests within 30 days.</p>

<h2>Automated helpers</h2>
<p>Kabinet's operations are run with automated helpers (for example, one triages NAFDAC alerts and one answers support messages from our help pages). They act only within fixed rules: they cannot change their own permissions, every action they take is logged, and anything that affects safety rules, releases, permanent bans, legal requests or spending over budget needs a person's approval. They never decide whether a medicine is safe and never see health details unless the owner types a reason, which is logged.</p>

<h2>Children</h2>
<p>Kabinet is for adults aged 18 and over. Children do not create accounts. A parent or guardian may add a child as a person in their household, and only the parent or guardian enters that child's details.</p>

<h2>Changes</h2>
<p>If we change this policy, we will update the date above and tell you in the app before the change takes effect when it affects how we use your data.</p>

<h2>Contact</h2>
<p>${SITE.owner}, Kabinet. Email: <a href="mailto:${SITE.contact}">${SITE.contact}</a>.</p>
</article>`;

export const terms = () => `
<article class="wrap prose">
<h1>Terms of use</h1>
<p class="meta">Effective date: ${SITE.effectiveDate}</p>
<p>These terms are between you and ${SITE.owner}, who publishes Kabinet as ${SITE.developer}. By using Kabinet you agree to them.</p>

<h2>Medical disclaimer</h2>
<p class="callout"><strong>${SITE.disclaimer}</strong></p>
<ul>
<li>Kabinet gives information only. It is not a medical device and it does not give medical advice.</li>
<li>A green result means the checks we run found no problem. It does not prove a medicine is genuine, safe or right for a person.</li>
<li>An amber result means we could not confirm something. It does not mean the medicine is fake.</li>
<li>A red result means stop and talk to a pharmacist or doctor today.</li>
<li>Always follow the dose on the pack or from your health worker. If someone is very ill, go to a clinic or hospital at once.</li>
<li>Ask Kabinet answers only from a medicine's leaflet and our help pages, quoting them. If the answer is not there, it says so and suggests your pharmacist. It never diagnoses.</li>
<li>Kabinet shows lab results as you entered them. It does not say whether a result is normal or what it means. Ask your doctor.</li>
<li>Pharmacy search results come from a map service, by distance only. Kabinet does not check or endorse any pharmacy.</li>
</ul>

<h2>Where our information comes from</h2>
<p>We use NAFDAC's public Greenbook register, NAFDAC's public alerts, the World Health Organization's medical product alerts (shown as amber only, never as red), and the text on the pack and its leaflet. These sources can be incomplete or out of date. We review each NAFDAC alert before it reaches users, which can take some time.</p>

<h2>Your account</h2>
<ul>
<li>You must be 18 or older to create an account.</li>
<li>Keep your sign-in email or phone safe. You are responsible for what happens in your account.</li>
<li>Only add other people's details if you care for them and have the right to do so.</li>
</ul>

<h2>Family Care and subscriptions</h2>
<p>Family Care is free at launch. If it later needs a subscription, the price is shown in Google Play before you pay, the first month is free for new families, and you can cancel at any time in Google Play. A subscription covers the whole family. If the person who pays leaves or cancels, the family stays covered until the paid period ends, and anyone in the family can take over. If two people pay at the same time, we keep the first payment and refund the second in full. Checks, verdicts, your own cabinet, reminders, recall alerts and voice notes are never behind a paywall.</p>
<p>Sponsor codes from a clinic, employer or other sponsor give Family Care until the date the sponsor chose. We never ask you to pay outside Google Play.</p>
<p>Fasting times, refill dates, course days and readings past a threshold come from fixed rules reviewed by a pharmacist. They are reminders, not medical advice. Ask your pharmacist or doctor before you change how you take a medicine.</p>

<h2>Fair use</h2>
<ul>
<li>Do not misuse the service, try to break it, or copy its data in bulk.</li>
<li>We set daily limits on checks to keep the service running for everyone.</li>
</ul>

<h2>Our liability</h2>
<p>We provide Kabinet "as is". We work to keep it accurate and available, but we cannot promise it will always be right or always be on. To the extent the law allows, we are not liable for loss caused by relying on Kabinet instead of a pharmacist or doctor. Nothing in these terms limits rights you have under Nigerian consumer law.</p>

<h2>Ending use</h2>
<p>You can stop using Kabinet and delete your account at any time. We may suspend accounts that misuse the service.</p>

<h2>Changes and law</h2>
<p>We may update these terms and will show the new date above. These terms are governed by the laws of the Federal Republic of Nigeria.</p>

<h2>Contact</h2>
<p><a href="mailto:${SITE.contact}">${SITE.contact}</a></p>
</article>`;

export const deleteAccount = () => `
<article class="wrap prose narrow">
<h1>Delete your Kabinet account</h1>
<p>You can delete your account and all your household's data here, or in the app under Settings, then "Delete everything".</p>
<h2>What gets deleted</h2>
<ul>
<li>Your sign-in details and every member of your household</li>
<li>All people and their health details</li>
<li>Your cabinet, reminders, check history and usage events</li>
<li>Pack and document photos</li>
</ul>
<p>We remove it from the app at once and erase it completely within 24 hours. Database backups clear within 7 days.</p>

<form id="del-start" class="card form" novalidate>
  <h2>Step 1: confirm it is you</h2>
  <label for="del-email">The email you sign in with</label>
  <input id="del-email" name="email" type="email" autocomplete="email" required inputmode="email">
  <button class="btn btn-primary" type="submit">Send me a code</button>
  <p class="form-msg" id="del-start-msg" role="status" aria-live="polite"></p>
</form>

<form id="del-confirm" class="card form" hidden novalidate>
  <h2>Step 2: enter the code</h2>
  <label for="del-code">6-digit code from the email</label>
  <input id="del-code" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required>
  <label class="check"><input id="del-sure" type="checkbox" required> I understand this deletes everything and cannot be undone</label>
  <button class="btn btn-danger" type="submit">Delete my account</button>
  <p class="form-msg" id="del-confirm-msg" role="status" aria-live="polite"></p>
</form>
<p class="small">Questions? Email <a href="mailto:${SITE.contact}">${SITE.contact}</a>.</p>
</article>`;

export const notFound = () => `
<article class="wrap prose narrow"><h1>Page not found</h1><p><a href="/">Go to the home page</a>.</p></article>`;

export const clinic = () => `
<article class="wrap prose narrow">
<h1>Doctor visit card</h1>
<p class="card" id="clinic-header">Made by the patient from their own records in Kabinet. This is not a medical record.</p>
<div id="clinic-body" aria-live="polite"><p>Loading the card...</p></div>
<p class="small">This view is read only. It ends 24 hours after it was shared, or sooner if the patient stops sharing it.</p>
</article>`;

export const join = () => `
<article class="wrap prose narrow">
<h1>Join a family on Kabinet</h1>
<div id="join-body" aria-live="polite"><p>Checking the invite...</p></div>
<p><a class="btn btn-primary" id="join-open" href="#">Open in Kabinet</a></p>
<p class="small">Do not have Kabinet yet? Install it from Google Play, sign in, then tap this link again.</p>
</article>`;
