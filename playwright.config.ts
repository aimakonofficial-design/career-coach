import "dotenv/config";
import { randomBytes } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.PORT ?? 3000);
const baseURL = `http://localhost:${port}`;
const isCI = Boolean(process.env.CI);

export const MAGIC_LINK_DIR = ".tmp/magic-links";
export const E2E_RESULTS = ".tmp/e2e-results.json";

// One id per run of the suite. It is set here, in the process that starts the run, and
// the worker processes inherit it: every test user of this run is `e2e-<run id>-…`, so
// a run cleans up only after itself and never deletes the users of a run next to it.
process.env.E2E_RUN_ID ??= randomBytes(4).toString("hex");
export const RUN_ID = process.env.E2E_RUN_ID;
// An id set by hand must look like a generated one. A dash would make this run's pattern
// match the users of a run whose id merely starts the same way; an empty id or capital
// letters would stop the run from finding its own users.
if (!/^[a-z0-9]{6,32}$/.test(RUN_ID)) {
  throw new Error("E2E_RUN_ID must be 6 to 32 lower-case letters or digits (or leave it unset)");
}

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
  // One worker in CI, pinned: a larger runner would otherwise run more at once, and the
  // runner's journeys time out under that load (seen locally with three engines at once).
  workers: isCI ? 1 : undefined,
  // The JSON report is read by scripts/ci/no-skipped-runner-tests.ts after the run.
  reporter: isCI
    ? [["github"], ["html", { open: "never" }], ["json", { outputFile: E2E_RESULTS }]]
    : "list",
  // The dev server compiles routes on first hit, so allow for cold starts.
  expect: { timeout: 15_000 },
  use: { baseURL, trace: "retain-on-failure", screenshot: "only-on-failure" },
  // SPEC section 14: journeys must pass on desktop and on a phone in portrait.
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
    // The runner in the other two engines (plan phase 2, section 11.4): its spec only.
    {
      name: "runner-firefox",
      testMatch: "runner*.spec.ts",
      use: { ...devices["Desktop Firefox"] },
    },
    { name: "runner-webkit", testMatch: "runner*.spec.ts", use: { ...devices["Desktop Safari"] } },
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
      // The main server runs with the course lock on (plan for Phase 2, section 11.5).
      FEATURE_FLAGS: "course-locks",
    },
  },
});
