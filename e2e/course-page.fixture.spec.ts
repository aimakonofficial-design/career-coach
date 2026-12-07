import type { Page } from "@playwright/test";
import { expect, fixtureScreens, test } from "./fixture-test";
import { grant, passQuiz, signIn, testEmail } from "./helpers";

// Plan item K1's check on the fixture server, which runs with `course-locks` on: "a locked
// fixture course shows the lock and 'Test out available'" (section 7.5), with lessons to
// list, unlike any locked course of the real content. The fixture track has two courses;
// the second is locked until the first one's quiz is passed, or its own (test-out). The quiz
// page is item QZ2's, so a pass is written by `passQuiz`, as `submitQuiz` would store it.
const first = "w01-fixture-first";
const second = "w02-fixture-second";
const coursePath = (locale = "en") => `/${locale}/courses/${second}`;

async function learner(page: Page, name: string) {
  const email = testEmail(`fixture-course-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "fixture" });
  return email;
}

const lessons = (page: Page) => page.locator('section[aria-labelledby="lessons-heading"] ol > li');

test("a locked course shows its outline, the lock and Test out available; a lesson is not a link, and clicking it leaves the reason in view; the first course's pass opens it", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `locked-${testInfo.project.name}`);
  await page.goto(coursePath());
  const locked = page.getByTestId("course-locked");
  await expect(locked).toContainText("Locked");
  await expect(locked).toContainText("Test out available");
  await expect(locked).toContainText(
    "The lessons open when the quiz of “Fixture first course” is passed.",
  );
  // The outline: every lesson's title, each marked locked, and none a link.
  await expect(lessons(page)).toHaveText([
    /Squares, the idea\s*Locked/,
    /Squaring a number\s*Locked/,
    /Sum of squares\s*Locked/,
  ]);
  await expect(lessons(page).getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Continue/ })).toHaveCount(0);
  // Nothing of a lesson but its title is on the page: no concept, starter or tests.
  const html = await page.content();
  for (const screen of fixtureScreens(second)) {
    expect(html).not.toContain(screen.concept.slice(0, 40));
    if (screen.exercise) expect(html).not.toContain(screen.exercise.tests.slice(0, 40));
  }
  // A learner who clicks a lesson stays here, with why it is closed in view.
  await lessons(page).nth(1).getByText("Squaring a number").click();
  await expect(page).toHaveURL(new RegExp(`${coursePath()}$`));
  await expect(locked).toBeInViewport();

  // A phone at 360 px: no sideways scroll, and every link at least 44 px tall.
  await page.setViewportSize({ width: 360, height: 780 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  await page.goto(coursePath("ru"));
  await expect(page.getByTestId("course-locked")).toContainText("Закрыт");
  await expect(page.getByTestId("course-locked")).toContainText("Можно сдать тест сразу");
  await expect(page.getByTestId("course-locked")).toContainText("«Первый тестовый курс»");
  await expect(lessons(page).first()).toContainText("Закрыт");

  // The first course's quiz passed: the lessons are links, with the learner's progress.
  await passQuiz(email, first);
  await page.goto(coursePath());
  await expect(page.getByTestId("course-locked")).toHaveCount(0);
  await expect(lessons(page).getByRole("link")).toHaveCount(3);
  await expect(page.getByText("0 of 3 lessons done")).toBeVisible();
  await expect(page.getByRole("link", { name: /^Continue: Lesson 1/ })).toBeVisible();
  for (const link of await page.getByRole("main").getByRole("link").all()) {
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
});

test("test-out: the locked course's own quiz passed with no lesson done reads Done by quiz, and its lessons open", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `testout-${testInfo.project.name}`);
  await passQuiz(email, second);
  await page.goto(coursePath());
  await expect(page.getByTestId("course-locked")).toHaveCount(0);
  await expect(page.getByTestId("course-finished")).toHaveText("Done by quiz");
  await expect(page.getByText("0 of 3 lessons done")).toBeVisible();
  await expect(lessons(page).getByRole("link")).toHaveCount(3);
  await expect(page.getByTestId("quiz-step")).toContainText("Passed");
  // Done: no lesson of this course is offered as the place to continue.
  await expect(page.getByRole("link", { name: /^Continue/ })).toHaveCount(0);
  // The first course is untouched by it.
  await page.goto(`/en/courses/${first}`);
  await expect(page.getByTestId("course-finished")).toHaveCount(0);
  await expect(page.getByText("0 of 4 lessons done")).toBeVisible();
});
