import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers";

const course = "w01-python-that-runs-unattended";
const coursePath = (locale: string) => `/${locale}/courses/${course}`;
const lessonPath = (locale: string, n: number | string) => `${coursePath(locale)}/lessons/${n}`;

async function signedIn(page: Page, name: string) {
  await signIn(page, `e2e-course-${name}-${Date.now()}@example.test`);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("a signed-out visitor is sent to sign-in from a course and from a lesson", async ({
  page,
}) => {
  await page.goto(coursePath("en"));
  await expect(page).toHaveURL(/\/en\/sign-in$/);
  await page.goto(lessonPath("ru", 2));
  await expect(page).toHaveURL(/\/ru\/sign-in$/);
});

test("the course page shows lessons, project and quiz in three languages", async ({
  page,
}, testInfo) => {
  await signedIn(page, testInfo.project.name);

  // The home page lists the course; one click away.
  await page.getByRole("link", { name: "Python that runs unattended" }).click();
  await expect(page).toHaveURL(new RegExp(`${coursePath("en")}$`));

  for (const [locale, lessons, project, quiz] of [
    ["en", "Lessons", "Project", "10 questions, pass mark 7"],
    ["ru", "Уроки", "Проект", "10 вопросов, проходной балл 7"],
    ["uz", "Darslar", "Loyiha", "10 ta savol, o‘tish bali 7"],
  ] as const) {
    await page.goto(coursePath(locale));
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: lessons })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: project })).toBeVisible();
    await expect(page.getByText(quiz)).toBeVisible();
    const lessonLinks = page.locator('section[aria-labelledby="lessons-heading"] ol a');
    await expect(lessonLinks).toHaveCount(11);
    await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
    await noSidewaysScroll(page);
    for (const link of await lessonLinks.all()) {
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  }

  // Russian has its own title and its own lessons: no fallback notice.
  await page.goto(coursePath("ru"));
  await expect(page.getByTestId("fallback-notice")).toHaveCount(0);
  // Uzbek has no translation yet: English text, marked as English, with a notice.
  await page.goto(coursePath("uz"));
  await expect(page.getByTestId("fallback-notice").first()).toContainText("ingliz tilida");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Python that runs unattended");
  await expect(page.locator('section[lang="en"]').first()).toBeVisible();
});

test("a course without lessons says they are being prepared", async ({ page }, testInfo) => {
  await signedIn(page, `pending-${testInfo.project.name}`);
  await page.goto("/en/courses/w02-async-concurrency-profiling");
  await expect(page.getByTestId("lessons-pending")).toHaveText(
    "The lessons for this course are being prepared.",
  );
});

test("walk Course 1 from lesson 1 to 11 with Next, and back", async ({ page }, testInfo) => {
  await signedIn(page, `walk-${testInfo.project.name}`);
  await page.goto(coursePath("en"));
  await page.locator('section[aria-labelledby="lessons-heading"] ol a').first().click();

  const titles: string[] = [];
  for (let n = 1; n <= 11; n += 1) {
    await expect(page).toHaveURL(new RegExp(`${lessonPath("en", n)}$`));
    titles.push(await page.getByRole("heading", { level: 1 }).innerText());
    await expect(page.getByTestId("fallback-notice")).toHaveCount(0);
    await noSidewaysScroll(page);
    // Lessons with an exercise have two panes; the first and last have one column.
    const single = n === 1 || n === 11;
    await expect(page.getByTestId(single ? "lesson-single" : "lesson-panes")).toBeVisible();
    await expect(page.getByRole("link", { name: "Previous" })).toHaveCount(n === 1 ? 0 : 1);
    const next = page.getByRole("link", { name: n < 11 ? "Next" : "Back to course" });
    expect((await next.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    if (n === 5) {
      await page.reload(); // every lesson has its own URL
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(titles[4]!);
    }
    await next.click();
  }
  await expect(page).toHaveURL(new RegExp(`${coursePath("en")}$`));
  expect(new Set(titles).size).toBe(11);

  await page.goto(lessonPath("en", 2));
  await page.getByRole("link", { name: "Previous" }).click();
  await expect(page).toHaveURL(new RegExp(`${lessonPath("en", 1)}$`));
});

test("a lesson shows the concept, example, expected output, instructions and starter, but never the solution", async ({
  page,
}, testInfo) => {
  await signedIn(page, `lesson-${testInfo.project.name}`);
  const response = await page.goto(lessonPath("en", 2));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Generators: one item at a time",
  );
  await expect(page.getByRole("heading", { level: 2, name: "Example" })).toBeVisible();
  await expect(page.getByText("Expected output")).toBeVisible();
  await expect(page.getByTestId("instructions").locator("li")).not.toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: "Starter code" })).toBeVisible();
  await expect(page).toHaveTitle("Generators: one item at a time · Python that runs unattended");

  // The reference solution yields in a loop; the starter does not. Neither the HTML the
  // server sent nor the rendered page may contain the solution or the tutor's notes.
  const html = (await response!.text()) + (await page.content());
  expect(html).toContain("def countdown(n):");
  expect(html).not.toContain("while n &gt; 0");
  expect(html).not.toContain("while n > 0");
  expect(html).not.toContain("n -= 1");

  // No control that does nothing: the editor and Run arrive in Phase 2.
  await expect(page.getByRole("button", { name: /run/i })).toHaveCount(0);
  await expect(page.locator("textarea")).toHaveCount(0);
});

test("layout: one column on a phone, two panes on a wide screen; long code scrolls inside its block", async ({
  page,
}, testInfo) => {
  await signedIn(page, `layout-${testInfo.project.name}`);
  await page.goto(lessonPath("en", 2));
  const concept = (await page.locator(".content-html").first().boundingBox())!;
  const starter = (await page
    .getByRole("heading", { level: 2, name: "Starter code" })
    .boundingBox())!;
  if (testInfo.project.name === "mobile") {
    // Explanation first, starter code below it; position shown as text, not dots.
    expect(concept.y).toBeLessThan(starter.y);
    expect(Math.abs(concept.x - starter.x)).toBeLessThan(40);
    await expect(page.getByTestId("lesson-position")).toHaveText("2 / 11");
  } else {
    // Side by side; every lesson is one dot, the current one marked.
    expect(starter.x).toBeGreaterThan(concept.x + concept.width - 1);
    await expect(page.getByRole("link", { name: /^Lesson \d+: / })).toHaveCount(11);
    await expect(page.locator('nav a[aria-current="page"]')).toHaveAccessibleName(
      "Lesson 2: Generators: one item at a time",
    );
  }
  for (const n of [2, 5, 8]) {
    await page.goto(lessonPath("en", n));
    await noSidewaysScroll(page);
  }
});

test("Russian lessons are in Russian; Uzbek falls back to English with a notice", async ({
  page,
}, testInfo) => {
  await signedIn(page, `locales-${testInfo.project.name}`);
  await page.goto(lessonPath("ru", 2));
  await expect(page.getByTestId("fallback-notice")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: "Пример" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Далее" })).toBeVisible();

  await page.goto(lessonPath("uz", 2));
  await expect(page.locator("html")).toHaveAttribute("lang", "uz");
  await expect(page.getByTestId("fallback-notice")).toHaveText(
    "Bu dars hali tarjima qilinmagan; u ingliz tilida ko‘rsatilmoqda.",
  );
  await expect(page.getByRole("heading", { level: 1 })).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading", { level: 2, name: "Misol" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Keyingi" })).toBeVisible();
});

test("unknown courses and lesson numbers give a localised not-found page with a way back", async ({
  page,
}, testInfo) => {
  await signedIn(page, `404-${testInfo.project.name}`);
  for (const path of [
    "/en/courses/w99-no-such-course",
    lessonPath("en", 0),
    lessonPath("en", 12),
    lessonPath("en", "abc"),
    "/en/courses/w02-async-concurrency-profiling/lessons/1",
  ]) {
    const response = await page.goto(path);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
  }
  await page.goto("/ru/courses/w99-no-such-course");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Страница не найдена");
  await page.getByRole("link", { name: "На главную" }).click();
  await expect(page).toHaveURL(/\/ru$/);
});

test("course and lesson pages open no dialog on load", async ({ page }, testInfo) => {
  await signedIn(page, `dialog-${testInfo.project.name}`);
  let dialogs = 0;
  page.on("dialog", (dialog) => {
    dialogs += 1;
    void dialog.dismiss();
  });
  for (const path of [coursePath("en"), lessonPath("en", 3)]) {
    await page.goto(path);
    await expect(page.locator('[role="dialog"], dialog[open]')).toHaveCount(0);
  }
  expect(dialogs).toBe(0);
});
