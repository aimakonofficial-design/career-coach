import "dotenv/config";
import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.PORT ?? 3000);
const baseURL = `http://localhost:${port}`;
const isCI = Boolean(process.env.CI);

export const MAGIC_LINK_DIR = ".tmp/magic-links";

// One id per run of the suite. It is set here, in the process that starts the run, and
// the worker processes inherit it: every test user of this run is `e2e-<run id>-…`, so
// a run cleans up only after itself and never deletes the users of a run next to it.
process.env.E2E_RUN_ID ??= Math.random().toString(36).slice(2, 10);
export const RUN_ID = process.env.E2E_RUN_ID;

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  fullyParallel: true,
  forbidOnly: isCI,
  // Never retry in CI: a test that fails there must fail the run. Locally one retry (two
  // attempts) is allowed while the intermittent dev-server failure is traced (issue #11);
  // the first failure keeps its screenshot and trace, and the list reporter names the test.
  retries: isCI ? 0 : 1,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : "list",
  // The dev server compiles routes on first hit, so allow for cold starts.
  expect: { timeout: 15_000 },
  use: { baseURL, trace: "retain-on-failure", screenshot: "only-on-failure" },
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
