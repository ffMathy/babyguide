import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  timeout: 30_000,
  use: { baseURL: "http://localhost:4173", locale: "da-DK", timezoneId: "Europe/Copenhagen" },
  webServer: { command: "node scripts/serve.mjs", env: { PORT: "4173" }, url: "http://localhost:4173/", reuseExistingServer: !process.env.CI },
  projects: [
    { name: "desktop", use: { browserName: "chromium", viewport: { width: 1280, height: 900 } } },
    { name: "mobil", use: { browserName: "chromium", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
});
