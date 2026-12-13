import { expect, test, type Page } from "@playwright/test";
import { withTestDatabase } from "./database";
import { expectEarlyCaretKept, grant, signIn, testEmail } from "./helpers";

// The lesson's editor (plan item L2a; plan phase 2, section 4.3): a textarea in which Tab
// inserts four spaces or indents the selected lines, Enter keeps the indentation and adds four
// spaces after a colon, Shift+Tab leaves backwards and Esc leaves for Run. The line under it
// says so: shown with a keyboard, for screen readers only on a touch screen.

const lesson2 = "/en/courses/w01-python-that-runs-unattended/lessons/2";
const editor = (page: Page) => page.getByRole("textbox", { name: "Your code" });
const runButton = (page: Page) => page.getByRole("button", { name: "Run", exact: true });
const hint = (page: Page) => page.locator("#code-keys");

async function signedIn(page: Page, name: string) {
  const email = testEmail(`editor-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });
  return email;
}

/** Lesson 2's stored code for this learner. */
const stored = (email: string) =>
  withTestDatabase(async (client) => {
    const { rows } = await client.query<{ last_code: string | null }>(
      `SELECT p.last_code FROM lesson_progress p JOIN users u ON u.id = p.user_id
       WHERE u.email = $1 AND p.course_id = 'w01-python-that-runs-unattended' AND p.screen_index = 2`,
      [email],
    );
    return rows[0]?.last_code ?? null;
  });

/** Esc to Run, Enter there: the code the Run's save sends, and the run ended. */
async function runFromEditor(page: Page) {
  const save = page.waitForRequest(
    (request) => request.url().endsWith("/code") && request.method() === "POST",
  );
  const before = Number(await page.getByTestId("console").getAttribute("data-runs"));
  await page.keyboard.press("Escape");
  await expect(runButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  const sent = ((await save).postDataJSON() as { code: string }).code;
  await expect(page.getByTestId("console")).toHaveAttribute("data-runs", String(before + 1), {
    timeout: 90_000,
  });
  return sent;
}

/** Clears the editor (it has the focus) and types `text` key by key, as a learner does. */
async function retype(page: Page, text: string) {
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Delete");
  for (const [index, line] of text.split("\n").entries()) {
    if (index > 0) await page.keyboard.press("Enter");
    await page.keyboard.type(line.trimStart());
  }
}

/** The lesson's solution, typed with no indentation of its own: Enter adds it after each colon. */
const SOLUTION = "def countdown(n):\n    while n > 0:\n        yield n\n        n -= 1";

test("the editor's keys: Shift+Tab out and Tab back, Tab, Tab over a selection, Enter after a colon, Esc to Run, and Run passes", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await signedIn(page, `keys-${testInfo.project.name}`);
  await page.goto(lesson2);
  await expect(runButton(page)).toBeEnabled();
  await editor(page).click();
  // Shift+Tab leaves the editor backwards, and Tab from the control before comes back to it.
  await page.keyboard.press("Shift+Tab");
  await expect(editor(page)).not.toBeFocused();
  await page.keyboard.press("Tab");
  await expect(editor(page)).toBeFocused();
  // Tab inserts four spaces at the caret.
  await retype(page, "x");
  await page.keyboard.press("ArrowLeft"); // Home does nothing with a phone's user agent
  await page.keyboard.press("Tab");
  await expect(editor(page)).toHaveValue("    x");
  // Tab over a selection indents every line it touches.
  await retype(page, "a\nb");
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Tab");
  await expect(editor(page)).toHaveValue("    a\n    b");
  // Enter keeps the indentation and adds four spaces after a colon.
  await retype(page, SOLUTION);
  await expect(editor(page)).toHaveValue(SOLUTION);
  // Esc moves the focus to Run.
  await page.keyboard.press("Escape");
  await expect(runButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-verdict]")).toHaveText("✓ 5 of 5 checks passed", {
    timeout: 90_000,
  });
});

test("the editor's line and size: the key line is its description, shown only with a fine pointer; 16px text, no resize handle, its minimum height, no sideways page scroll", async ({
  page,
  isMobile,
}, testInfo) => {
  await signedIn(page, `size-${testInfo.project.name}`);
  await page.goto(lesson2);
  await expect(runButton(page)).toBeEnabled();
  await expect(editor(page)).toHaveAccessibleDescription("Tab indents. Esc leaves the editor.");
  await expect(hint(page).locator("kbd")).toHaveText(["Tab", "Esc"]);
  // On a phone (no hover, a coarse pointer) the line is for screen readers only.
  const shown = (await hint(page).boundingBox())!.height;
  if (isMobile) expect(shown).toBeLessThanOrEqual(1);
  else expect(shown).toBeGreaterThan(10);
  await expect(editor(page)).toHaveCSS("font-size", "16px");
  await expect(editor(page)).toHaveCSS("resize", "none");
  await expect(editor(page)).toHaveCSS("min-height", isMobile ? "176px" : "230px");
  // A long line scrolls inside the editor, not the page.
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type(`# ${"long ".repeat(60)}`);
  const sideways = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(sideways).toBeLessThanOrEqual(0);
});

test("a caret or a selection placed before the page hydrates is kept, with the focus: text typed after lands at the caret and replaces the selection (issue #180)", async ({
  page,
}, testInfo) => {
  await signedIn(page, `early-${testInfo.project.name}`);
  await expectEarlyCaretKept(page, lesson2);
});

test("where the browser refuses insertText, the editor makes no edit of its own: Tab leaves, Enter starts a plain line, and what is shown, sent and stored is the same", async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const email = await signedIn(page, `refused-${testInfo.project.name}`);
  await page.addInitScript(() => {
    document.execCommand = () => false;
  });
  await page.goto(lesson2);
  await expect(runButton(page)).toBeEnabled();
  // Tab: no four spaces; the key does what the browser does and leaves the editor.
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Delete");
  await page.keyboard.type("print(1)");
  await page.keyboard.press("Tab");
  await expect(editor(page)).toHaveValue("print(1)");
  await expect(editor(page)).not.toBeFocused();
  // Back in, four characters selected and deleted (qa's sequence on #152).
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Delete");
  await expect(editor(page)).toHaveValue("prin");
  let sent = await runFromEditor(page);
  expect(sent).toBe("prin");
  await expect.poll(() => stored(email)).toBe("prin");
  // Enter after a colon: a plain new line, no indentation; deleting it leaves the text shown.
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Delete");
  await page.keyboard.type("if x:");
  await page.keyboard.press("Enter");
  await expect(editor(page)).toHaveValue("if x:\n");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Delete");
  await expect(editor(page)).toHaveValue("if x:");
  sent = await runFromEditor(page);
  expect(sent).toBe("if x:");
  await expect(editor(page)).toHaveValue("if x:");
  await expect.poll(() => stored(email)).toBe("if x:");
});
