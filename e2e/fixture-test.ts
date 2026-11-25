import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test as base, type TestInfo } from "@playwright/test";
import { CLIENT_HEADER, FIXTURE_URL, MAIN_URL, RUN_ID } from "../playwright.config";

/**
 * `test` for the fixture server's journeys (`*.fixture.spec.ts`, plan item FX1). Before
 * every test it checks that the project's address is the fixture server's, so a fixture
 * journey cannot run against the main server by accident (tests/e2e-servers.test.ts
 * requires every fixture spec to import `test` from here). A journey that also asks the
 * main server names it explicitly, with `MAIN_URL`.
 */
export const test = base.extend<{ fixtureServer: void }>({
  // The fixture server counts sign-in emails per client address, read from CLIENT_HEADER:
  // each test is its own client, named after the run, so no test and no other run can use
  // up its allowance (plan for Phase 2, section 6.1).
  extraHTTPHeaders: async ({ extraHTTPHeaders }, provide, testInfo) => {
    await provide({ ...extraHTTPHeaders, [CLIENT_HEADER]: clientOf(testRun(testInfo)) });
  },
  fixtureServer: [
    async ({ baseURL }, use) => {
      expect(baseURL, "a fixture journey runs only against the fixture server").toBe(FIXTURE_URL);
      expect(FIXTURE_URL).not.toBe(MAIN_URL);
      await use();
    },
    { auto: true },
  ],
});
export { expect, FIXTURE_URL, MAIN_URL };

/**
 * A client address for the fixture server's sign-in limit, unique to this run and `name`:
 * an IPv6 address in the documentation range 2001:db8::/32 whose /64 (what the limit
 * counts) comes from a hash of both, since the limit takes only a bare address.
 */
export const clientOf = (name: string) => {
  const hex = createHash("sha256").update(`${RUN_ID}\u0000${name}`).digest("hex");
  return `2001:db8:${hex.slice(0, 4)}:${hex.slice(4, 8)}::1`;
};

/** This test in this run, also when it is repeated (`--repeat-each`): a name of its own. */
export const testRun = (testInfo: TestInfo) => `${testInfo.testId}-${testInfo.repeatEachIndex}`;

type Screen = {
  title: string;
  concept: string;
  hook?: string;
  example: { code: string; explain: string[] } | null;
  exercise: {
    instructions: string[];
    starter: string;
    solution: string;
    tests: string;
    checks: string;
  } | null;
};

/** A fixture course's lessons as written (tests/fixtures/content/e2e), in one locale. */
export const fixtureScreens = (course: string, locale = "en"): Screen[] =>
  JSON.parse(
    readFileSync(
      path.resolve(
        __dirname,
        `../tests/fixtures/content/e2e/courses/${course}/screens.${locale}.json`,
      ),
      "utf8",
    ),
  ) as Screen[];
