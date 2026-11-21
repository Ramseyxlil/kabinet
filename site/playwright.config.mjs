import { defineConfig, devices } from "@playwright/test";

// Locally and in CI the built site is served through the API server, so the tests see production headers.
const base = process.env.SITE_URL ?? "http://127.0.0.1:4180";
export default defineConfig({
  testDir: "tests",
  timeout: 60_000,
  use: { baseURL: base, ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}) },
  webServer: process.env.SITE_URL ? undefined : { command: "node ../node_modules/tsx/dist/cli.mjs ../api/scripts/serve-web.ts", url: base, reuseExistingServer: true, timeout: 120_000 },
  projects: [
    { name: "mobile", use: { ...devices["Pixel 7"], browserName: "chromium" } },
    { name: "desktop", use: { viewport: { width: 1280, height: 900 }, browserName: "chromium" } },
  ],
});
