import { use } from "./art.mjs";
import { SITE, PLAY_URL } from "./content.mjs";

/** The main call to action. Switches to the Play button by itself once PLAY_URL is set. */
export const cta = (extra = "") =>
  PLAY_URL
    ? `<a class="btn btn-primary ${extra}" href="${PLAY_URL}">Get it on Google Play</a>`
    : `<a class="btn btn-primary ${extra}" href="mailto:${SITE.contact}?subject=${encodeURIComponent("Kabinet early tester")}">Join early testing</a>`;

export const landing = () => `
<section class="hero" aria-labelledby="hero-title">
  <div class="bubbles" aria-hidden="true">
    <span class="bubble b1"></span><span class="bubble b2"></span><span class="bubble b3"></span>
    <span class="bubble b4"></span><span class="bubble b5"></span><span class="bubble b6"></span>
  </div>
  <div class="wrap hero-grid">
    <div class="hero-copy">
      <h1 id="hero-title">Check every medicine before your family takes it.</h1>
      <p class="lead">Snap the pack. Kabinet checks it with NAFDAC and against the person taking it, then tells you how to take it.</p>
      <div class="cta-row">${cta("btn-lg")}</div>
      ${PLAY_URL ? "" : `<p class="small">Kabinet is in early testing on Android. Email us to join.</p>`}
    </div>
    <div class="hero-art" aria-hidden="true">
      ${use("c-pack", "pos-pack")}
      ${use("c-phone", "pos-phone", 220, 240)}
      ${use("c-bottle", "pos-bottle")}
      ${use("c-heart", "pos-heart", 200, 200)}
    </div>
  </div>
</section>

<section class="section reveal" aria-labelledby="how">
  <div class="wrap">
    <h2 id="how">How it works</h2>
    <ol class="steps">
      <li class="step">${use("c-pack", "step-art")}<span class="num" aria-hidden="true">1</span><h3>Snap the pack</h3><p>The front, then the side with the NAFDAC number and expiry date.</p></li>
      <li class="step">${use("c-phone", "step-art", 220, 240)}<span class="num" aria-hidden="true">2</span><h3>We check it</h3><p>With NAFDAC's register and alerts, and against the person taking it.</p></li>
      <li class="step">${use("c-heart", "step-art", 200, 200)}<span class="num" aria-hidden="true">3</span><h3>Hear how to take it</h3><p>A voice note in English or Pidgin, from the medicine's own leaflet.</p></li>
    </ol>
    <p><a href="/how-it-works">More about how Kabinet works</a></p>
  </div>
</section>

<section class="section soft reveal" aria-labelledby="watching">
  <div class="wrap watch-grid">
    <div>
      <h2 id="watching">It keeps watching</h2>
      <p class="lead-sm">After a check, Kabinet follows up on its own.</p>
    </div>
    <ul class="watch-list">
      <li><svg class="ico" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><use href="#i-clock"/></svg><span><strong>Dose reminders</strong> at the times on the label.</span></li>
      <li><svg class="ico" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><use href="#i-calendar"/></svg><span><strong>A day-3 check-in</strong> for malaria and antibiotic courses.</span></li>
      <li><svg class="ico" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><use href="#i-bell"/></svg><span><strong>Expiry reminders</strong> before a pack runs out of date.</span></li>
      <li><svg class="ico" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><use href="#i-shield"/></svg><span><strong>NAFDAC alerts</strong> that match medicines already in your house.</span></li>
    </ul>
  </div>
</section>

<section class="section reveal" aria-labelledby="colours">
  <div class="wrap">
    <h2 id="colours">Green, amber, red</h2>
    <div class="verdicts">
      <div class="v v-green"><p class="v-title"><span class="dot" aria-hidden="true"></span>Green</p><p>Registered, in date, and no clash we know of.</p></div>
      <div class="v v-amber"><p class="v-title"><span class="dot" aria-hidden="true"></span>Amber</p><p>We could not confirm it. Ask your pharmacist.</p></div>
      <div class="v v-red"><p class="v-title"><span class="dot" aria-hidden="true"></span>Red</p><p>Stop. Talk to a pharmacist or doctor today.</p></div>
    </div>
  </div>
</section>

<section class="section reveal" aria-labelledby="new">
  <div class="wrap">
    <h2 id="new">New in Kabinet 2.0</h2>
    <p class="lead-sm">More checks, more languages, and no sign-up needed.</p>
    <ul class="features">
      <li><svg class="ico" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><use href="#i-reader"/></svg><strong>Ask Kabinet</strong><span>Questions about your medicines, answered only from the leaflet, word for word.</span></li>
      <li><svg class="ico" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><use href="#i-voice"/></svg><strong>Five languages</strong><span>English, Pidgin, Yoruba, Hausa and Igbo.</span></li>
      <li><svg class="ico" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><use href="#i-shield"/></svg><strong>No sign-up needed</strong><span>Check, keep a cabinet and get reminders on your phone. An account is only for sync and Family Care.</span></li>
      <li><svg class="ico" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><use href="#i-calendar"/></svg><strong>Health profile</strong><span>Lab results you confirm line by line, export for a clinic, and share with family one result at a time.</span></li>
      <li><svg class="ico" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><use href="#i-bell"/></svg><strong>More alerts</strong><span>WHO medical product alerts, and NAFDAC alerts for cosmetics, food and household products.</span></li>
      <li><svg class="ico" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><use href="#i-clock"/></svg><strong>Nearest pharmacy</strong><span>Find one close by when a check says to talk to a pharmacist.</span></li>
    </ul>
  </div>
</section>

<section class="section reveal" aria-labelledby="everyone">
  <div class="wrap">
    <h2 id="everyone">Built for everyone</h2>
    <p class="lead-sm">For people who can't read small print, or would rather listen.</p>
    <ul class="features">
      <li><svg class="ico" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><use href="#i-voice"/></svg><strong>Voice notes</strong><span>Every explanation can be heard.</span></li>
      <li><svg class="ico" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><use href="#i-text"/></svg><strong>Large text</strong><span>Follows your phone's text size.</span></li>
      <li><svg class="ico" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><use href="#i-reader"/></svg><strong>Screen readers</strong><span>Every button is labelled.</span></li>
    </ul>
  </div>
</section>

<section class="section cta-band reveal" aria-labelledby="join">
  <div class="wrap center">
    <h2 id="join">Be one of the first families to try it</h2>
    <div class="cta-row center">${cta("btn-lg")}</div>
  </div>
</section>`;
