// Page content for the public site. Plain language, short sentences.
export const SITE = {
  name: "Kabinet",
  owner: "Abdulrafiu Izuafa",
  developer: "Stonfa Games",
  contact: "[CONTACT EMAIL]",
  effectiveDate: "21 November 2026",
  playUrl: "", // set when the Play listing is live
  disclaimer: "Kabinet checks NAFDAC registration, alerts and the pack label. It doesn't diagnose and doesn't replace your pharmacist or doctor.",
};

export const landing = () => `
<section class="hero">
  <div class="wrap hero-grid">
    <div>
      <p class="eyebrow">For Nigerian households</p>
      <h1>Check every medicine before your family takes it</h1>
      <p class="lead">Snap the pack. Kabinet checks it against NAFDAC's register and alerts, reads the expiry date, and checks it against the person who will take it. Then it explains how to take it, in English or Pidgin, with a voice note.</p>
      <div class="cta-row">
        ${SITE.playUrl
          ? `<a class="btn btn-primary" href="${SITE.playUrl}">Get it on Google Play</a>`
          : `<span class="btn btn-primary is-disabled" aria-disabled="true">Get it on Google Play</span><span class="soon">Coming soon</span>`}
      </div>
      <p class="disclaimer" role="note">${SITE.disclaimer}</p>
    </div>
    <div class="phone" aria-hidden="true">
      <div class="phone-card">
        <div class="pill pill-green"><span class="dot"></span>Registered and in date</div>
        <p class="phone-title">Paracetamol 500 mg</p>
        <ul class="ticks">
          <li>Found in NAFDAC's Greenbook</li>
          <li>Not on any NAFDAC alert we have checked</li>
          <li>In date until 12/2027</li>
        </ul>
        <div class="voice"><span class="play"></span><span class="bar"></span><span class="time">0:42</span></div>
      </div>
    </div>
  </div>
</section>

<section class="wrap steps" aria-labelledby="how">
  <h2 id="how">How it works</h2>
  <ol class="step-list">
    <li><span class="num">1</span><h3>Snap the pack</h3><p>Take a photo of the front, then the side with the NAFDAC number, batch and expiry date. You can check what we read and fix it.</p></li>
    <li><span class="num">2</span><h3>Get a clear answer</h3><p>Green means registered, in date and no clash we know of. Amber means we could not confirm it, so ask your pharmacist. Red means stop and talk to a pharmacist or doctor today, and we say why.</p></li>
    <li><span class="num">3</span><h3>Take it the right way</h3><p>Hear how to take it in English or Pidgin, using the words from the medicine's own leaflet. Set reminders, and we tell you if NAFDAC later issues an alert for a pack in your cabinet.</p></li>
  </ol>
</section>

<section class="wrap verdicts" aria-label="What the colours mean">
  <div class="v v-green"><strong>Green</strong><span>Registered with NAFDAC, not on an alert, in date, and no clash for this person.</span></div>
  <div class="v v-amber"><strong>Amber</strong><span>We could not confirm it. Some real products are missing from NAFDAC's register. Ask your pharmacist.</span></div>
  <div class="v v-red"><strong>Red</strong><span>On a NAFDAC alert, expired, or a clash for this person. Talk to a pharmacist or doctor today.</span></div>
</section>

<section class="wrap why" aria-labelledby="why">
  <h2 id="why">Why we built it</h2>
  <p>Many families keep a box of medicines at home, bought at different times from different places. A child has a fever, and someone reaches for what is there.</p>
  <p>NAFDAC publishes its register of approved products and its public alerts. Checking a pack against them by hand takes time most parents do not have. It is also easy to give two medicines that contain the same ingredient without noticing.</p>
  <p>Kabinet does the checking in one snap, keeps track of what is in your cabinet, and reminds you when it matters. It does not replace your pharmacist. It helps you know when to ask one.</p>
</section>

<section class="wrap facts" aria-label="What Kabinet does and does not do">
  <div><h3>What Kabinet does</h3><ul><li>Checks the NAFDAC number against NAFDAC's Greenbook</li><li>Checks NAFDAC recalls and alerts</li><li>Reads the expiry date</li><li>Flags the same ingredient twice, stated allergies, and clear age or pregnancy warnings from the leaflet</li><li>Explains the leaflet in English or Pidgin</li></ul></div>
  <div><h3>What Kabinet does not do</h3><ul><li>It does not diagnose illness</li><li>It does not invent doses. Dose lines are quoted from the leaflet</li><li>It does not call a medicine fake. Only NAFDAC alerts can say that</li><li>It does not sell your data or show ads</li></ul></div>
</section>`;

export const privacy = () => `
<article class="wrap prose">
<h1>Privacy policy</h1>
<p class="meta">Effective date: ${SITE.effectiveDate}</p>
<p>This policy explains what Kabinet collects, why, and what you can do about it. It is written for the Nigeria Data Protection Act 2023 (NDPA) and Google Play's User Data policy.</p>

<h2>Who we are</h2>
<p>The data controller is <strong>${SITE.owner}</strong>, who publishes Kabinet on Google Play as ${SITE.developer}. Contact: <a href="mailto:${SITE.contact}">${SITE.contact}</a>.</p>

<h2>What we collect</h2>
<ul>
<li><strong>Your sign-in identifier.</strong> Your email address (or, when SMS sign-in is available, your phone number). We store it encrypted, plus a keyed hash so we can find your account.</li>
<li><strong>Household and person profiles.</strong> The names you give the people you care for (for example "Mama" or "Tobi").</li>
<li><strong>Health details.</strong> For each person, if you choose to add them: age group, sex, weight, whether they are pregnant or breastfeeding, allergies and conditions. These are sensitive personal data. We only store them after you give explicit consent in the app.</li>
<li><strong>Photos.</strong> Photos of medicine packs you snap. If you choose to snap a prescription, hospital note or lab result, that photo too.</li>
<li><strong>Medicines and reminders.</strong> The packs you save to your cabinet, what we read from them, their verdicts, and the reminder times you set.</li>
<li><strong>Usage events.</strong> Simple events such as "dose taken", "check-in answered", "shared a card" and "app opened". These go only to our own server. We use no third-party analytics or advertising tools.</li>
<li><strong>Device ID.</strong> A random ID created by the app, so a first check works without an account and so we can apply daily limits.</li>
<li><strong>Technical logs.</strong> Request logs and error reports, kept for 30 days.</li>
</ul>

<h2>Why we collect it</h2>
<ul>
<li>To check a medicine against NAFDAC's register and alerts, its expiry date, and the person who will take it.</li>
<li>To explain how to take a medicine, using its leaflet, as text and a voice note.</li>
<li>To schedule reminders and check-ins, and to tell you if NAFDAC issues an alert for a pack in your cabinet.</li>
<li>To keep the service safe and working: preventing abuse, fixing errors, and counting how the app is used.</li>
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
<li>Sign-in emails: Azure Communication Services, with data location <strong>Africa</strong>.</li>
</ul>
<p>Some of these locations are outside Nigeria. We rely on Microsoft's contractual safeguards for these transfers, as the NDPA allows.</p>
<p>When you choose to share a card on WhatsApp, or open NAFDAC's reporting page, that information goes to WhatsApp or NAFDAC under their own policies. The share card shows only the product name, the verdict, the expiry date and a link. It never shows a person's name or health details.</p>

<h2>How long we keep it</h2>
<ul>
<li>Account, people, cabinet and reminders: until you delete them or your account.</li>
<li>Pack and document photos: deleted automatically after 90 days.</li>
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
<li>Only the owner can open the admin dashboard, with Microsoft sign-in. Viewing a pack photo there is logged.</li>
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
</ul>

<h2>Where our information comes from</h2>
<p>We use NAFDAC's public Greenbook register, NAFDAC's public alerts, and the text on the pack and its leaflet. These sources can be incomplete or out of date. We review each NAFDAC alert before it reaches users, which can take some time.</p>

<h2>Your account</h2>
<ul>
<li>You must be 18 or older to create an account.</li>
<li>Keep your sign-in email or phone safe. You are responsible for what happens in your account.</li>
<li>Only add other people's details if you care for them and have the right to do so.</li>
</ul>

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
