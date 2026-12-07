import type { Page } from "@playwright/test";
import { withTestDatabase } from "./database";
import { expect, fixtureScreens, leaked, lessonPieces, test } from "./fixture-test";
import { filledControls as filled, grant, passQuiz, signIn, testEmail } from "./helpers";

// Plan items T2b and T2c on the fixture server, which runs with `course-locks` on: a locked
// course on the path that has lessons (none of the real content's locked courses has any), its
// total from the content and no count of its own; then the first course's pass opens it, and
// the "Where you are" box follows. The fixture track has one part and two courses, of four and
// three lessons.
const first = "w01-fixture-first";
const second = "w02-fixture-second";

const row = (page: Page, id: string) =>
  page
    .getByRole("main")
    .locator("li")
    .filter({ has: page.locator(`a[href$="/courses/${id}"]`) });
const box = (page: Page) => page.getByRole("main").getByRole("region", { name: "Where you are" });

async function learner(page: Page, name: string) {
  const email = testEmail(name);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "fixture" });
  return email;
}

test("a locked course with lessons shows the lock, Test out available and its total; the first course's pass opens it", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `fixture-path-${testInfo.project.name}`);

  await page.goto("/en/path");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your path: Fixture track");
  expect(
    await page
      .locator("main details")
      .evaluateAll((all) => all.map((d) => (d as HTMLDetailsElement).open)),
  ).toEqual([true]);
  await expect(row(page, first)).toContainText("Active");
  await expect(row(page, first)).toContainText("4 lessons");
  await expect(row(page, second)).toContainText("Locked");
  await expect(row(page, second)).toContainText("Test out available");
  await expect(row(page, second)).toContainText("3 lessons");
  await expect(row(page, second)).not.toContainText("of 3");
  await expect(row(page, second).getByRole("link")).toHaveCount(1);
  expect(await filled(page)).toEqual(["Start: Lesson 1 · Tripling, the idea"]);

  // In Russian, the titles are the course files' own.
  await page.goto("/ru/path");
  await expect(row(page, second).getByRole("link")).toHaveAccessibleName(
    "2 · Второй тестовый курс",
  );
  await expect(row(page, second)).toContainText("Закрыт");
  await expect(row(page, second)).toContainText("3 урока");

  await passQuiz(email, first);
  await page.goto("/en/path");
  // The course done and the next one opened, with nothing of it started: Start.
  await expect(box(page)).toContainText(
    "Course 1 is done. Next: Course 2 · Fixture second course.",
  );
  expect(await filled(page)).toEqual(["Start: Lesson 1 · Squares, the idea"]);
  await box(page).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/en/courses/${second}/lessons/1$`));
  await page.goto("/en/path");
  await expect(row(page, first)).toContainText("✓ Done by quiz");
  await expect(row(page, second)).not.toContainText("Locked");
  await expect(row(page, second)).toContainText("Active");
  await expect(row(page, second)).toContainText("3 lessons");
  await row(page, second).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/en/courses/${second}$`));
  await expect(page.getByTestId("course-progress")).toContainText("0 of 3 lessons done");

  // Every course done: one sentence and no filled control; the rows are the way on.
  await passQuiz(email, second);
  await page.goto("/en/path");
  await expect(box(page)).toContainText("Every course in this track is done.");
  await expect(box(page).getByRole("link")).toHaveCount(0);
  expect(await filled(page)).toEqual([]);
  await expect(row(page, second)).toContainText("✓ Done by quiz");
});

test("a course done with the next one already started: the box says so and Continue leads to its first lesson not completed", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `fixture-path-started-${testInfo.project.name}`);
  // Lesson 1 of the second course read, ten minutes ago; then the first course's quiz passed,
  // the newest activity (#167, reviewer S1 on #164: "next-course" with "started").
  await withTestDatabase(async (client) => {
    const done = await client.query(
      `INSERT INTO lesson_progress (id, user_id, course_id, screen_index, status, completed_at,
         updated_at, activity_at)
       SELECT gen_random_uuid()::text, id, $2, 1, 'completed', timezone('UTC', now()),
         timezone('UTC', now()) - interval '10 minutes',
         timezone('UTC', now()) - interval '10 minutes'
       FROM users WHERE email = $1`,
      [email, second],
    );
    expect(done.rowCount).toBe(1);
  });
  await passQuiz(email, first);
  await page.goto("/en/path");
  await expect(box(page)).toContainText(
    "Course 1 is done. Next: Course 2 · Fixture second course.",
  );
  const title = fixtureScreens(second, "en")[1]!.title;
  expect(await filled(page)).toEqual([`Continue: Lesson 2 · ${title}`]);
  await box(page).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/en/courses/${second}/lessons/2$`));
  await page.goto("/en/path");
  await expect(row(page, second)).toContainText("1 of 3 lessons done");
});

test("the path is private, no-store, and neither its HTML nor its RSC answer holds anything of the locked course's lessons, in English and Russian; the same check finds the lesson title once it opens", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `fixture-path-leak-${testInfo.project.name}`);
  // Everything of the locked course's lessons, their titles included: the path shows none.
  const pieces = [...lessonPieces(second, "en"), ...lessonPieces(second, "ru")];
  expect(pieces.length).toBeGreaterThan(20);
  const answers = async (path: string) => {
    const html = await page.request.get(path);
    const rsc = await page.request.get(path, { headers: { RSC: "1" } });
    expect(html.status(), path).toBe(200);
    expect(rsc.headers()["content-type"], path).toMatch(/^text\/x-component/);
    for (const answer of [html, rsc]) {
      const cache = answer.headers()["cache-control"] ?? "";
      expect(cache, path).toMatch(/(^|[\s,])private([\s,]|$)/);
      expect(cache, path).toMatch(/(^|[\s,])no-store([\s,]|$)/);
    }
    return [await html.text(), await rsc.text()];
  };
  for (const locale of ["en", "ru"]) {
    const [html = "", rsc = ""] = await answers(`/${locale}/path`);
    expect(html, locale).toContain(
      locale === "en" ? "Fixture second course" : "Второй тестовый курс",
    );
    expect(leaked(pieces, html), `${locale} HTML`).toEqual([]);
    expect(leaked(pieces, rsc), `${locale} RSC`).toEqual([]);
  }
  // The control: once the course is open, the box names its first lesson, and the check finds it.
  await passQuiz(email, first);
  for (const locale of ["en", "ru"]) {
    const title = fixtureScreens(second, locale)[0]!.title;
    const [html = "", rsc = ""] = await answers(`/${locale}/path`);
    expect(leaked([title], html), `${locale} HTML`).toEqual([title]);
    expect(leaked([title], rsc), `${locale} RSC`).toEqual([title]);
  }
});
