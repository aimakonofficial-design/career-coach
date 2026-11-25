import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test as base } from "@playwright/test";
import { FIXTURE_URL, MAIN_URL } from "../playwright.config";

/**
 * `test` for the fixture server's journeys (`*.fixture.spec.ts`, plan item FX1). Before
 * every test it checks that the project's address is the fixture server's, so a fixture
 * journey cannot run against the main server by accident (tests/e2e-servers.test.ts
 * requires every fixture spec to import `test` from here). A journey that also asks the
 * main server names it explicitly, with `MAIN_URL`.
 */
export const test = base.extend<{ fixtureServer: void }>({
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
