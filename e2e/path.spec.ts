import { expect, test, type Page } from "@playwright/test";
import { withTestDatabase } from "./database";
import { filledControls as filled, grant, passQuiz, signIn, testEmail } from "./helpers";

// Plan items T2b and T2c (section 7.7; journey 9): the path page's timeline, rows, chips and
// lines, the parts as <details>, the top bar, the account block, and the "Where you are" box
// with the page's one filled control; on the main server, whose only enrolled track is the
// internal Frontier one (62 courses in 5 parts; only Course 1 has lessons) and which runs with
// `course-locks` on.
const C1 = "w01-python-that-runs-unattended";
const C2 = "w02-async-concurrency-profiling";
const C3 = "w03-data-tooling-pandas-polars-duckdb";
const RIGHT = "def countdown(n):\n    while n > 0:\n        yield n\n        n -= 1\n";

async function learner(page: Page, name: string, track: string | null = "frontier") {
  const email = testEmail(`path-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  if (track) await grant(email, { track });
  return email;
}

/** A learner's row on a lesson of Course 1, written as UTC (qa on #161), `minutes` from now. */
async function lessonRow(email: string, n: number, status: "started" | "completed", minutes = 0) {
  await withTestDatabase(async (client) => {
    const done = await client.query(
      `INSERT INTO lesson_progress (id, user_id, course_id, screen_index, status, completed_at,
         updated_at, activity_at)
       SELECT gen_random_uuid()::text, id, $2, $3, $4::"LessonStatus",
         CASE WHEN $4 = 'completed' THEN timezone('UTC', now()) END,
         timezone('UTC', now()) + make_interval(mins => $5),
         timezone('UTC', now()) + make_interval(mins => $5)
       FROM users WHERE email = $1`,
      [email, C1, n, status, minutes],
    );
    expect(done.rowCount).toBe(1);
  });
}

const main = (page: Page) => page.getByRole("main");
/** A course's row on the path: the list item holding the link to its page. */
const row = (page: Page, id: string) =>
  main(page)
    .locator("li")
    .filter({ has: page.locator(`a[href$="/courses/${id}"]`) });
const parts = (page: Page) => main(page).locator("details");
/** The "Where you are" box. */
const box = (page: Page, name = "Where you are") => main(page).getByRole("region", { name });

/** No sideways scroll, and every control (a row: its whole stretched link) at least 44 px tall. */
async function fitsAt(page: Page, width: number) {
  await page.setViewportSize({ width, height: 800 });
  const found = await page.evaluate(() => {
    const scroll = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const short = [...document.querySelectorAll("a, button, summary")]
      .filter((element) => element.getBoundingClientRect().width > 0)
      .map((element) => {
        const target = element.closest("li") ?? element;
        return [element.textContent?.trim(), target.getBoundingClientRect().height] as const;
      })
      .filter(([, height]) => height < 44);
    return { scroll, short };
  });
  expect(found, `at ${width}px`).toEqual({ scroll: 0, short: [] });
}

test("a new learner's path: parts, rows, chips and lines, every row a link, one filled control: Start", async ({
  page,
}, testInfo) => {
  await learner(page, `new-${testInfo.project.name}`);
  await page.goto("/en/path");
  await expect(page).toHaveTitle("Your path");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Your path: Frontier Research Engineer",
  );
  await expect(main(page)).toContainText("62 courses in 5 phases.");
  // The box, five parts, each a heading with its count outside its <details> (the first two
  // open), and the account block.
  await expect(main(page).getByRole("heading", { level: 2 })).toHaveCount(7);
  await expect(main(page).getByRole("heading", { level: 2 }).first()).toHaveText("Where you are");
  await expect(main(page).getByRole("heading", { level: 2 }).nth(1)).toHaveText(
    /^Phase 0 · Foundations/,
  );
  await expect(main(page)).toContainText("14 courses");
  expect(
    await parts(page).evaluateAll((all) => all.map((d) => (d as HTMLDetailsElement).open)),
  ).toEqual([true, true, false, false, false]);
  // Course 1 is current: Active and its total; Course 2 is locked, without lessons.
  await expect(row(page, C1)).toContainText("Active");
  await expect(row(page, C1)).toContainText("11 lessons");
  await expect(row(page, C1).getByRole("link")).toHaveAccessibleName(
    "1 · Python that runs unattended",
  );
  // Chrome's own name keeps the space after the dot too (it read "1 ·Python…"; #167).
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as {
    nodes: { role?: { value: string }; name?: { value: string } }[];
  };
  expect(
    nodes
      .filter((node) => node.role?.value === "link" && /^\d+ ·/.test(node.name?.value ?? ""))
      .slice(0, 2)
      .map((node) => node.name?.value),
  ).toEqual(["1 · Python that runs unattended", "2 · Async, concurrency, profiling"]);
  await expect(row(page, C1).getByRole("link")).toHaveAccessibleDescription(
    /^Active ?\. 11 lessons ?\.$/,
  );
  await expect(row(page, C2).getByRole("link")).toHaveAccessibleDescription(
    /^Locked ?\. Test out available ?\. Lessons in preparation ?\.$/,
  );
  // (Chrome puts a space before a full stop that is visually hidden: "Active . 11 lessons .".)
  // The row link's focus ring is drawn around the whole row: a 2 px outline on its ::after.
  await row(page, C1).getByRole("link").focus();
  expect(
    await row(page, C1)
      .getByRole("link")
      .evaluate((link) => {
        const ring = getComputedStyle(link, "::after");
        return [ring.outlineStyle, ring.outlineWidth, ring.position];
      }),
  ).toEqual(["solid", "2px", "absolute"]);
  await expect(row(page, C2)).toContainText("Locked");
  await expect(row(page, C2)).toContainText("Test out available");
  await expect(row(page, C2)).toContainText("Lessons in preparation");
  // "Test out available" is text until QZ2, and nothing links to a page that does not exist.
  await expect(row(page, C2).getByRole("link")).toHaveCount(1);
  const hrefs = await page
    .getByRole("link")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
  expect(hrefs.filter((href) => /\/(quiz|project)$|\/practice\/|\/continue$/.test(href))).toEqual(
    [],
  );
  // Every course has its row link, and nothing on the page says "internal".
  await expect(main(page).locator('ol a[href*="/courses/"]')).toHaveCount(62);
  await expect(page.locator("body")).not.toContainText(/internal/i);
  // "Where you are": not started, and the page's one filled control, named by where it leads.
  await expect(box(page)).toContainText("You have not started yet.");
  expect(await filled(page)).toEqual(["Start: Lesson 1 · What this week is about"]);
  // The top bar: the brand to the path, Path current, Course to the current course.
  const bar = page.getByRole("navigation", { name: "Main" });
  await expect(bar.getByRole("link", { name: "Path" })).toHaveAttribute("aria-current", "page");
  await expect(bar.getByRole("link", { name: "Course" })).toHaveAttribute(
    "href",
    `/en/courses/${C1}`,
  );
  await expect(page.getByRole("link", { name: "Career Coach: your path" })).toHaveAttribute(
    "href",
    "/en/path",
  );

  // Any row opens its course in one click, a locked one included.
  await row(page, C2).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/en/courses/${C2}$`));
  await expect(page.getByTestId("course-locked")).toBeVisible();
  // The box's control ends on the resume target: lesson 1.
  await page.goBack();
  await box(page).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/en/courses/${C1}/lessons/1$`));
});

test("Where you are, mid-course and with every lesson done: Continue to the lesson, then Go to Course 1", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `box-${testInfo.project.name}`);
  for (const n of [1, 2, 3]) await lessonRow(email, n, "completed", n - 20);
  await lessonRow(email, 4, "started", -10);
  await page.goto("/en/path");
  await expect(box(page)).toContainText("Now: Course 1 · Python that runs unattended");
  await expect(box(page)).toContainText("3 of 11 lessons done");
  expect(await filled(page)).toEqual(["Continue: Lesson 4 · Reading a huge file lazily"]);
  await box(page).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/en/courses/${C1}/lessons/4$`));

  // Every lesson completed, the quiz not passed: the course page (rule 3, until J1 and QZ2).
  await withTestDatabase((client) =>
    client.query(
      `UPDATE lesson_progress SET status = 'completed', completed_at = timezone('UTC', now())
       WHERE user_id = (SELECT id FROM users WHERE email = $1) AND screen_index = 4`,
      [email],
    ),
  );
  for (const n of [5, 6, 7, 8, 9, 10, 11]) await lessonRow(email, n, "completed", n - 10);
  await page.goto("/en/path");
  await expect(box(page)).toContainText("Now: Course 1 · Python that runs unattended");
  await expect(box(page)).toContainText(
    "Every lesson is done. The course is done when its quiz is passed.",
  );
  expect(await filled(page)).toEqual(["Go to Course 1"]);
  await box(page).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/en/courses/${C1}$`));
});

test("a far part opens and closes with the keyboard", async ({ page }, testInfo) => {
  await learner(page, `keys-${testInfo.project.name}`);
  await page.goto("/en/path");
  const third = parts(page).nth(2);
  const summary = third.locator("summary");
  await expect(summary).toHaveText(/Show 15 courses/);
  await expect(third.locator("ol")).toBeHidden();
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(third.locator("ol")).toBeVisible();
  await expect(summary).toHaveText(/Hide the courses/);
  // The focus ring is drawn: a 2 px outline.
  expect(await summary.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe("2px");
  await page.keyboard.press("Space");
  await expect(third.locator("ol")).toBeHidden();
});

test("chips: Planned, Done by quiz, Done, Started and Active, from the learner's own rows and passes; a course done leads to the next", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `chips-${testInfo.project.name}`);
  // Course 2 passed by test-out: Course 3 is current, and Course 1, open, is Planned.
  await passQuiz(email, C2);
  await page.goto("/en/path");
  await expect(row(page, C1)).toContainText("Planned");
  await expect(row(page, C1).getByRole("link")).toHaveAccessibleDescription(
    /^Planned ?\. 11 lessons ?\.$/,
  );
  await expect(row(page, C3)).toContainText("Active");
  // Course 3 has no lessons yet, so the box leads to its page.
  await expect(box(page)).toContainText(
    "Course 2 is done. Next: Course 3 · Data tooling: pandas, polars, DuckDB.",
  );
  expect(await filled(page)).toEqual(["Go to Course 3"]);
  await box(page).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/en/courses/${C3}$`));
  // Course 1 with lesson 1 started, before the pass: Course 3 stays current.
  await lessonRow(email, 1, "started", -10);
  await page.goto("/en/path");
  await expect(row(page, C1)).toContainText("Started");
  await expect(row(page, C1)).toContainText("11 lessons");
  await expect(row(page, C2)).toContainText("✓ Done");
  await expect(row(page, C3)).toContainText("Active");
  await expect(row(page, C3)).not.toContainText("Locked");
  await expect(
    page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Course" }),
  ).toHaveAttribute("href", `/en/courses/${C3}`);
  // Course 1 passed with two lessons completed: Done by quiz, and the real count.
  await lessonRow(email, 2, "completed", -9);
  await lessonRow(email, 3, "completed", -8);
  await passQuiz(email, C1);
  await page.reload();
  await expect(row(page, C1)).toContainText("✓ Done by quiz");
  await expect(row(page, C1)).toContainText("2 of 11 lessons done");
});

test("after a real pass, the browser's Back shows the path with the new count", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await learner(page, `back-${testInfo.project.name}`);
  await page.goto("/en/path");
  await expect(row(page, C1)).toContainText("11 lessons");
  // Every step a client navigation, as a learner makes it: the row, the lesson, the pass.
  await row(page, C1).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/courses/${C1}$`));
  await page.getByRole("link", { name: /^2\. / }).click();
  await expect(page).toHaveURL(/\/lessons\/2$/);
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeEnabled();
  await page.getByRole("textbox", { name: "Your code" }).fill(RIGHT);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(
    page.getByText("✓ Lesson 2 done. That is 1 of 11 lessons in this course."),
  ).toBeVisible({ timeout: 90_000 });
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(/\/en\/path$/);
  await expect(row(page, C1)).toContainText("1 of 11 lessons done");
  await expect(row(page, C1)).toContainText("Active");
  await expect(box(page)).toContainText("1 of 11 lessons done");
  expect(await filled(page)).toEqual(["Continue: Lesson 3 · Chaining generators into a pipeline"]);
});

test("the account block: who, the plan, the language switch and Sign out", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `account-${testInfo.project.name}`);
  await page.goto("/en/path");
  const account = main(page).getByRole("region", { name: "Account" });
  await expect(account.getByTestId("signed-in-as")).toHaveText(`Signed in as ${email}`);
  await expect(account.getByTestId("plan")).toHaveText("Plan: Free");
  await account
    .getByRole("navigation", { name: "Language" })
    .getByRole("link", { name: "Русский" })
    .click();
  await expect(page).toHaveURL(/\/ru\/path$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(main(page).getByRole("region", { name: "Аккаунт" }).getByTestId("plan")).toHaveText(
    "Тариф: Бесплатный",
  );
  await main(page).getByRole("button", { name: "Выйти" }).click();
  await expect(page).toHaveURL(/\/ru\/sign-in$/);
  await page.goto("/en/path");
  await expect(page).toHaveURL(/\/en\/sign-in$/);
});

test("three languages fit a phone and a tablet: no sideways scroll, 44 px controls, the box's control full width, names from the track file marked English", async ({
  page,
  isMobile,
}, testInfo) => {
  await learner(page, `fit-${testInfo.project.name}`);
  const chips = { en: "Active", ru: "Текущий", uz: "Joriy" };
  const start = {
    en: "Start: Lesson 1 · What this week is about",
    ru: "Начать: урок 1 · О чём эта неделя",
    uz: "Boshlash: 1-dars · What this week is about",
  };
  for (const locale of ["en", "ru", "uz"] as const) {
    await page.goto(`/${locale}/path`);
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(row(page, C1)).toContainText(chips[locale]);
    expect(await filled(page), locale).toEqual([start[locale]]);
    // WCAG 3.1.2: the track's and the parts' names are the track file's, in English; course
    // and lesson titles fall back to English in Uzbek (every course has a Russian title).
    const english = locale === "en" ? null : "en";
    const h1 = page.getByRole("heading", { level: 1 });
    await expect(h1.locator("span", { hasText: "Frontier Research Engineer" })).toHaveCount(1);
    expect(
      await h1.locator("span", { hasText: "Frontier Research Engineer" }).getAttribute("lang"),
      locale,
    ).toBe(english);
    expect(
      await main(page)
        .locator("section > div > h2")
        .evaluateAll((all) => all.map((h2) => h2.getAttribute("lang"))),
      locale,
    ).toEqual(Array(5).fill(english));
    const fallback = locale === "uz" ? "en" : null;
    expect(
      await row(page, C1).locator("a span").first().getAttribute("lang"),
      `${locale} course title`,
    ).toBe(fallback);
    expect(
      await box(
        page,
        { en: "Where you are", ru: "Где вы сейчас", uz: "Siz hozir qayerdasiz" }[locale],
      )
        .locator("a span span")
        .getAttribute("lang"),
      `${locale} lesson title`,
    ).toBe(fallback);
    for (const width of isMobile ? [320, 360, 412] : [768]) {
      await fitsAt(page, width);
      // Below 720 px the box's control takes the box's whole width; from 720 px, its own.
      const now = page.locator("section[aria-labelledby=now-heading]");
      const [inner, control] = await Promise.all([
        now.evaluate((section) => section.clientWidth - 32),
        now.getByRole("link").evaluate((link) => link.getBoundingClientRect().width),
      ]);
      if (width < 720) expect(Math.abs(inner - control), `${locale} at ${width}px`).toBeLessThan(1);
      else expect(control, `${locale} at ${width}px`).toBeLessThan(inner - 100);
    }
    const bar = page.locator("header").first();
    // Every link of the top bar is at least 44 px wide and tall.
    for (const size of await bar.getByRole("link").evaluateAll((links) =>
      links.map((link) => {
        const { width, height } = link.getBoundingClientRect();
        return Math.min(width, height);
      }),
    )) {
      expect(size, locale).toBeGreaterThanOrEqual(44);
    }
    // The top bar stays one line at a phone's width.
    if (isMobile) expect((await bar.boundingBox())?.height, locale).toBeLessThanOrEqual(57);
  }
});

test("the course page has the top bar, Course current, and no language switch of its own", async ({
  page,
}, testInfo) => {
  await learner(page, `course-bar-${testInfo.project.name}`);
  await page.goto(`/ru/courses/${C1}`);
  const bar = page.getByRole("navigation", { name: "Основное меню" });
  await expect(bar.getByRole("link", { name: "Курс" })).toHaveAttribute("aria-current", "page");
  await expect(bar.getByRole("link", { name: "Путь" })).toHaveAttribute("href", "/ru/path");
  await expect(page.getByRole("navigation", { name: "Язык" })).toHaveCount(0);
  await bar.getByRole("link", { name: "Путь" }).click();
  await expect(page).toHaveURL(/\/ru\/path$/);
  for (const width of [320, 360]) await fitsAt(page, width);
});

test("a learner without enrolment gets one sentence, the account block and no parts", async ({
  page,
}, testInfo) => {
  await learner(page, `none-${testInfo.project.name}`, null);
  await page.goto("/en/path");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your path");
  await expect(main(page)).toContainText(
    "Your path is made from a short questionnaire, which is not open yet.",
  );
  await expect(parts(page)).toHaveCount(0);
  await expect(main(page).getByRole("region", { name: "Account" })).toBeVisible();
  // No box and no filled control: the resume target is the path itself.
  await expect(box(page)).toHaveCount(0);
  expect(await filled(page)).toEqual([]);
  const bar = page.getByRole("navigation", { name: "Main" });
  await expect(bar.getByRole("link", { name: "Course" })).toHaveCount(0);
});

test("another learner's progress never shows on a learner's path", async ({ page }, testInfo) => {
  const theirs = await learner(page, `other-${testInfo.project.name}`);
  await lessonRow(theirs, 1, "completed");
  await lessonRow(theirs, 2, "completed");
  await passQuiz(theirs, C1);
  await page.goto("/en/path");
  await expect(row(page, C1)).toContainText("✓ Done by quiz");
  await main(page).getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/en\/sign-in$/);

  await learner(page, `mine-${testInfo.project.name}`);
  await page.goto("/en/path");
  await expect(row(page, C1)).toContainText("Active");
  await expect(row(page, C1)).toContainText("11 lessons");
  await expect(row(page, C1)).not.toContainText("of 11");
  await expect(row(page, C1)).not.toContainText("Done");
  await expect(row(page, C2)).toContainText("Locked");
});
