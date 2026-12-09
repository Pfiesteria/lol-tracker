import { defineConfig, devices } from "@playwright/test";

// Browser smoke test of the Docker-built app; run it with `pnpm smoke` from
// the repo root (scripts/smoke.sh), which starts the app and seeds its data.
export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env.SMOKE_URL ?? "http://127.0.0.1:58080",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
