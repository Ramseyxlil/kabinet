# Web audit: before and after the rebuild (4 Dec 2026)

Every website page and every Mission control page, in a real browser (Chromium), at 360, 768 and 1280 px, on Lighthouse's throttled 4G phone profile (150 ms round trip, 1.6 Mbit/s down, CPU 4x slower). The tool is [site/tools/web-audit.mjs](../site/tools/web-audit.mjs); the full results are in [web-audit/before.json](web-audit/before.json) and [web-audit/after.json](web-audit/after.json) (per page: load, largest paint, switch time, JavaScript, console errors, failed requests, horizontal overflow and axe).

Mission control was measured with the test sign-in and stubbed data, as in its Playwright tests, because the real one needs the owner's Microsoft sign-in. The Microsoft sign-in library is therefore not in these numbers, before or after.

## What changed

**Mission control** (React and Vite, as before):
- TanStack Router: the same links as before (`#home`, `#agents/SCOUT`, `#pilot?ask=…`), plus the old names used in emails and PILOT's sources (`#costs`, `#users`, `#alerts`, `#money`, `#shield`).
- TanStack Query: each page's data is cached. Moving between pages shows the last copy at once and refreshes it behind the scenes. Live events and a one-minute timer refresh what is on screen. Each page's main data is requested at the same time as the sign-in check, and the other menu pages' data straight after the first page is up.
- shadcn/ui and Tailwind: light theme, Kabinet green, the doodles kept as small accents. Skeletons while loading, an error with "Try again" everywhere, and an empty state with a doodle.
- Microsoft's sign-in library (317 KB) is now loaded alongside the sign-in settings, not inside the main bundle.
- Six menu items and PILOT on every page, as before. The API and the Entra sign-in are unchanged.

**Website**: now built by Astro, with the same pages and content, plus:
- a new "How it works" page;
- "Open source" and "Delete my data" in the footer;
- the credit (`BRAND_CREDIT`).

No framework code reaches the browser. The page CSS is still inlined and each page's CSP still lists exactly its own inline hashes. The build fails if a page has an em dash, a placeholder, an inline handler, more than one h1, or more than 100 KB of JavaScript.

**Both**: the API had sent every file uncompressed. Builds now write brotli and gzip copies (Mission control: 797 KB down to 192 KB), and hashed files are cached for a year.

**Fixed along the way**:
- Settings › Security crashed on an empty audit log and deletion list.
- Two font files were missing on every Mission control page (404). Mission control now uses system fonts.
- At 360 px the PILOT input row pushed the Ask button outside its card.

## Results

| | Before | After | Target |
| --- | --- | --- | --- |
| **Mission control, first load (load event)** | 3,557 ms avg (3,434 to 3,752) | **1,378 ms** avg (1,215 to 1,586) | under 2 s on 4G: met |
| Mission control, largest paint | 4,254 ms avg (3,856 to 4,656) | **2,479 ms** avg (1,896 to 3,180) | under 2 s: not met on the 4x slower CPU |
| Mission control, page switch (Playwright's timer) | 293 ms avg (96 to 526) | 302 ms avg (143 to 519) | |
| Mission control, page switch timed in the page (menu change to the page's content on screen) | not measured | **106 ms** avg (7 to 265) | under 300 ms: met |
| Mission control, JavaScript (uncompressed) | 572 KB | 375 KB avg (448 KB first visit) | |
| Mission control, Lighthouse (mobile) | not measured | 100 performance, 100 accessibility, 100 best practices (the sign-in screen and shell) | 90+: met |
| **Website, first load** | 973 ms avg | 1,003 ms avg (835 to 1,203) | |
| Website, largest paint | 664 ms avg | 701 ms avg (596 to 832) | |
| Website, JavaScript | 7 to 10 KB | 7 to 10 KB (13 KB for all pages together) | under 100 KB: met |
| Website, Lighthouse (mobile, 3 runs, 5 pages) | not measured | 100 on every category, every page | 95+: met |
| Page views with a problem (console error, failed request, overflow or axe) | **39 of 60** | **0 of 63** | 0 |

Playwright's switch timer includes its own polling, which is also slowed 4x with the CPU; before and after were measured the same way. The in-page timer counts only the page's own work.

The largest paint is still over 2 s on the slowed CPU. What is left is mostly React and the router being read and run (about 130 KB compressed) before the first data arrives. Server rendering or a smaller framework would be the next step. It was not done here, because the dashboard is only used by the owner and sign-in comes first anyway.

## Tests

- Playwright: 125 tests, all passing, at 360, 768 and 1280 px and on a Pixel 7 profile. They cover:
  - axe (WCAG 2.2 AA) on every website page and every Mission control section;
  - no horizontal scroll, touch targets of 44 px, and the Content Security Policy;
  - the kill switch, flag, price and sponsor confirmations;
  - the roles;
  - the PILOT panel with a confirmation card;
  - the owner's 20 everyday PILOT questions, each answered with its source at each width, with no change sent.
- PILOT's routing of 100 owner questions is tested in the API (`api/test/pilot100.test.ts`).
- Lighthouse CI asserts accessibility 100 and mobile performance 90+ on each deploy.

## Screenshots

| | Before | After |
| --- | --- | --- |
| Mission control Home, 1280 | ![](web-audit/screens/before/admin_home-1280.png) | ![](web-audit/screens/after/admin_home-1280.png) |
| Mission control Home, 360 | ![](web-audit/screens/before/admin_home-360.png) | ![](web-audit/screens/after/admin_home-360.png) |
| Approvals, 1280 | ![](web-audit/screens/before/admin_approvals-1280.png) | ![](web-audit/screens/after/admin_approvals-1280.png) |
| Agents, 1280 | ![](web-audit/screens/before/admin_agents-1280.png) | ![](web-audit/screens/after/admin_agents-1280.png) |
| Settings › Security, 1280 (crashed before) | ![](web-audit/screens/before/admin_settings_security-1280.png) | ![](web-audit/screens/after/admin_settings_security-1280.png) |
| People, 360 | ![](web-audit/screens/before/admin_people-360.png) | ![](web-audit/screens/after/admin_people-360.png) |
| Website, 360 | ![](web-audit/screens/before/site_index-360.png) | ![](web-audit/screens/after/site_index-360.png) |
| Website, 1280 | ![](web-audit/screens/before/site_index-1280.png) | ![](web-audit/screens/after/site_index-1280.png) |
| How it works (new), 360 | | ![](web-audit/screens/after/site_how_it_works-360.png) |

Full-page screenshots on a phone show the bottom menu partway down the page, because it is fixed to the screen.
