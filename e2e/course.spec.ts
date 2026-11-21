import { expect, test, type Page } from "@playwright/test";
import { grant, signIn } from "./helpers";

const course = "w01-python-that-runs-unattended";
const coursePath = (locale: string) => `/${locale}/courses/${course}`;

/** Signs in a new learner; by default one enrolled in the (internal) Frontier track. */
async function signedIn(
  page: Page,
  name: string,
  access: { track?: string; admin?: boolean } = { track: "frontier" },
) {
  const email = `e2e-course-${name}-${Date.now()}@example.test`;
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, access);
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

test("a signed-out visitor learns nothing about a course, not even whether it exists", async ({
  request,
}) => {
  const real = ["en", "ru"].map(coursePath);
  const responses = [];
  for (const path of [...real, "/en/courses/w99-no-such-course"]) {
    const kinds: Record<string, string>[] = [{}, { RSC: "1" }];
    for (const headers of kinds) {
      const response = await request.get(path, { maxRedirects: 0, headers });
      responses.push({ path, status: response.status(), body: await response.text() });
    }
  }
  for (const { path, body } of responses) {
    // Neither the redirect's own body nor the data for client navigation names the course.
    expect(body, path).not.toContain("Python that runs unattended");
    expect(body, path).not.toContain("который работает без присмотра");
    expect(body, path).not.toContain("generators");
  }
  // A real course and one that does not exist answer alike.
  expect(responses[0]!.status).toBe(responses[4]!.status);
  expect(responses[1]!.status).toBe(responses[5]!.status);
});

test("the course page shows lessons, project and quiz in three languages", async ({
  page,
}, testInfo) => {
  await signedIn(page, testInfo.project.name);

  // Courses are opened by their address for now: whether a course of an internal track
  // may be listed is an open question for the owner (issue #27).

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
  // One line, and it says the whole course is not translated (not "parts of it", and not
  // a second line for the lessons).
  await expect(page.getByTestId("fallback-notice")).toHaveText([
    "Bu kurs hali tarjima qilinmagan; u ingliz tilida ko‘rsatilmoqda.",
  ]);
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
  for (const path of [
    "/en/courses/w99-no-such-course",
    "/en/courses/..%2Ftracks",
    // Addresses no page matches get the same page, not the framework's English default.
    `${coursePath("en")}/x`,
    "/en/courses",
    "/en/nope/deeper",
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

test("long words in a course do not push a small phone sideways", async ({ page }, testInfo) => {
  await signedIn(page, `narrow-${testInfo.project.name}`);
  await page.setViewportSize({ width: 320, height: 568 });
  // Course 6 has a 33-character unbroken name in a note.
  for (const locale of ["en", "ru"]) {
    await page.goto(`/${locale}/courses/w06-let-s-build-gpt-part-1`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await noSidewaysScroll(page);
  }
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

test("a learner who is not enrolled gets the same not-found page as for a course that does not exist", async ({
  page,
}, testInfo) => {
  await signedIn(page, `unenrolled-${testInfo.project.name}`, {});
  const seen: { status: number | undefined; text: string }[] = [];
  for (const id of [course, "w99-no-such-course"]) {
    const response = await page.goto(`/en/courses/${id}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText("Python that runs unattended")).toHaveCount(0);
    expect(await page.content()).not.toContain("Python that runs unattended");
    seen.push({
      status: response?.status(),
      text: (await page.locator("body").innerText()).replaceAll(id, "<id>"),
    });
  }
  // Nothing tells the two apart: a 404, never a 403, and the same words.
  expect(seen[0]?.status).toBe(404);
  expect(seen[0]).toEqual(seen[1]);
  // The tab title does not name the course either.
  await page.goto(coursePath("en"));
  expect(await page.title()).not.toContain("Python");
});

test("enrolment in another track does not open a Frontier course", async ({ page }, testInfo) => {
  await signedIn(page, `other-track-${testInfo.project.name}`, { track: "no-such-track" });
  const response = await page.goto(coursePath("en"));
  expect(response?.status()).toBe(404);
  await expect(page.getByText("Python that runs unattended")).toHaveCount(0);
});

test("an admin opens a course without being enrolled", async ({ page }, testInfo) => {
  await signedIn(page, `admin-${testInfo.project.name}`, { admin: true });
  const response = await page.goto(coursePath("en"));
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Python that runs unattended");
  // Still a real not-found for a course that does not exist.
  expect((await page.goto("/en/courses/w99-no-such-course"))?.status()).toBe(404);
});

test("access follows the enrolment at once: enrolled after a refusal, the course opens", async ({
  page,
}, testInfo) => {
  const email = `e2e-course-late-${testInfo.project.name}-${Date.now()}@example.test`;
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  expect((await page.goto(coursePath("en")))?.status()).toBe(404);
  await grant(email, { track: "frontier" });
  expect((await page.goto(coursePath("en")))?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Python that runs unattended");
});
