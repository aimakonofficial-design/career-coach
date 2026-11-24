import { readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, fixtureScreens, FIXTURE_URL, MAIN_URL, test } from "./fixture-test";
import { grant, signIn, testEmail } from "./helpers";

// Plan item FX1, its smoke case: two servers, one build. The fixture server serves the
// fixture content and none of the real content; the main server the real content and none
// of the fixture's. One learner, enrolled in both tracks, asks each for a lesson's tests.
const fixtureCourse = "w01-fixture-first";
const realCourse = "w01-python-that-runs-unattended";
const testsUrl = (id: string, n: number) => `/api/courses/${id}/lessons/${n}/tests?locale=en`;
const NOT_FOUND = { status: 404, body: '{"error":"not_found"}', cache: "private, no-store" };

const realTests = (
  JSON.parse(
    readFileSync(
      path.resolve(__dirname, `../content/courses/${realCourse}/screens.en.json`),
      "utf8",
    ),
  ) as { exercise: { tests: string } | null }[]
)[1]!.exercise!.tests;

/** A fetch() made by the page itself, from the origin it is on, with the browser's headers. */
function ask(page: Page, url: string) {
  return page.evaluate(async (address) => {
    const response = await fetch(address);
    return {
      status: response.status,
      body: await response.text(),
      cache: response.headers.get("cache-control"),
    };
  }, url);
}

test("an enrolled learner gets the fixture course's tests from the fixture server and Course 1's from the main server", async ({
  page,
}, testInfo) => {
  const email = testEmail(`fixture-smoke-${testInfo.project.name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "fixture" });
  await grant(email, { track: "frontier" });

  // The fixture server: this project's own address.
  await page.goto(`/en/courses/${fixtureCourse}/lessons/2`);
  expect(new URL(page.url()).origin).toBe(FIXTURE_URL);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Tripling a number");
  const fixture = await ask(page, testsUrl(fixtureCourse, 2));
  expect(fixture).toMatchObject({ status: 200, cache: "private, no-store" });
  expect((JSON.parse(fixture.body) as { tests: string }).tests).toBe(
    fixtureScreens(fixtureCourse)[1]!.exercise!.tests,
  );
  // It has nothing of the real content.
  expect(await ask(page, testsUrl(realCourse, 2))).toEqual(NOT_FOUND);

  // The main server, named explicitly; the session cookie is the same (one host, one database).
  await page.goto(`${MAIN_URL}/en/courses/${realCourse}/lessons/2`);
  expect(new URL(page.url()).origin).toBe(MAIN_URL);
  await expect(page).toHaveURL(/\/lessons\/2$/);
  const main = await ask(page, testsUrl(realCourse, 2));
  expect(main).toMatchObject({ status: 200, cache: "private, no-store" });
  expect((JSON.parse(main.body) as { tests: string }).tests).toBe(realTests);
  // It has nothing of the fixture content.
  expect(await ask(page, testsUrl(fixtureCourse, 2))).toEqual(NOT_FOUND);
});
