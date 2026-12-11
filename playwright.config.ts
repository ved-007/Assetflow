import { defineConfig, devices } from "@playwright/test";
import { config } from "dotenv";

config({ path: [".env.local", ".env"], quiet: true });
const origin = "http://localhost:3100";
const production = process.env.ASSETFLOW_E2E_PRODUCTION === "1";

export default defineConfig({
  testDir: "./tests/e2e",
  use: { baseURL: origin, trace: "retain-on-failure" },
  workers: 1,
  expect: { timeout: 12_000 },
  webServer: {
    command: production ? "pnpm start" : "pnpm exec next dev --port 3100",
    url: `${origin}/api/health`,
    env: { MAIL_ENABLED: "true", ORGANIZATION_DOMAINS: "example.test", BETTER_AUTH_URL: origin, SMTP_URL: "smtp://127.0.0.1:1026", PORT: "3100", HOSTNAME: "127.0.0.1" },
    reuseExistingServer: false,
    timeout: 60_000,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", grepInvert: /automated accessibility/, use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", grepInvert: /automated accessibility/, use: { ...devices["Desktop Safari"] } },
  ],
});
