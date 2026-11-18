import "dotenv/config";
import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.PORT ?? 3000);
const baseURL = `http://localhost:${port}`;
const isCI = Boolean(process.env.CI);

export const MAGIC_LINK_DIR = ".tmp/magic-links";

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : "list",
  // The dev server compiles routes on first hit, so allow for cold starts.
  expect: { timeout: 15_000 },
  use: { baseURL, trace: "on-first-retry" },
  // SPEC section 14: journeys must pass on desktop and on a phone in portrait.
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    // CI tests the production build; locally the dev server is faster to start.
    command: isCI ? "pnpm build && pnpm start" : "pnpm dev",
    url: `${baseURL}/api/health`,
    reuseExistingServer: !isCI,
    timeout: 180_000,
    env: {
      APP_ENV: "test",
      MAGIC_LINK_DIR,
      AUTH_URL: baseURL,
      AUTH_RESEND_KEY: "",
      PORT: String(port),
    },
  },
});
