import { expect, test, type Page } from "@playwright/test";
import { grant, passQuiz, signIn, testEmail } from "./helpers";

// Plan item T1 (plan for Phase 2, section 7.5): the lessons of a course are closed until
// the previous course of the track is done, or the course itself is; "done" is a passed
// quiz. The main server runs with `course-locks` on (playwright.config.ts). Only Course 1
// has lessons, so a locked course here is one with none: its lesson addresses redirect to
// its course page while it is locked, and give not-found once it is open. A locked course
// with lessons and the tests route of one are on the fixture server
// (e2e/course-locks.fixture.spec.ts); passing a quiz in the browser needs the quiz page
// (item QZ2). With the flag off nothing is locked:
// that is proved by the unit and database tests (tests/lesson-endpoints.test.ts,
// src/server/course-locks.db.test.ts), since one server runs with one set of flags.
const first = "w01-python-that-runs-unattended";
const second = "w02-async-concurrency-profiling";
const third = "w03-data-tooling-pandas-polars-duckdb";
const fourth = "w04-pytorch-from-zero";
const lesson = (locale: string, id: string, n: number | string = 1) =>
  `/${locale}/courses/${id}/lessons/${n}`;

/** A new learner enrolled in the Frontier track; answers their address. */
async function learner(page: Page, name: string) {
  const email = testEmail(`locks-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });
  return email;
}

/** Opens a lesson address and expects to land on that course's page. */
async function redirectsToCourse(page: Page, locale: string, id: string, n: number | string = 1) {
  const response = await page.goto(lesson(locale, id, n));
  await expect(page).toHaveURL(new RegExp(`/${locale}/courses/${id}$`));
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** Opens a lesson address of an open course that has no lessons: the not-found page. */
async function notFound(page: Page, id: string) {
  const response = await page.goto(lesson("en", id));
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
}

test("a locked course's lesson address, opened directly, leads to its course page, in every locale; the first course stays open", async ({
  page,
}, testInfo) => {
  await learner(page, `locked-${testInfo.project.name}`);
  await redirectsToCourse(page, "en", second);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Async, concurrency, profiling");
  // Any lesson number: nothing about which lessons a locked course has.
  await redirectsToCourse(page, "en", second, 99);
  await redirectsToCourse(page, "en", second, "abc");
  await redirectsToCourse(page, "ru", second);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Async, конкурентность, профилирование",
  );
  await redirectsToCourse(page, "uz", fourth);
  // No sideways scroll on the page the learner lands on.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  // The first course of the track is never locked.
  const open = await page.goto(lesson("en", first, 2));
  expect(open?.status()).toBe(200);
  await expect(page).toHaveURL(new RegExp(`/lessons/2$`));
  // A course the learner may not open is still not-found, not a redirect.
  const closed = await page.goto(lesson("en", "w99-no-such-course"));
  expect(closed?.status()).toBe(404);
});

test("a pass of the first course's quiz opens the second, and only the second", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `chain-${testInfo.project.name}`);
  await redirectsToCourse(page, "en", second);
  await passQuiz(email, first);
  // Course 2 is open now; it has no lessons yet, so its lesson address is not-found.
  await notFound(page, second);
  await redirectsToCourse(page, "en", third);
});

test("test-out: a pass of a later course's own quiz opens it and the next, never the ones before", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `testout-${testInfo.project.name}`);
  await passQuiz(email, third);
  await notFound(page, third);
  await notFound(page, fourth);
  await redirectsToCourse(page, "en", second);
  // The first course is open whatever is passed.
  const open = await page.goto(lesson("en", first));
  expect(open?.status()).toBe(200);
});

test("an admin is never locked", async ({ page }, testInfo) => {
  const email = testEmail(`locks-admin-${testInfo.project.name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { admin: true });
  await notFound(page, second);
  await notFound(page, fourth);
});
