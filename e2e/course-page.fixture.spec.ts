import type { Page } from "@playwright/test";
import { expect, fixtureFingerprints, leaked, lessonPieces, test } from "./fixture-test";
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

/** The links the page may not have before QZ2, J1 and X1 (architect's ruling on #154, 2.4). */
async function noLinkToMissingPages(page: Page) {
  const hrefs = await page
    .getByRole("link")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
  expect(hrefs.length).toBeGreaterThan(0);
  expect(hrefs.filter((href) => /\/(quiz|project)$|\/practice\//.test(href))).toEqual([]);
}

test("a locked course shows its outline, the lock and Test out available; a lesson is not a link, and clicking it leaves the reason in view; the first course's pass opens it", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `locked-${testInfo.project.name}`);
  await page.goto(coursePath());
  const locked = page.getByTestId("course-locked");
  await expect(locked).toContainText("Locked");
  await expect(locked).toContainText("Test out available");
  await expect(locked).toHaveAttribute("aria-label", "Course status");
  await expect(locked).toContainText(
    "The lessons open once you pass the quiz of “Fixture first course”.",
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
  await noLinkToMissingPages(page);
  // A learner who clicks a lesson stays here, with why it is closed in view.
  await lessons(page).nth(1).getByText("Squaring a number").click();
  await expect(page).toHaveURL(new RegExp(`${coursePath()}$`));
  await expect(locked).toBeInViewport();

  // A phone at 360 px: no sideways scroll, and every link of the page at least 44 px tall,
  // the link to the previous course included.
  await page.setViewportSize({ width: 360, height: 780 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  for (const link of await page.getByRole("main").getByRole("link").all()) {
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }

  await page.goto(coursePath("ru"));
  await expect(page.getByTestId("course-locked")).toContainText("Закрыт");
  await expect(page.getByTestId("course-locked")).toContainText("Можно сдать тест сразу");
  await expect(page.getByTestId("course-locked")).toContainText(
    "Уроки откроются, когда вы сдадите тест курса «Первый тестовый курс».",
  );
  await expect(lessons(page).first()).toContainText("Закрыт");
  // The way on: the previous course's title is a link to its page.
  const way = page.getByTestId("course-locked").getByRole("link", { name: "Первый тестовый курс" });
  await way.click();
  await expect(page).toHaveURL(new RegExp(`/ru/courses/${first}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Первый тестовый курс");
  // In Uzbek the fixture has no translation: the title is English, and its link says so.
  await page.goto(coursePath("uz"));
  await expect(
    page.getByTestId("course-locked").getByRole("link", { name: "Fixture first course" }),
  ).toHaveAttribute("lang", "en");

  // The first course's quiz passed: the lessons are links, with the learner's progress.
  await passQuiz(email, first);
  await page.goto(coursePath());
  await expect(page.getByTestId("course-locked")).toHaveCount(0);
  await expect(lessons(page).getByRole("link")).toHaveCount(3);
  await expect(page.getByText("0 of 3 lessons done")).toBeVisible();
  await expect(page.getByRole("link", { name: /^Continue: Lesson 1/ })).toBeVisible();
  await noLinkToMissingPages(page);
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

test("a locked course page holds nothing of its lessons but their titles, in its HTML or its RSC answer, in English and Russian; the same check finds them on an open lesson", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `leak-${testInfo.project.name}`);
  // Everything of the lessons but their titles (the outline shows those), and every
  // fingerprint of the course (they never leave the server).
  const pieces = [
    ...lessonPieces(second, "en", { titles: false }),
    ...lessonPieces(second, "ru", { titles: false }),
  ];
  const fingerprints = fixtureFingerprints(second);
  expect(pieces.length).toBeGreaterThan(20);
  expect(fingerprints.length).toBeGreaterThan(10);
  const answers = async (path: string) => {
    const html = await page.request.get(path);
    const rsc = await page.request.get(path, { headers: { RSC: "1" } });
    expect(html.status(), path).toBe(200);
    expect(rsc.headers()["content-type"], path).toMatch(/^text\/x-component/);
    return [await html.text(), await rsc.text()];
  };
  for (const locale of ["en", "ru"]) {
    const [html = "", rsc = ""] = await answers(coursePath(locale));
    expect(html, locale).toContain(locale === "en" ? "Squaring a number" : "Квадрат числа");
    for (const [where, text] of [
      ["HTML", html],
      ["RSC", rsc],
    ] as const) {
      expect(leaked(pieces, text), `${locale} ${where}`).toEqual([]);
      expect(leaked(fingerprints, text), `${locale} ${where}`).toEqual([]);
    }
  }
  // The control: once the course is open, an open lesson's answers carry the same pieces.
  await passQuiz(email, first);
  for (const locale of ["en", "ru"]) {
    const [html = "", rsc = ""] = await answers(`/${locale}/courses/${second}/lessons/2`);
    expect(leaked(pieces, html).length, `${locale} HTML`).toBeGreaterThan(3);
    expect(leaked(pieces, rsc).length, `${locale} RSC`).toBeGreaterThan(3);
  }
});
