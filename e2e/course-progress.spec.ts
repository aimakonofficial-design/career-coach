import { expect, test, type Page } from "@playwright/test";
import { withTestDatabase } from "./database";
import { grant, passQuiz, signIn, testEmail } from "./helpers";

// Plan item K1 (sections 7.0, 7.5 and 8): the course page shows the learner's own progress:
// the count and the bar, a mark per lesson, "Done" or "Done by quiz", Continue, the quiz
// step, and the locked state. On Course 1 as it is, on a desktop and on a phone; a locked
// course with lessons is on the fixture server (e2e/course-page.fixture.spec.ts).
const course = "w01-python-that-runs-unattended";
const coursePath = (locale = "en") => `/${locale}/courses/${course}`;
const RIGHT = "def countdown(n):\n    while n > 0:\n        yield n\n        n -= 1\n";

async function learner(page: Page, name: string) {
  const email = testEmail(`course-progress-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });
  return email;
}

/**
 * Test setup, straight in the test database, as `grant()` writes enrolments: a learner's row
 * on a lesson of Course 1, `minutes` after a fixed time. A completed row with a fingerprint
 * the content does not have is a lesson that "needs re-check" (plan section 11.5); a lesson
 * without an exercise has none.
 */
async function lessonRow(
  email: string,
  n: number,
  status: "started" | "completed",
  minutes: number,
  hash: string | null = null,
) {
  await withTestDatabase(async (client) => {
    const done = await client.query(
      `INSERT INTO lesson_progress (id, user_id, course_id, screen_index, content_hash, status,
         completed_at, updated_at, activity_at)
       SELECT gen_random_uuid()::text, id, $2, $3, $4, $5::"LessonStatus",
         CASE WHEN $5 = 'completed' THEN now() END, now() + make_interval(mins => $6),
         now() + make_interval(mins => $6)
       FROM users WHERE email = $1`,
      [email, course, n, hash, status, minutes],
    );
    expect(done.rowCount).toBe(1);
  });
}

const row = (page: Page, n: number) =>
  page.locator('section[aria-labelledby="lessons-heading"] ol > li').nth(n - 1);
const bar = (page: Page) => page.getByRole("progressbar");
const continueLink = (page: Page) => page.getByRole("link", { name: /^Continue: Lesson/ });

/** The text of every visible link and button whose background is the --primary token. */
function filled(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = "var(--primary)";
    document.body.append(probe);
    const primary = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [...document.querySelectorAll("a, button")]
      .filter((element) => {
        const box = element.getBoundingClientRect();
        return box.width > 0 && getComputedStyle(element).backgroundColor === primary;
      })
      .map((element) => element.textContent?.trim());
  });
}

/** The links the page may not have before QZ2, J1 and X1 (architect's ruling on #154, 2.4). */
async function noLinkToMissingPages(page: Page) {
  const hrefs = await page
    .getByRole("link")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
  expect(hrefs.length).toBeGreaterThan(0);
  expect(hrefs.filter((href) => /\/(quiz|project)$|\/practice\//.test(href))).toEqual([]);
}

/**
 * Continue's label is one element holding all its text (designer M1 on #154), and the
 * lesson's title in it starts on the label's first line or at the start of a line below.
 */
function oneLabel(page: Page) {
  return continueLink(page).evaluate((link) => {
    const label = link.firstElementChild;
    const name = label?.querySelector("span");
    if (link.children.length !== 1 || !label || !name) return false;
    if ([...link.childNodes].some((node) => node !== label)) return false;
    const first = label.getClientRects()[0];
    const start = name.getClientRects()[0];
    if (!first || !start) return false;
    return Math.abs(start.top - first.top) < 2 || Math.abs(start.left - first.left) < 2;
  });
}

async function fitsThePhone(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  for (const link of await page.getByRole("main").getByRole("link").all()) {
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
}

test("counts match after a pass: 0 of 11 and Continue to lesson 1, then a real pass of lesson 2 reads 1 of 11 on both pages and Continue leads to lesson 3", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await learner(page, `pass-${testInfo.project.name}`);
  await page.goto(coursePath());
  await expect(page.getByText("0 of 11 lessons done")).toBeVisible();
  await expect(bar(page)).toHaveAttribute("aria-valuenow", "0");
  await expect(bar(page)).toHaveAttribute("aria-valuemax", "11");
  await expect(bar(page)).toHaveAccessibleName("Lessons done");
  await expect(bar(page)).toHaveAttribute("aria-valuetext", "0 of 11 lessons done");
  await expect(continueLink(page)).toHaveText("Continue: Lesson 1 · What this week is about");
  await expect(row(page, 1).getByRole("link")).toHaveAttribute("aria-current", "step");
  await expect(row(page, 1)).toContainText("Current · continue");
  await expect(row(page, 2)).toContainText("Not started");
  await expect(page.getByTestId("quiz-step")).toContainText("Not passed yet");
  // Continue is the one filled control on the page.
  await expect.poll(() => filled(page)).toEqual([await continueLink(page).textContent()]);
  await noLinkToMissingPages(page);

  // A real pass of lesson 2, in the lesson page's own words.
  await page.goto(`${coursePath()}/lessons/2`);
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeEnabled();
  await page.getByRole("textbox", { name: "Your code" }).fill(RIGHT);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(
    page.getByText("✓ Lesson 2 done. That is 1 of 11 lessons in this course."),
  ).toBeVisible({ timeout: 90_000 });

  await page.goto(coursePath());
  await expect(page.getByText("1 of 11 lessons done")).toBeVisible();
  await expect(bar(page)).toHaveAttribute("aria-valuenow", "1");
  await expect(row(page, 2).getByRole("link")).toHaveAccessibleName(
    "2. Generators: one item at a time Done",
  );
  // Rule 2 of the resume target inside this course: after the lesson passed last, the first
  // one after it that is not completed.
  await expect(row(page, 3).getByRole("link")).toHaveAttribute("aria-current", "step");
  await expect(page.locator('[aria-current="step"]')).toHaveCount(1);
  // Progress is in the learner's terms: no percentage anywhere on the page.
  expect(await page.locator("body").innerText()).not.toMatch(/\d\s?%/);
  await fitsThePhone(page);
  await continueLink(page).click();
  await expect(page).toHaveURL(/\/lessons\/3$/);

  // The same count in the other two languages (Russian has its own plural forms).
  await page.goto(coursePath("ru"));
  await expect(page.getByText("Пройдено 1 из 11 уроков")).toBeVisible();
  await expect(page.getByRole("link", { name: /^Продолжить: урок 3/ })).toBeVisible();
  await page.goto(coursePath("uz"));
  await expect(page.getByText("11 ta darsdan 1 tasi tugallandi")).toBeVisible();
});

test("marks come from the learner's own rows: a completion that needs a re-check still counts, a started lesson, then Done by quiz and Done", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `marks-${testInfo.project.name}`);
  await lessonRow(email, 1, "completed", 0);
  await lessonRow(email, 3, "completed", 1, "a-fingerprint-the-content-does-not-have");
  await lessonRow(email, 4, "started", 2);
  await lessonRow(email, 6, "started", 3);
  await page.goto(coursePath());
  await expect(page.getByText("2 of 11 lessons done")).toBeVisible();
  await expect(row(page, 1)).toContainText("Done");
  await expect(row(page, 1)).not.toContainText("changed");
  await expect(row(page, 3).getByRole("link")).toHaveAccessibleName(
    /^3\. .+ Done · lesson changed, run it again$/,
  );
  await expect(row(page, 4)).toContainText("Started");
  await expect(row(page, 5)).toContainText("Not started");
  // The lesson touched last is not completed: Continue leads back to it.
  await expect(row(page, 6)).toContainText("Current · continue");
  await expect(continueLink(page)).toHaveText(/^Continue: Lesson 6 · /);
  await noLinkToMissingPages(page);
  // A phone at 360 px: no sideways scroll, every control at least 44 px, and Continue's label
  // is one box of text: the lesson's title follows on its line or starts the next one.
  await page.setViewportSize({ width: 360, height: 780 });
  await fitsThePhone(page);
  expect(await oneLabel(page)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });

  // Test-out: the quiz passed with most lessons not done. The count stays the real one, and
  // no lesson of this course is offered as the place to continue.
  await passQuiz(email, course);
  await page.reload();
  await expect(page.getByTestId("course-finished")).toHaveText("Done by quiz");
  await expect(page.getByText("2 of 11 lessons done")).toBeVisible();
  await expect(continueLink(page)).toHaveCount(0);
  await expect(page.locator('[aria-current="step"]')).toHaveCount(0);
  await expect(page.getByTestId("quiz-step")).toContainText("Passed");
  await page.goto(coursePath("ru"));
  await expect(page.getByTestId("course-finished")).toHaveText("Пройден по тесту");

  // Every lesson completed as well: Done.
  for (const n of [2, 5, 7, 8, 9, 10, 11]) await lessonRow(email, n, "completed", 4 + n);
  await withTestDatabase((client) =>
    client.query(
      `UPDATE lesson_progress SET status = 'completed', completed_at = now()
       WHERE user_id = (SELECT id FROM users WHERE email = $1) AND status = 'started'`,
      [email],
    ),
  );
  await page.goto(coursePath());
  await expect(page.getByText("11 of 11 lessons done")).toBeVisible();
  await expect(page.getByTestId("course-finished")).toHaveText("Done");
  await expect(bar(page)).toHaveAttribute("aria-valuenow", "11");
  await page.goto(coursePath("uz"));
  await expect(page.getByTestId("course-finished")).toHaveText("Tugallandi");
});

test("every lesson completed and the quiz not passed: no Continue, and a line that says the quiz is next", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `all-${testInfo.project.name}`);
  for (let n = 1; n <= 11; n += 1) await lessonRow(email, n, "completed", n);
  await page.goto(coursePath());
  await expect(page.getByText("11 of 11 lessons done")).toBeVisible();
  await expect(continueLink(page)).toHaveCount(0);
  await expect(page.getByTestId("course-finished")).toHaveCount(0);
  await expect(
    page.getByText("Every lesson is done. The course is done when its quiz is passed."),
  ).toBeVisible();
});

test("a locked course shows the lock, the course that opens it and Test out available, and no progress or Continue", async ({
  page,
}, testInfo) => {
  await learner(page, `locked-${testInfo.project.name}`);
  await page.goto("/en/courses/w02-async-concurrency-profiling");
  const locked = page.getByTestId("course-locked");
  await expect(locked).toContainText("Locked");
  await expect(locked).toContainText("Test out available");
  // No lessons yet: one sentence, and the previous course is a link, the way on.
  await expect(locked.locator("p").nth(1)).toHaveText(
    "This course opens once you pass the quiz of “Python that runs unattended”.",
  );
  await expect(locked.locator("p")).toHaveCount(2);
  await expect(bar(page)).toHaveCount(0);
  await expect(continueLink(page)).toHaveCount(0);
  await expect(page.getByTestId("quiz-step")).toContainText("Not passed yet");
  await fitsThePhone(page);
  await page.goto("/ru/courses/w02-async-concurrency-profiling");
  await expect(page.getByTestId("course-locked")).toContainText("Можно сдать тест сразу");
  await expect(page.getByTestId("course-locked")).toContainText(
    "Этот курс откроется, когда вы сдадите тест курса «Python, который работает без присмотра».",
  );
  await page.getByRole("link", { name: "Python, который работает без присмотра" }).click();
  await expect(page).toHaveURL(new RegExp(`${coursePath("ru")}$`));
  await expect(bar(page)).toHaveAttribute("aria-valuenow", "0");
});
