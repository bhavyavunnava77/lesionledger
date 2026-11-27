import { defineConfig, devices } from "@playwright/test";

// Runs against the dev server on 3130 (started if not running). Each spec resets the
// in-memory demo state first.
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  workers: 1,
  use: { baseURL: "http://localhost:3130", trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  webServer: { command: "npm run dev -- --port 3130", url: "http://localhost:3130/api/status", reuseExistingServer: true, timeout: 120_000 },
});
