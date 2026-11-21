// Original Kabinet doodle cast, drawn for this site. Thick rounded strokes, flat brand colours,
// slightly wobbly hand-drawn lines. Defined once as <symbol>s and placed with <use>.
// Animated parts: .bob (whole character), .blink (eyes). Both animate transform only.

const INK = "#14201B";
const GREEN = "#0E6B4C";
const SOFT = "#E2F0E8";
const AMBER_BG = "#FCEFD8";
const RED_BG = "#FBE6E4";
const S = `stroke="${INK}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"`;

const eyes = (lx, ly, rx, ry) =>
  `<g class="blink"><ellipse cx="${lx}" cy="${ly}" rx="5" ry="6.5" fill="${INK}"/><ellipse cx="${rx}" cy="${ry}" rx="5" ry="6.5" fill="${INK}"/></g>`;

export const SYMBOLS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">
<defs>
  <mask id="check-mask" maskUnits="userSpaceOnUse" x="80" y="120" width="52" height="46"><rect class="check-wipe" x="82" y="122" width="48" height="42" fill="#fff"/></mask>
  <symbol id="c-pack" viewBox="0 0 200 230">
    <g class="bob">
      <path d="M68 186 q-3 14 -4 24" fill="none" ${S}/><path d="M132 186 q2 13 5 24" fill="none" ${S}/>
      <ellipse cx="58" cy="212" rx="13" ry="7" fill="${INK}"/><ellipse cx="143" cy="212" rx="13" ry="7" fill="${INK}"/>
      <path d="M40 58 q1 -9 10 -10 l100 -2 q9 1 10 10 l3 118 q-1 10 -11 11 l-102 1 q-10 -1 -11 -10 z" fill="#fff" ${S}/>
      <path d="M41 58 q1 -9 10 -10 l99 -2 q9 1 10 10 l0.5 22 l-120 1 z" fill="${GREEN}" ${S}/>
      <path d="M100 58 v14 M93 65 h14" stroke="#fff" stroke-width="5" stroke-linecap="round"/>
      ${eyes(82, 112, 120, 111)}
      <path d="M82 138 q19 17 38 -1" fill="none" ${S}/>
      <ellipse cx="66" cy="128" rx="8" ry="5" fill="${AMBER_BG}"/><ellipse cx="136" cy="127" rx="8" ry="5" fill="${AMBER_BG}"/>
      <path d="M40 120 q-18 -4 -24 -20" fill="none" ${S}/><path d="M162 118 q18 -2 24 -18" fill="none" ${S}/>
    </g>
  </symbol>

  <symbol id="c-bottle" viewBox="0 0 200 230">
    <g class="bob bob-2">
      <path d="M48 86 q0 -12 12 -12 h80 q12 0 12 12 l2 112 q0 12 -12 12 h-84 q-12 0 -12 -12 z" fill="${AMBER_BG}" ${S}/>
      <path d="M62 112 q0 -4 4 -4 h68 q4 0 4 4 l1 52 q0 4 -4 4 h-70 q-4 0 -4 -4 z" fill="#fff" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
      ${eyes(86, 132, 116, 132)}
      <path d="M90 150 q11 9 22 0" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>
      <path d="M62 74 q-1 -14 10 -16 h56 q12 1 11 16 z" fill="${GREEN}" ${S}/>
      <path d="M72 58 q6 -30 30 -30 q22 1 26 30" fill="${GREEN}" ${S}/>
      <path d="M128 58 q22 -2 30 8" fill="none" ${S}/>
      <circle cx="100" cy="24" r="6" fill="${AMBER_BG}" ${S}/>
    </g>
  </symbol>

  <symbol id="c-phone" viewBox="0 0 220 240">
    <g class="bob bob-3">
      <path d="M50 22 q0 -12 13 -12 h84 q13 0 13 12 l2 184 q0 13 -13 13 h-86 q-13 0 -13 -13 z" fill="#fff" ${S}/>
      <path d="M62 40 h86 l1 150 h-88 z" fill="${SOFT}" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
      <path d="M92 26 h26" ${S}/>
      ${eyes(88, 74, 122, 74)}
      <path d="M92 94 q13 10 26 0" fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>
      <g class="check-group">
        <circle cx="105" cy="146" r="30" fill="${GREEN}"/>
        <path class="check" mask="url(#check-mask)" d="M90 147 l11 11 l21 -23" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
      </g>
      <path d="M160 120 q24 -6 30 -26" fill="none" ${S}/>
      <circle cx="190" cy="74" r="20" fill="#fff" fill-opacity="0.7" ${S}/>
      <path d="M176 88 l-12 14" stroke="${INK}" stroke-width="9" stroke-linecap="round"/>
    </g>
  </symbol>

  <symbol id="c-heart" viewBox="0 0 200 200">
    <g class="bob bob-4">
      <path d="M100 172 q-66 -40 -72 -88 q-4 -36 30 -42 q28 -3 42 24 q14 -27 42 -24 q34 6 30 42 q-6 48 -72 88 z" fill="${RED_BG}" ${S}/>
      ${eyes(80, 92, 120, 92)}
      <path d="M84 116 q16 14 32 0" fill="none" ${S}/>
      <path d="M32 98 q-18 -8 -20 -30" fill="none" ${S}/>
      <path d="M168 98 q20 -12 18 -34" fill="none" ${S}/>
      <circle cx="12" cy="64" r="6" fill="${INK}"/><circle cx="186" cy="60" r="6" fill="${INK}"/>
    </g>
  </symbol>

  <symbol id="i-bell" viewBox="0 0 48 48"><path d="M24 6 q12 0 13 14 l1 10 l4 6 h-36 l4 -6 l1 -10 q1 -14 13 -14z M19 40 q5 5 10 0" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-calendar" viewBox="0 0 48 48"><path d="M9 12 h30 q3 0 3 3 v24 q0 3 -3 3 h-30 q-3 0 -3 -3 v-24 q0 -3 3 -3z M6 20 h36 M16 7 v8 M32 7 v8" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M17 30 l5 5 l9 -9" fill="none" stroke="${GREEN}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-clock" viewBox="0 0 48 48"><circle cx="24" cy="25" r="17" fill="none" stroke="${INK}" stroke-width="3.5"/><path d="M24 15 v11 l7 5" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/></symbol>
  <symbol id="i-shield" viewBox="0 0 48 48"><path d="M24 5 l16 6 v12 q0 13 -16 20 q-16 -7 -16 -20 v-12z" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/><path d="M17 24 l5 5 l9 -10" fill="none" stroke="${GREEN}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-voice" viewBox="0 0 48 48"><path d="M10 18 h7 l9 -8 v28 l-9 -8 h-7z M32 17 q5 7 0 14 M37 12 q10 12 0 24" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-text" viewBox="0 0 48 48"><path d="M8 38 l10 -28 l10 28 M11 29 h14 M30 38 l6 -16 l6 16 M32 33 h8" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></symbol>
  <symbol id="i-reader" viewBox="0 0 48 48"><circle cx="24" cy="24" r="18" fill="none" stroke="${INK}" stroke-width="3.5"/><circle cx="24" cy="14" r="3" fill="${INK}"/><path d="M14 20 h20 M24 20 v9 l-6 10 M24 29 l6 10" fill="none" stroke="${INK}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></symbol>
</defs>
</svg>`;

/** Accessibility person icon for the floating button. */
export const A11Y_ICON = `<svg viewBox="0 0 48 48" width="30" height="30" aria-hidden="true" focusable="false"><circle cx="24" cy="9" r="4.5" fill="currentColor"/><path d="M9 17 q15 4 30 0 M24 19 v11 l-7 13 M24 30 l7 13" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export const use = (id, cls = "", w = 200, h = 230) => `<svg class="char ${cls}" viewBox="0 0 ${w} ${h}" aria-hidden="true" focusable="false"><use href="#${id}"/></svg>`;

/** Standalone hero art (for the 1200 x 630 og-image). */
export function heroStandalone() {
  const inner = SYMBOLS.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  ${inner}
  <rect width="1200" height="630" fill="#F5F6F2"/>
  <circle cx="1020" cy="90" r="170" fill="${SOFT}"/><circle cx="160" cy="560" r="130" fill="${SOFT}"/><circle cx="720" cy="600" r="70" fill="${AMBER_BG}"/>
  <text x="70" y="200" font-family="Plus Jakarta Sans" font-weight="800" font-size="62" fill="${INK}">Check every medicine</text>
  <text x="70" y="275" font-family="Plus Jakarta Sans" font-weight="800" font-size="62" fill="${INK}">before your family</text>
  <text x="70" y="350" font-family="Plus Jakarta Sans" font-weight="800" font-size="62" fill="${INK}">takes it.</text>
  <text x="70" y="430" font-family="Plus Jakarta Sans" font-size="30" fill="#4F5A54">NAFDAC checks, in English and Pidgin.</text>
  <use href="#c-pack" x="640" y="300" width="190" height="220"/>
  <use href="#c-phone" x="790" y="150" width="250" height="280"/>
  <use href="#c-bottle" x="1000" y="320" width="170" height="200"/>
  <use href="#c-heart" x="980" y="110" width="120" height="120"/>
</svg>`;
}
