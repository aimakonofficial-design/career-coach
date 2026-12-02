import type { Locator, Page } from "@playwright/test";
import { WORKER_URL } from "../src/runner/protocol";
import { expect, test } from "./fixture-test";
import { grant, signIn, testEmail } from "./helpers";

// The stub runner's message through a lesson (owed by A2, checked with L1; plan for Phase 2,
// sections 4.2 and 11.5). Lesson 4 of the fixture's first course is a torch exercise and its
// course's last lesson. Its Run goes to `runOnServer`, which answers that the runner is not
// configured: Python is never started for it and its tests are never asked for. The lesson
// cannot be passed, so it stays not done and Run stays the filled button; Next, an outline,
// still leads on (decision 0011 Q6), here back to the course.
const lesson = (locale: string) => `/${locale}/courses/w01-fixture-first/lessons/4`;
const MESSAGES = {
  en: "Exercises that use PyTorch cannot run on this site yet, so this lesson cannot be marked done for now. Read it, then go on with the course; you can come back and run this exercise once it is available.",
  ru: "Упражнения с PyTorch пока нельзя запустить на этом сайте, поэтому этот урок пока нельзя отметить как пройденный. Прочитайте его и продолжайте курс; к этому упражнению можно будет вернуться и запустить его, когда это станет доступно.",
};

async function learner(page: Page, name: string) {
  const email = testEmail(`fixture-torch-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "fixture" });
}

test("a torch lesson's Run shows the stub runner's message, starts no Python, asks for no tests and leaves the lesson not done, in English and Russian", async ({
  page,
}, testInfo) => {
  await learner(page, testInfo.project.name);
  const asked: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname === WORKER_URL || pathname.startsWith("/pyodide/") || pathname.endsWith("/tests"))
      asked.push(pathname);
  });
  for (const [locale, message] of Object.entries(MESSAGES)) {
    await page.goto(lesson(locale));
    const run = page.getByRole("button", {
      name: locale === "en" ? "Run" : "Запустить",
      exact: true,
    });
    await run.click();
    await expect(page.locator("[data-verdict]")).toHaveText(message);
    await expect(page.getByTestId("console")).toHaveAttribute("data-runs", "1");
    // Not passed: Run is still the filled button and Next an outline.
    await page.mouse.move(0, 0);
    const primary = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.backgroundColor = "var(--primary)";
      document.body.append(probe);
      return getComputedStyle(probe).backgroundColor;
    });
    const background = (control: Locator) =>
      control.evaluate((element) => getComputedStyle(element).backgroundColor);
    const back = page.getByRole("link", { name: locale === "en" ? "Back to course" : "К курсу" });
    // Polled: the buttons' colours change with a transition after the press.
    await expect.poll(() => background(run)).toBe(primary);
    await expect.poll(() => background(back)).not.toBe(primary);
    await page.reload();
    await expect(page.locator("[data-verdict]")).toHaveText(
      locale === "en"
        ? "Nothing has run yet. Press Run to check your code."
        : "Пока ничего не запускалось. Нажмите «Запустить», чтобы проверить код.",
    );
  }
  expect(asked).toEqual([]);
});
