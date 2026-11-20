import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers";

const course = "w01-python-that-runs-unattended";
const coursePath = (locale: string) => `/${locale}/courses/${course}`;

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

test("a signed-out visitor is sent to sign-in from a course", async ({ page }) => {
  await page.goto(coursePath("en"));
  await expect(page).toHaveURL(/\/en\/sign-in$/);
  await page.goto(coursePath("ru"));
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
    // The lesson pages arrive with the next change; until then the list is text, not links.
    const lessonItems = page.locator('section[aria-labelledby="lessons-heading"] ol li');
    await expect(lessonItems).toHaveCount(11);
    await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
    await noSidewaysScroll(page);
    for (const link of await page.getByRole("main").getByRole("link").all()) {
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  }

  // Russian has its own title and its own lessons: no fallback notice.
  await page.goto(coursePath("ru"));
  await expect(page.getByTestId("fallback-notice")).toHaveCount(0);
  // Uzbek has no translation yet: English text, marked as English, with a notice.
  await page.goto(coursePath("uz"));
  await expect(page.getByTestId("fallback-notice").first()).toContainText("ingliz tilida");
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText("Python that runs unattended");
  await expect(title).toHaveAttribute("lang", "en");
});

test("a course without lessons says they are being prepared", async ({ page }, testInfo) => {
  await signedIn(page, `pending-${testInfo.project.name}`);
  await page.goto("/en/courses/w02-async-concurrency-profiling");
  await expect(page.getByTestId("lessons-pending")).toHaveText(
    "The lessons for this course are being prepared.",
  );
});

test("an unknown course gives a localised not-found page with a way back", async ({
  page,
}, testInfo) => {
  await signedIn(page, `404-${testInfo.project.name}`);
  for (const path of ["/en/courses/w99-no-such-course", "/en/courses/..%2Ftracks"]) {
    const response = await page.goto(path);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
  }
  await page.goto("/ru/courses/w99-no-such-course");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Страница не найдена");
  await page.getByRole("link", { name: "На главную" }).click();
  await expect(page).toHaveURL(/\/ru$/);
});

test("the course page opens no dialog on load", async ({ page }, testInfo) => {
  await signedIn(page, `dialog-${testInfo.project.name}`);
  let dialogs = 0;
  page.on("dialog", (dialog) => {
    dialogs += 1;
    void dialog.dismiss();
  });
  for (const path of [coursePath("en"), coursePath("uz")]) {
    await page.goto(path);
    await expect(page.locator('[role="dialog"], dialog[open]')).toHaveCount(0);
  }
  expect(dialogs).toBe(0);
});
