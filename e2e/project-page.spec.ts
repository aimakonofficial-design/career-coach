import { expect, test, type Browser, type Page } from "@playwright/test";
import { grant, passQuiz, readMagicLink, signIn, testEmail, userTagOf } from "./helpers";
import { setPlan, storeChecklist, withdraw } from "./database";
import { expectWayBack, fitsAt } from "./project-page";

// Plan items J1b-1a and J1b-1b (row J1b-1, the architect's split of 2026-12-13): the project
// page, on Course 1 of the real content, whose `project` is null (no outcomes; the fixture's
// journeys have them). A state a journey starts from is written straight in the test
// database; a tick goes through the page, to `POST /api/courses/[courseId]/project`. Runs in
// `desktop` and `mobile`.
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
  await expect(page.getByText("Tick each item when you have done it.")).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(4);
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
  // The Free plan's sentence alone (decision 0031, 4 B).
  const review = page.getByRole("region", { name: "Review" });
  await expect(review.locator("p")).toHaveText([
    "On the Free plan, your project is not reviewed: you check it yourself.",
  ]);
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
  // A `"` in the host, which the URL parser keeps as it is (security on #221): escaped too.
  const quoted = 'https://exa"mple.test/';
  await storeChecklist(email, course, { d04: { done: false, href: quoted } });
  const quotedMarkup = (await (await page.request.get(projectPath())).text()).replace(
    /<script\b[\s\S]*?<\/script>/g,
    "",
  );
  expect(quotedMarkup).toContain('href="https://exa&quot;mple.test/"');
  expect(quotedMarkup).not.toContain(quoted);
  await storeChecklist(email, course, { d01: { done: true }, d04: { done: false, href: LINK } });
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

// Plan item J1b-1b: the page saves.
const ROUTE = `**/api/courses/${course}/project`;
const isSave = (url: string) => new URL(url).pathname === `/api/courses/${course}/project`;
const box = (page: Page, title: string) => page.getByRole("checkbox", { name: title });
const FIRST = "Python data model, iterators, generators";
const BUILD = "Resilient batch script";
const LINES = {
  rateLimited:
    "✗ Too many changes in a short time, so this one was not saved; everything you saved before is kept, and you can try again in a minute.",
  unreached: "✗ Not saved: the site could not be reached. Check your connection, then try again.",
  unanswered:
    "✗ This may not be saved: the site did not answer. Reload the page to see what was saved, or try again.",
  signedOut: "✗ Not saved: you are signed out. Sign in again, then repeat it.",
  notFound:
    "✗ Not saved: this course's project is not open to you now. Go back to the course page and open it from there.",
  invalid: "✗ The site could not read this request. Reload the page and try again.",
  failed: "✗ Something went wrong on our side and this was not saved. Try again in a moment.",
};
const STOPPED =
  "✗ This page has stopped saving because another tab is now signed in to a different account. Reload the page.";

/** Every body the page sends to the save route. */
function saves(page: Page) {
  const sent: unknown[] = [];
  page.on("request", (request) => {
    if (isSave(request.url())) sent.push(request.postDataJSON());
  });
  return sent;
}

/**
 * A refused tick of the first item: the box back unticked, the line under it in its polite
 * live region (described by the box), the focus still on the box, no other line, and the way
 * back to the course with Back to course the one filled control.
 */
async function expectRefused(page: Page, line: string) {
  const first = box(page, FIRST);
  const region = page.locator("#line-d01");
  await expect(region).toHaveText(line);
  await expect(region).toHaveAttribute("aria-live", "polite");
  await expect(first).toHaveAttribute("aria-describedby", "line-d01");
  await expect(first).not.toBeChecked();
  await expect(first).toBeFocused();
  await expect(page.getByTestId("item-d01")).toContainText("Not done");
  await expect(page.getByText("0 of 4 done", { exact: true })).toBeVisible();
  await expect(page.getByText(/^✗/)).toHaveCount(1);
  await expectWayBack(page, { ...back, filled: "Back to course" });
}

test("ticking and unticking: saved at once with the page's user tag, kept on reload; an untick keeps the link; the way back while a save is on its way", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `tick-${testInfo.project.name}`);
  await storeChecklist(email, course, { d04: { done: true, href: LINK } });
  const sent = saves(page);
  await page.goto(projectPath());
  // The live regions are on the page, empty, from the first render.
  await expect(page.locator("#line-d01")).toHaveText("");
  await expect(page.locator('[aria-live="polite"]')).toHaveCount(5);

  // The first save is held until the way back has been checked.
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(ROUTE, async (route) => {
    await released;
    await route.continue();
  });
  await box(page, FIRST).click();
  await expect(box(page, FIRST)).toBeChecked();
  await expect(page.getByText("2 of 4 done", { exact: true })).toBeVisible();
  await expectWayBack(page, { ...back, filled: "Back to course" });
  const answered = page.waitForResponse((response) => isSave(response.url()));
  release();
  expect((await answered).status()).toBe(200);
  await page.unrouteAll({ behavior: "wait" });
  expect(sent).toEqual([{ key: "d01", done: true, user: await userTagOf(email) }]);

  // Unticking the build item keeps its link.
  const unticked = page.waitForResponse((response) => isSave(response.url()));
  await box(page, BUILD).click();
  expect((await unticked).status()).toBe(200);
  await expect(box(page, BUILD)).not.toBeChecked();
  expect(sent[1]).toEqual({ key: "d04", done: false, user: await userTagOf(email) });
  await page.reload();
  await expect(box(page, FIRST)).toBeChecked();
  await expect(box(page, BUILD)).not.toBeChecked();
  await expect(page.getByText("1 of 4 done", { exact: true })).toBeVisible();
  await expect(page.getByTestId("item-d04").getByRole("link", { name: LINK })).toBeVisible();
  await expect(page.getByText(/^✗/)).toHaveCount(0);
  await expectWayBack(page, { ...back, filled: "Back to course" });
});

test("the Learner and the Coached plan: each its own review sentence, then Not available yet.", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `plans-${testInfo.project.name}`);
  const review = page.getByRole("region", { name: "Review" });
  for (const [plan, sentence] of [
    ["learner", "On the Learner plan, your project gets an AI review."],
    [
      "coached",
      "On the Coached plan, your project gets an AI review and a mentor's comment within 48 hours.",
    ],
  ] as const) {
    await setPlan(email, plan);
    await page.goto(projectPath());
    await expect(review.locator("p")).toHaveText([sentence, "Not available yet."]);
  }
});

test("signed out after the page loaded: the tick is refused with its own line", async ({
  page,
}, testInfo) => {
  await learner(page, `signed-out-${testInfo.project.name}`);
  await page.goto(projectPath());
  await page.context().clearCookies();
  const refused = page.waitForResponse((response) => isSave(response.url()));
  await box(page, FIRST).click();
  expect((await refused).status()).toBe(401);
  await expectRefused(page, LINES.signedOut);
});

test("the course closed to the learner after the page loaded: not_found, with its own line", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `closed-${testInfo.project.name}`);
  await page.goto(projectPath());
  await withdraw(email);
  const refused = page.waitForResponse((response) => isSave(response.url()));
  await box(page, FIRST).click();
  expect((await refused).status()).toBe(404);
  await expectRefused(page, LINES.notFound);
});

test("the flood limit: after 30 real saves in the minute, a tick is refused with its own line", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `flood-${testInfo.project.name}`);
  await page.goto(projectPath());
  // The limit counts in whole minutes: start with enough of this one left for 31 saves.
  const second = new Date().getSeconds();
  if (second > 45) await page.waitForTimeout((61 - second) * 1000);
  const user = await userTagOf(email);
  const statuses = await page.evaluate(
    async ({ url, user }) => {
      const all: number[] = [];
      for (let i = 0; i < 30; i++) {
        const answer = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ key: "d02", done: i % 2 === 0, user }),
        });
        all.push(answer.status);
      }
      return all;
    },
    { url: `/api/courses/${course}/project`, user },
  );
  expect(statuses).toEqual(Array<number>(30).fill(200));
  const refused = page.waitForResponse((response) => isSave(response.url()));
  await box(page, FIRST).click();
  expect((await refused).status()).toBe(429);
  await expectRefused(page, LINES.rateLimited);
});

for (const [error, status] of [
  ["invalid", 400],
  ["failed", 500],
] as const) {
  test(`a save answered ${error}: its own line`, async ({ page }, testInfo) => {
    await learner(page, `${error}-${testInfo.project.name}`);
    await page.goto(projectPath());
    await page.route(ROUTE, (route) => route.fulfill({ status, json: { error } }));
    await box(page, FIRST).click();
    await expectRefused(page, LINES[error]);
  });
}

test("a save that could not be sent is unreached; the next change clears the line", async ({
  page,
}, testInfo) => {
  await learner(page, `unreached-${testInfo.project.name}`);
  await page.goto(projectPath());
  await page.route(ROUTE, (route) => route.abort("internetdisconnected"));
  await box(page, FIRST).click();
  await expectRefused(page, LINES.unreached);
  await page.unrouteAll({ behavior: "wait" });
  const saved = page.waitForResponse((response) => isSave(response.url()));
  await box(page, FIRST).click();
  await expect(page.locator("#line-d01")).toHaveText("");
  expect((await saved).status()).toBe(200);
  await expect(box(page, FIRST)).toBeChecked();
});

test("a save with no answer is aborted at 8 seconds: unanswered, its own line", async ({
  page,
}, testInfo) => {
  await learner(page, `unanswered-${testInfo.project.name}`);
  await page.goto(projectPath());
  let aborted = false;
  page.on("requestfailed", (request) => {
    if (isSave(request.url())) aborted = true;
  });
  // Held: never answered.
  await page.route(ROUTE, () => {});
  const pressed = Date.now();
  await box(page, FIRST).click();
  await expect(box(page, FIRST)).toBeChecked();
  await expectWayBack(page, { ...back, filled: "Back to course" });
  await box(page, FIRST).focus();
  await expect(page.locator("#line-d01")).toHaveText(LINES.unanswered, { timeout: 15_000 });
  const waited = Date.now() - pressed;
  expect(waited).toBeGreaterThanOrEqual(8_000);
  expect(waited).toBeLessThan(12_000);
  expect(aborted).toBe(true);
  await expectRefused(page, LINES.unanswered);
});

/** Asks for a sign-in link in a browser of its own, as if from another device. */
async function linkFor(browser: Browser, email: string) {
  const context = await browser.newContext();
  const other = await context.newPage();
  await other.goto("/en/sign-in");
  await other.locator("#email").fill(email);
  await other.locator('form:has(#email) button[type="submit"]').click();
  await expect(other).toHaveURL(/\/check-email/);
  await context.close();
  return readMagicLink(email);
}

test("issue #166: with another account signed in on this browser, the page stops, says why, and sends nothing more", async ({
  page,
  context,
  browser,
}, testInfo) => {
  const a = await learner(page, `other-a-${testInfo.project.name}`);
  const b = testEmail(`project-other-b-${testInfo.project.name}`);
  await page.goto(projectPath());
  await expect(page.locator('[aria-live="polite"]').first()).toHaveText("");
  const other = await context.newPage();
  await other.goto(await linkFor(browser, b));
  await expect(other.getByTestId("signed-in-as")).toContainText(b);
  await other.close();

  const sent = saves(page);
  const refused = page.waitForResponse((response) => isSave(response.url()));
  await box(page, FIRST).click();
  expect((await refused).status()).toBe(403);
  expect(sent).toEqual([{ key: "d01", done: true, user: await userTagOf(a) }]);
  await expect(page.getByText(STOPPED, { exact: true })).toBeVisible();
  await expect(box(page, FIRST)).not.toBeChecked();
  await expect(box(page, FIRST)).toBeFocused();
  // A further tick changes nothing and sends nothing (by keyboard: the box says it is
  // disabled, so a pointer click would wait for it to be enabled).
  for (const title of [BUILD, FIRST]) {
    await box(page, title).focus();
    await page.keyboard.press("Space");
  }
  await page.waitForTimeout(1_000);
  expect(sent).toHaveLength(1);
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(box(page, BUILD)).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByText(STOPPED, { exact: true })).toHaveCount(1);
  await expect(page.getByText(/^✗/)).toHaveCount(1);
  await expectWayBack(page, { ...back, filled: "Back to course" });
});

test("Russian and Uzbek at 320 px: a refusal line and the stop line fit, with the way back", async ({
  page,
}, testInfo) => {
  await learner(page, `lines-fit-${testInfo.project.name}`);
  const text = {
    ru: {
      back: "К курсу",
      line: "✗ Слишком много изменений за короткое время, поэтому это изменение не сохранено; всё, что вы сохранили раньше, на месте, и через минуту можно попробовать снова.",
      stop: "✗ Эта страница больше не сохраняет изменения: в другой вкладке выполнен вход в другой аккаунт. Перезагрузите страницу.",
    },
    uz: {
      back: "Kursga qaytish",
      line: "✗ Qisqa vaqt ichida juda ko‘p o‘zgarish bo‘ldi, shuning uchun bu saqlanmadi; avval saqlaganlaringiz joyida, bir daqiqadan so‘ng qayta urinib ko‘ring.",
      stop: "✗ Bu sahifa o‘zgarishlarni saqlashni to‘xtatdi: boshqa oynada boshqa akkauntga kirildi. Sahifani qayta yuklang.",
    },
  };
  await page.setViewportSize({ width: 320, height: 800 });
  for (const locale of ["ru", "uz"] as const) {
    const way = { locale, courseId: course, name: text[locale].back, filled: text[locale].back };
    await page.goto(projectPath(locale));
    const first = page.getByRole("checkbox").first();
    await page.route(ROUTE, (route) =>
      route.fulfill({
        status: 429,
        json: { error: "rate_limited", retryAt: "2026-12-14T10:00:00.000Z" },
      }),
    );
    await first.click();
    await expect(page.locator("#line-d01")).toHaveText(text[locale].line);
    await fitsAt(page, 320);
    await expectWayBack(page, way);
    await page.unrouteAll({ behavior: "wait" });
    await page.route(ROUTE, (route) =>
      route.fulfill({ status: 403, json: { error: "other_user" } }),
    );
    await first.click();
    await expect(page.getByText(text[locale].stop, { exact: true })).toBeVisible();
    await fitsAt(page, 320);
    await expectWayBack(page, way);
    await page.unrouteAll({ behavior: "wait" });
  }
});
