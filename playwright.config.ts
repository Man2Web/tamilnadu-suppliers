import { defineConfig, devices } from "@playwright/test";

// npx next build --webpack && npx playwright test
// Runs the built app on a throwaway copy of the local database (tests/e2e/global-setup.ts).
const chrome = { channel: "chrome" as const };
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  outputDir: "node_modules/.cache/e2e/results",
  reporter: [["list"], ["json", { outputFile: "node_modules/.cache/e2e/report.json" }]],
  workers: 4,
  fullyParallel: true,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  use: { actionTimeout: 10_000, navigationTimeout: 20_000, baseURL: "http://localhost:3410", storageState: "node_modules/.cache/e2e/owner.json", screenshot: "only-on-failure", locale: "en-IN", timezoneId: "Asia/Kolkata" },
  projects: [
    { name: "iphone", use: { ...devices["iPhone 14"] } },
    { name: "small-android", use: { ...devices["Galaxy S9+"], ...chrome, viewport: { width: 320, height: 640 } } },
    { name: "ipad", use: { ...devices["iPad (gen 7)"] } },
    { name: "ipad-side", use: { ...devices["iPad (gen 7) landscape"] } },
    // The smaller iPad: only a few pixels less, enough to push a list over the edge
    { name: "ipad-mini", testMatch: /screens/, use: { ...devices["iPad Mini"] } },
    { name: "ipad-mini-side", testMatch: /screens/, use: { ...devices["iPad Mini landscape"] } },
    { name: "computer", use: { ...devices["Desktop Chrome"], ...chrome, viewport: { width: 1366, height: 768 } } },
  ],
});
