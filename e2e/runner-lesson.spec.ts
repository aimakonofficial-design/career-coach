import { expect, test, type Page } from "@playwright/test";
import { withTestDatabase } from "./database";
import { grant, replaceCode, signIn, testEmail } from "./helpers";

// The lesson in every engine (qa and the reviewer on #131): named `runner-*` so that the
// four runner projects run it (Chromium on a desktop and a phone, Firefox, WebKit), and
// pinned in scripts/ci/runner-journeys.json. WebKit has no requestIdleCallback, so the
// page's fallback that starts Python is exercised there.
const lesson = "/en/courses/w01-python-that-runs-unattended/lessons/2";
const WRONG = "def countdown(n):\n    while n >= 0:\n        yield n\n        n -= 1\n";
const RIGHT = "def countdown(n):\n    while n > 0:\n        yield n\n        n -= 1\n";

const runButton = (page: Page) => page.getByRole("button", { name: "Run", exact: true });
const verdict = (page: Page) => page.locator("[data-verdict]");

async function run(page: Page, code: string) {
  await replaceCode(page.getByRole("textbox", { name: "Your code" }), code);
  const console = page.getByTestId("console");
  const before = Number(await console.getAttribute("data-runs"));
  await runButton(page).click();
  await expect(console).toHaveAttribute("data-runs", String(before + 1), { timeout: 90_000 });
}

/** The text of every visible link and button whose background is the --primary token. */
const filled = (page: Page) =>
  page.evaluate(() => {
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

// Every runner spec lets go of its routes (tests/e2e-runner-rules.test.ts).
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test.describe("the lesson in this engine", () => {
  test("lesson 2: a wrong submission names its check, a pass is recorded, and Next becomes the filled button", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = testEmail(`runner-lesson-${testInfo.project.name}`);
    await signIn(page, email);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(email, { track: "frontier" });
    await page.goto(lesson);
    await expect.poll(() => filled(page)).toEqual(["Run"]);
    await run(page, WRONG);
    await expect(verdict(page)).toHaveText("✗ Check 1 of 5 failed");
    await expect(page.getByTestId("console")).toContainText("got[5, 4, 3, 2, 1, 0]");
    await run(page, RIGHT);
    await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed");
    await expect(
      page.getByText("✓ Lesson 2 done. That is 1 of 11 lessons in this course."),
    ).toBeVisible();
    await page.mouse.move(0, 0);
    await expect.poll(() => filled(page)).toEqual(["Next"]);
    const row = await withTestDatabase(async (client) => {
      const { rows } = await client.query<{ status: string; attempts: number; last_code: string }>(
        `SELECT p.status, p.attempts, p.last_code FROM lesson_progress p JOIN users u ON u.id = p.user_id
       WHERE u.email = $1 AND p.course_id = 'w01-python-that-runs-unattended' AND p.screen_index = 2`,
        [email],
      );
      return rows[0];
    });
    expect(row).toMatchObject({ status: "completed", attempts: 2, last_code: RIGHT });
  });
});
