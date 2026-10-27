import { defineConfig, devices } from "@playwright/test";
import { randomBytes } from "node:crypto";

process.env.E2E_PROXY_SHARED_SECRET ??= randomBytes(32).toString("hex");

export default defineConfig({
  testDir: "./e2e",
  globalTeardown: "./scripts/e2e-cleanup.mts",
  timeout: 60000,
  expect: { timeout: 10000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: { baseURL: "http://127.0.0.1:4173", trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    { command: "node --env-file-if-exists=backend/.env --import tsx scripts/e2e-server.mts", url: "http://127.0.0.1:3101/health", timeout: 120000, reuseExistingServer: false },
    { command: "npm run build && npm exec --workspace web -- vite preview --host 127.0.0.1 --port 4173 --strictPort", url: "http://127.0.0.1:4173", timeout: 120000, env: { E2E_API_ORIGIN: "http://127.0.0.1:3101" }, reuseExistingServer: false }
  ]
});
