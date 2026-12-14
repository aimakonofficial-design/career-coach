import { expect, test, type Page } from "@playwright/test";
import { grant, passQuiz, signIn, testEmail } from "./helpers";
import { storeChecklist } from "./database";
import { expectWayBack, fitsAt } from "./project-page";

// Plan item J1b-1a (row J1b-1, the architect's split of 2026-12-13): the project page as it
// shows, on Course 1 of the real content, whose `project` is null (no outcomes; the fixture's
// journeys have them). Ticking is J1b-1b's: the learner's state here is written by the
// journey straight in the test database, never through the page. Runs in `desktop` and
// `mobile`.
const course = "w01-python-that-runs-unattended";
const next = "w02-async-concurrency-profiling";
const projectPath = (locale = "en") => `/${locale}/courses/${course}/project`;
// qa's `https://example.test/a?b=<x>&c=%41`, as stored: the repository shows only a link in
// the URL parser's own form, which writes `<x>` as `%3Cx%3E`. The apostrophe in the path is the
// other character the parser leaves raw (reviewer on #221). The page must escape the `'` and
// the `&` and must not decode the `%` escapes.
const LINK = "https://example.test/it's/a?b=%3Cx%3E&c=%41";

async function learner(page: Page, name: string) {
  const email = testEmail(`project-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });
  return email;
}

const items = (page: Page) => page.locator('section[aria-labelledby="checklist-heading"] ol > li');
const wayOn = (page: Page) => page.getByText(/quiz is not open yet|Quiz passed/);
const back = { locale: "en", courseId: course, name: "Back to course" };

test("nothing, some and every item done: the statuses, the count, a stored link as text, and Back to course filled in each", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `states-${testInfo.project.name}`);
  // The page never asks for the stored address: no preview, check or image.
  const toLink: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).hostname === "example.test") toLink.push(request.url());
  });

  await page.goto(projectPath());
  await expect(page).toHaveTitle(/^Project · Python that runs unattended/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Project");
  await expect(page.getByText("Course 1 · Python that runs unattended")).toBeVisible();
  await expect(page.getByRole("heading", { name: "What you will have at the end" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Checklist" })).toBeVisible();
  await expect(page.getByText("0 of 4 done", { exact: true })).toBeVisible();
  await expect(items(page)).toHaveText([
    /^LearnPython data model, iterators, generatorsNot done/,
    /^LearnType hints and pytestNot done/,
    /^LearnLogging, argparse, retriesNot done/,
    /^BuildResilient batch scriptNot done/,
  ]);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(wayOn(page)).toHaveText(
    "The course is done when its quiz is passed. The quiz is not open yet.",
  );
  await expectWayBack(page, { ...back, filled: "Back to course" });
  // Pressing it opens the course page (once, as qa asked).
  await page.getByRole("link", { name: "Back to course", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/en/courses/${course}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Python that runs unattended");

  // Some done; the build item unticked with its link kept (P3): the link still shows.
  await storeChecklist(email, course, { d01: { done: true }, d04: { done: false, href: LINK } });
  await page.goto(projectPath());
  await expect(page.getByText("1 of 4 done", { exact: true })).toBeVisible();
  await expect(page.getByTestId("item-d01")).toContainText("✓ Done");
  await expect(page.getByTestId("item-d04")).toContainText("Not done");
  const link = page.getByTestId("item-d04").getByRole("link", { name: LINK, exact: true });
  await expect(link).toBeVisible();
  // "Your link:" then the address, as text (a flex row: no space between them in the DOM).
  await expect(page.getByTestId("item-d04").getByText("Your link:", { exact: true })).toBeVisible();
  await expect(link).toHaveText(LINK);
  // A plain anchor, the address exactly as stored, in the same tab.
  await expect(link).toHaveAttribute("href", LINK);
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(link).not.toHaveAttribute("target", /.*/);
  const html = await (await page.request.get(projectPath())).text();
  // As served in the markup (the router's data in <script> holds it as a JS string): the
  // apostrophe and the ampersand escaped, the % escapes as stored.
  const markup = html.replace(/<script\b[\s\S]*?<\/script>/g, "");
  const served = "https://example.test/it&#x27;s/a?b=%3Cx%3E&amp;c=%41";
  expect(markup).toContain(`href="${served}"`);
  expect(markup).toContain(`>${served}<`);
  expect(markup).not.toContain("<x>");
  expect(markup).not.toContain("it's/a");
  await expect(page.getByTestId("item-d01").getByText("Your link:")).toHaveCount(0);
  await expectWayBack(page, { ...back, filled: "Back to course" });

  // Every item done: the other line, and still the filled Back to course.
  await storeChecklist(email, course, {
    d01: { done: true },
    d02: { done: true },
    d03: { done: true },
    d04: { done: true, href: LINK },
  });
  await page.goto(projectPath());
  await expect(page.getByText("4 of 4 done", { exact: true })).toBeVisible();
  await expect(items(page).getByText("✓ Done")).toHaveCount(4);
  await expect(wayOn(page)).toHaveText(
    "Every item is done. The course is done when its quiz is passed; the quiz is not open yet.",
  );
  await expectWayBack(page, { ...back, filled: "Back to course" });
  expect(toLink).toEqual([]);
});

test("the course done: Go to Course 2 is the one filled control, Back to course a plain link beside it (P5)", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `done-${testInfo.project.name}`);
  await storeChecklist(email, course, { d02: { done: true } });
  await passQuiz(email, course);
  await page.goto(projectPath());
  await expect(wayOn(page)).toHaveText("✓ Quiz passed. Course 1 is done.");
  await expect(page.getByText("1 of 4 done", { exact: true })).toBeVisible();
  await expectWayBack(page, { ...back, filled: "Go to Course 2" });
  const onward = page.getByRole("link", { name: "Go to Course 2", exact: true });
  await expect(onward).toHaveAttribute("href", `/en/courses/${next}`);
  await onward.click();
  await expect(page).toHaveURL(new RegExp(`/en/courses/${next}$`));
});

test("an admin's done course has no next course: Go to your path, with Back to course plain beside it", async ({
  page,
}, testInfo) => {
  const email = testEmail(`project-admin-${testInfo.project.name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { admin: true });
  await passQuiz(email, course);
  await page.goto(projectPath());
  await expect(wayOn(page)).toHaveText("✓ Quiz passed. Course 1 is done.");
  await expectWayBack(page, { ...back, filled: "Go to your path" });
  await page.getByRole("link", { name: "Go to your path", exact: true }).click();
  await expect(page).toHaveURL(/\/en\/path$/);
});

test("a course that is not open, or does not exist, answers the general not-found sentence (P6); the lesson page keeps its own", async ({
  page,
}, testInfo) => {
  // Signed in, enrolled in no track: Course 1 is not open to them.
  const email = testEmail(`project-closed-${testInfo.project.name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  for (const address of [projectPath(), "/en/courses/w99-no-such-course/project"]) {
    const response = await page.goto(address);
    expect(response?.status(), address).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
    await expect(page.getByText("This page does not exist or is not open to you.")).toBeVisible();
    await expect(page.getByText(/Python that runs unattended|Checklist/)).toHaveCount(0);
  }
  await grant(email, { track: "frontier" });
  await page.goto(`/en/courses/${course}/lessons/99`);
  await expect(
    page.getByText("This page does not exist, or the lesson number is out of range."),
  ).toBeVisible();
  // Signed out, the page sends to sign-in.
  await page.context().clearCookies();
  await page.goto(projectPath());
  await expect(page).toHaveURL(/\/en\/sign-in/);
});

test("Russian and Uzbek at 320 px: no sideways scroll, 44 px targets, the way back in each state; Uzbek says the course is in English", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const email = await learner(page, `fit-${testInfo.project.name}`);
  const long = `https://example.test/${"a-very-long-path-segment/".repeat(12)}end?x=1`;
  const names = {
    ru: { back: "К курсу", onward: "Перейти к курсу 2" },
    uz: { back: "Kursga qaytish", onward: "2-kursga o‘tish" },
  };
  for (const done of [false, true]) {
    await storeChecklist(email, course, {
      d01: { done: true },
      d04: { done: done, href: long },
    });
    if (done) await passQuiz(email, course);
    for (const locale of ["ru", "uz"] as const) {
      await page.setViewportSize({ width: 320, height: 800 });
      await page.goto(projectPath(locale));
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(page.getByTestId("fallback-notice")).toHaveCount(locale === "uz" ? 1 : 0);
      await expect(page.getByRole("link", { name: long })).toBeVisible();
      await fitsAt(page, 320);
      await expectWayBack(page, {
        locale,
        courseId: course,
        name: names[locale].back,
        filled: done ? names[locale].onward : names[locale].back,
      });
    }
  }
});
