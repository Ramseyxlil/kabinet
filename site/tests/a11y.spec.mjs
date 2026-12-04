// WCAG 2.2 AA checks with axe-core on every public page, plus keyboard and accessibility panel behaviour.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdirSync } from "node:fs";

const PAGES = [["landing", "/"], ["privacy", "/privacy"], ["terms", "/terms"], ["delete-account", "/delete-account"], ["how it works", "/how-it-works"], ["clinic", "/clinic"], ["join", "/join"]];
const shots = process.env.SHOTS_DIR;

for (const [name, path] of PAGES) {
  test(`${name}: no axe violations (WCAG 2.2 AA)`, async ({ page }, info) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(path);
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.length} (${v.help}) ${v.nodes[0]?.target}`)).toEqual([]);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator("main")).toHaveCount(1);
    await expect(page.locator("body > header")).toHaveCount(1);
    await expect(page.locator("body > footer")).toHaveCount(1);
    const exposed = await page.evaluate(() =>
      [...document.querySelectorAll("svg")].filter((el) => !el.closest('[aria-hidden="true"]') && el.getAttribute("role") !== "img").length,
    );
    expect(exposed).toBe(0);
    if (shots) {
      mkdirSync(shots, { recursive: true });
      await page.screenshot({ path: `${shots}/${name}-${info.project.name}.png`, fullPage: true });
    }
  });

  test(`${name}: no horizontal scroll at 320px and at 200% text`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });

  test(`${name}: touch targets are at least 44px`, async ({ page }) => {
    await page.goto(path);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll("a, button, input, [role=switch]")]
        .filter((el) => el.offsetParent !== null && !el.classList.contains("skip"))
        .filter((el) => !(el.tagName === "A" && el.closest("p, li")))
        .filter((el) => !(el.tagName === "INPUT" && el.type === "checkbox"))
        .map((el) => ({ el: el.outerHTML.slice(0, 80), r: el.getBoundingClientRect() }))
        .filter((x) => x.r.width > 0 && x.r.height < 44)
        .map((x) => `${Math.round(x.r.width)}x${Math.round(x.r.height)} ${x.el}`),
    );
    expect(small).toEqual([]);
  });
}

test("accessibility panel: opens, traps focus, Esc closes and returns focus, options persist", async ({ page }) => {
  await page.goto("/");
  const fab = page.getByRole("button", { name: "Accessibility options" });
  await fab.click();
  const dialog = page.getByRole("dialog", { name: "Accessibility" });
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 25; i++) await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.getElementById("a11y-dialog").contains(document.activeElement))).toBe(true);
  await dialog.getByRole("button", { name: "150%" }).click();
  await expect(dialog.getByRole("button", { name: "150%" })).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("switch", { name: "High contrast" }).click();
  await expect(dialog.getByRole("switch", { name: "High contrast" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(fab).toBeFocused();
  await page.goto("/privacy");
  expect(await page.evaluate(() => document.documentElement.style.fontSize)).toBe("150%");
  expect(await page.evaluate(() => document.documentElement.classList.contains("pref-contrast"))).toBe(true);
  await page.getByRole("button", { name: "Accessibility options" }).click();
  await page.getByRole("button", { name: "Reset all" }).click();
  expect(await page.evaluate(() => document.documentElement.style.fontSize)).toBe("");
});

test("pause toggle stops animation and is remembered", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Pause animations" }).click();
  await expect(page.getByRole("button", { name: "Play animations" })).toHaveAttribute("aria-pressed", "true");
  const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
  expect(running).toBe(0);
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.classList.contains("paused"))).toBe(true);
});

test("reduced motion: nothing moves and every section is visible", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  const hidden = await page.evaluate(() => [...document.querySelectorAll(".reveal")].filter((el) => getComputedStyle(el).opacity !== "1").length);
  expect(hidden).toBe(0);
});

test("call to action has no dead links", async ({ page }) => {
  await page.goto("/");
  const hrefs = await page.locator("main a.btn").evaluateAll((els) => els.map((e) => e.getAttribute("href")));
  expect(hrefs.length).toBeGreaterThan(0);
  for (const h of hrefs) expect(h).toMatch(/^(mailto:abdulrafiu@izusoft\.tech\?subject=Kabinet%20early%20tester|https:\/\/play\.google\.com\/)/);
});
