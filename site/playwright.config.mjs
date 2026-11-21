import { defineConfig, devices } from "@playwright/test";

const base = process.env.SITE_URL ?? "http://localhost:4173";
export default defineConfig({
  testDir: "tests",
  timeout: 60_000,
  use: { baseURL: base, ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}) },
  webServer: process.env.SITE_URL ? undefined : { command: "node tools/serve.mjs", url: base, reuseExistingServer: true },
  projects: [
    { name: "mobile", use: { ...devices["Pixel 7"], browserName: "chromium" } },
    { name: "desktop", use: { viewport: { width: 1280, height: 900 }, browserName: "chromium" } },
  ],
});
