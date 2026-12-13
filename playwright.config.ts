import "dotenv/config";
import { randomBytes } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.PORT ?? 3000);
const baseURL = `http://localhost:${port}`;
const isCI = Boolean(process.env.CI);

// Two servers (plan for Phase 2, section 11.5; item FX1): the main one with the real content,
// and the fixture server, the same production build started again on the next port with
// the content compiled from tests/fixtures/content/e2e. Specs for the fixture server are
// named *.fixture.spec.ts; only the fixture projects run them, and only they run there.
export const MAIN_URL = baseURL;
export const FIXTURE_URL = `http://localhost:${port + 1}`;
export const FIXTURE_SPECS = "**/*.fixture.spec.ts";
// The runner's specs (plan 11.4) run in their own four projects: Chromium on a desktop and
// on a phone, Firefox and WebKit. desktop and mobile ignore them, so each spec file runs in
// exactly one project of each Chromium pair (plan item CI2; tests/ci-skipped-tests.test.ts).
export const RUNNER_SPECS = "runner*.spec.ts";
// The two lesson spec files run in their own projects, desktop-lesson and mobile-lesson, and
// CI jobs (plan item CI6; decision 0029). This one list is their testMatch, desktop's and
// mobile's testIgnore, and the files scripts/ci/no-skipped-lesson-tests.ts judges.
export const LESSON_SPECS = ["lesson-run.spec.ts", "lesson-drafts.spec.ts"];
// One object per device: a lesson project differs from its parent in its name and files only.
const DESKTOP = { use: { ...devices["Desktop Chrome"] } };
const MOBILE = { use: { ...devices["Pixel 7"] } };
/**
 * The fixture server's fixed clock (TEST_NOW). Far in the future (SI1): the main server, on
 * the real clock, deletes sign-in counts whose window started a day before its own time,
 * and the two servers share the table; a past date would let it delete the fixture's.
 */
export const FIXTURE_NOW = "2099-11-24T09:00:00Z";

/**
 * The sign-in limit (plan for Phase 2, section 6.1). The fixture server reads the client's
 * address from this test header, and every fixture journey sends its own value, a bare
 * address in a documentation range (see e2e/fixture-test.ts; the limit takes nothing else),
 * so journeys and runs never use up one another's allowance. Not X-Forwarded-For: the test
 * stage refuses it (decision 0018), and `next start` keeps a value a client sends. It
 * keeps the default counts per address and per client address; the site's count is high
 * there (the unit and database tests cover it). The main server has high counts for all.
 */
export const CLIENT_HEADER = "x-e2e-client";
const MAIN_SIGN_IN_LIMITS =
  "address-15m=100000,address-day=100000,ip-hour=100000,global-hour=100000";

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
  // attempts), by the owner's decision while issue #11 (intermittent failures of local runs,
  // first seen against the dev server) stays open (docs/decisions/0008, item 13); the first
  // failure keeps its screenshot and trace, and the list reporter names the test.
  retries: isCI ? 0 : 1,
  // One worker in CI, pinned: a larger runner would otherwise run more at once, and the
  // runner's journeys time out under that load (seen locally with three engines at once).
  workers: isCI ? 1 : undefined,
  // The JSON report is read after the run by scripts/ci/no-skipped-runner-tests.ts and
  // scripts/ci/no-skipped-fixture-tests.ts. The last one prints each test's duration and the
  // slowest tests (plan item CI5); it writes no file and never changes the run's result.
  reporter: isCI
    ? [
        ["github"],
        ["html", { open: "never" }],
        ["json", { outputFile: E2E_RESULTS }],
        ["./scripts/ci/durations-reporter.ts"],
      ]
    : "list",
  expect: { timeout: 15_000 },
  use: { baseURL, trace: "retain-on-failure", screenshot: "only-on-failure" },
  // SPEC section 14: journeys must pass on desktop and on a phone in portrait.
  projects: [
    { name: "desktop", ...DESKTOP, testIgnore: [FIXTURE_SPECS, RUNNER_SPECS, ...LESSON_SPECS] },
    { name: "desktop-lesson", ...DESKTOP, testMatch: LESSON_SPECS },
    { name: "mobile", ...MOBILE, testIgnore: [FIXTURE_SPECS, RUNNER_SPECS, ...LESSON_SPECS] },
    { name: "mobile-lesson", ...MOBILE, testMatch: LESSON_SPECS },
    // The runner's specs in Chromium (in CI their own job, plan item CI2) and in the other
    // two engines (plan phase 2, section 11.4).
    {
      name: "runner-desktop",
      testMatch: RUNNER_SPECS,
      use: { ...devices["Desktop Chrome"] },
      testIgnore: FIXTURE_SPECS,
    },
    {
      name: "runner-mobile",
      testMatch: RUNNER_SPECS,
      use: { ...devices["Pixel 7"] },
      testIgnore: FIXTURE_SPECS,
    },
    {
      name: "runner-firefox",
      testMatch: RUNNER_SPECS,
      use: { ...devices["Desktop Firefox"] },
      testIgnore: FIXTURE_SPECS,
    },
    {
      name: "runner-webkit",
      testMatch: RUNNER_SPECS,
      use: { ...devices["Desktop Safari"] },
      testIgnore: FIXTURE_SPECS,
    },
    // The fixture server's journeys, on desktop and on a phone, against its own address.
    {
      name: "fixture-desktop",
      testMatch: FIXTURE_SPECS,
      use: { ...devices["Desktop Chrome"], baseURL: FIXTURE_URL },
    },
    {
      name: "fixture-mobile",
      testMatch: FIXTURE_SPECS,
      use: { ...devices["Pixel 7"], baseURL: FIXTURE_URL },
    },
  ],
  // Started in this order, one after the other. Both run the production build, locally
  // too: the fixture server is a second start of the build the first one makes, and a dev
  // server could not share .next with it. The test-only variables are set (or emptied) on
  // each, so that nothing in the shell or .env can give the main server the fixture's.
  webServer: [
    {
      command: "pnpm content:build-fixture && pnpm build && pnpm start",
      url: `${baseURL}/api/health`,
      reuseExistingServer: !isCI,
      timeout: 180_000,
      env: {
        APP_ENV: "test",
        MAGIC_LINK_DIR,
        AUTH_URL: baseURL,
        APP_ORIGIN: baseURL,
        AUTH_RESEND_KEY: "",
        PORT: String(port),
        // The main server runs with the course lock on (plan for Phase 2, section 11.5).
        FEATURE_FLAGS: "course-locks",
        CONTENT_DIR: "",
        TEST_NOW: "",
        SIGN_IN_LIMITS: MAIN_SIGN_IN_LIMITS,
        CLIENT_IP_HEADER: "",
        SIGN_IN_LIMIT_KEY: "",
      },
    },
    {
      // No build: the same .next, started again with the fixture content (plan 11.5).
      command: "pnpm start",
      url: `${FIXTURE_URL}/api/health`,
      // Never reused, locally either: a process already on this port (a foreign one, or a
      // fixture server of an older build) fails the run at once ("is already used") instead
      // of serving the journeys something else (follow-up 5 of #104).
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        APP_ENV: "test",
        MAGIC_LINK_DIR,
        AUTH_URL: FIXTURE_URL,
        APP_ORIGIN: FIXTURE_URL,
        AUTH_RESEND_KEY: "",
        PORT: String(port + 1),
        FEATURE_FLAGS: "course-locks,landing-exercise",
        CONTENT_DIR: ".content-fixture",
        TEST_NOW: FIXTURE_NOW,
        SIGN_IN_LIMITS: "global-hour=100000",
        CLIENT_IP_HEADER: CLIENT_HEADER,
        SIGN_IN_LIMIT_KEY: "",
      },
    },
  ],
});
