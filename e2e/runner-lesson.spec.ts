import { expect, test, type Page } from "@playwright/test";
import { withTestDatabase } from "./database";
import { grant, signIn, testEmail } from "./helpers";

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
  await page.getByRole("textbox", { name: "Your code" }).fill(code);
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

  test("the editor's keys (plan item L2a): Tab, Tab over two lines, Enter after a colon, Esc to Run, and Run passes", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = testEmail(`runner-keys-${testInfo.project.name}`);
    await signIn(page, email);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(email, { track: "frontier" });
    await page.goto(lesson);
    await expect(runButton(page)).toBeEnabled();
    const editor = page.getByRole("textbox", { name: "Your code" });
    await editor.click();
    const clear = async () => {
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.press("Delete");
    };
    // Tab inserts four spaces at the caret (the edit goes through insertText in this engine).
    await clear();
    await page.keyboard.type("x");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Tab");
    await expect(editor).toHaveValue("    x");
    // Tab over a selection of two lines indents both.
    await clear();
    await page.keyboard.type("a");
    await page.keyboard.press("Enter");
    await page.keyboard.type("b");
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("Tab");
    await expect(editor).toHaveValue("    a\n    b");
    // Enter keeps the indentation and adds four spaces after a colon.
    await clear();
    for (const [i, line] of RIGHT.trimEnd().split("\n").entries()) {
      if (i > 0) await page.keyboard.press("Enter");
      await page.keyboard.type(line.trimStart());
    }
    await expect(editor).toHaveValue(RIGHT.trimEnd());
    // Esc moves the focus to Run; Enter there runs.
    await page.keyboard.press("Escape");
    await expect(runButton(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed", { timeout: 90_000 });
    // Where this engine refuses insertText, the editor makes no edit of its own: Enter is a plain
    // new line, Tab is the browser's, and what is shown is what the Run sends and stores.
    await page.evaluate(() => {
      document.execCommand = () => false;
    });
    await editor.click();
    await clear();
    await page.keyboard.type("if x:");
    await page.keyboard.press("Enter");
    await expect(editor).toHaveValue("if x:\n");
    await page.keyboard.press("Tab");
    await expect(editor).toHaveValue("if x:\n");
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Delete");
    await expect(editor).toHaveValue("if x:");
    const save = page.waitForRequest(
      (request) => request.url().endsWith("/code") && request.method() === "POST",
    );
    await page.keyboard.press("Escape");
    await page.keyboard.press("Enter");
    expect(((await save).postDataJSON() as { code: string }).code).toBe("if x:");
    await expect
      .poll(() =>
        withTestDatabase(async (client) => {
          const { rows } = await client.query<{ last_code: string | null }>(
            `SELECT p.last_code FROM lesson_progress p JOIN users u ON u.id = p.user_id
             WHERE u.email = $1 AND p.course_id = 'w01-python-that-runs-unattended' AND p.screen_index = 2`,
            [email],
          );
          return rows[0]?.last_code ?? null;
        }),
      )
      .toBe("if x:");
  });

  test("the draft (plan item L3): typed and reloaded before any save, the text and the caret come back, and undo adds nothing", async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const email = testEmail(`runner-draft-${testInfo.project.name}`);
    await signIn(page, email);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(email, { track: "frontier" });
    // Saves are refused on the way (a save made as the page unloads may still arrive): the
    // caret can only come from this device.
    await page.route("**/lessons/2/code", (route) => route.abort());
    await page.goto(lesson);
    const editor = page.getByRole("textbox", { name: "Your code" });
    await expect(runButton(page)).toBeEnabled();
    await editor.fill(WRONG);
    await editor.evaluate((box: HTMLTextAreaElement) => box.setSelectionRange(4, 4));
    await page.keyboard.type("x");
    await page.reload();
    await expect(editor).toHaveValue(`def x${WRONG.slice(4)}`);
    expect(await editor.evaluate((box: HTMLTextAreaElement) => box.selectionStart)).toBe(5);
    await editor.focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(editor).toHaveValue(`def x${WRONG.slice(4)}`);
  });
});
