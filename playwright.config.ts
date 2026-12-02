import { defineConfig, devices } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT_WEB = 5173;
const PORT_SERVER = 8080;
const BASE_URL = `http://localhost:${PORT_WEB}`;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["github"], ["list"]] : [["list"]],
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // Use system Chrome (Chromium-based) to avoid large browser downloads.
        // Falls back to Playwright-managed Chromium if channel is unavailable.
        channel: "chrome",
      },
    },
  ],
  webServer: [
    {
      // Use production build + preview instead of the Vite dev server to avoid
      // dev optimizer / Worker on-demand compilation race conditions.
      command: "npm run build:web && npm run preview:e2e --workspace @billiards/web",
      port: PORT_WEB,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: {
        // Keep sandbox safe-delete shim disabled for consistency with prior runs.
        CODEBUDDY_SAFE_DELETE_ENABLED: "0",
      },
    },
    {
      command: "npm run start:server",
      port: PORT_SERVER,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: {
        PORT: String(PORT_SERVER),
        ALLOWED_ORIGINS: `${BASE_URL},http://127.0.0.1:${PORT_WEB}`,
        DATA_DIR: join(tmpdir(), "billiards-e2e-data"),
        CODEBUDDY_SAFE_DELETE_ENABLED: "0",
      },
    },
  ],
});
