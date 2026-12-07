import { expect, test, type Page, type Route } from "@playwright/test";
import { editorText, grant, signIn, testEmail } from "./helpers";

// The lesson's editor (plan item L2; plan phase 2, section 4.3): a textarea first, then
// CodeMirror in a chunk of its own, swapped in after the page has loaded with what was typed
// and the caret. If the chunk fails, the textarea stays and works: Tab inserts four spaces,
// Enter keeps the indentation and adds four spaces after a colon. Esc leaves the editor for Run.

const lesson2 = "/en/courses/w01-python-that-runs-unattended/lessons/2";
const editor = (page: Page) => page.getByRole("textbox", { name: "Your code" });
const runButton = (page: Page) => page.getByRole("button", { name: "Run", exact: true });
const plain = (page: Page) => page.locator("textarea[data-editor]");
const swapped = (page: Page) => page.locator("[data-editor=code] .cm-content");

async function signedIn(page: Page, name: string) {
  const email = testEmail(`editor-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });
}

/**
 * Hands every script chunk that holds CodeMirror's view (its "cm-content" class) to `hold`,
 * and lets every other through untouched.
 */
async function onEditorChunk(page: Page, hold: (route: Route, body: Buffer) => Promise<void>) {
  await page.route("**/_next/static/chunks/**", async (route) => {
    const response = await route.fetch();
    const body = await response.body();
    if (body.includes("cm-content")) return hold(route, body);
    await route.fulfill({ response, body });
  });
}

/**
 * Presses Enter at the end of the text and waits until the new line is there. With a phone's
 * user agent CodeMirror holds an Enter until the next frame and drops it if the text changed
 * in the 50 ms before it or before that frame (its path for Android keyboards,
 * @codemirror/view 6.44, delayAndroidKey); a learner's Enter does not follow or precede a
 * keystroke that closely.
 */
async function enter(page: Page) {
  await page.waitForTimeout(100);
  await page.keyboard.press("Enter");
  await expect.poll(() => editorText(page)).toMatch(/\n[ \t]*$/);
}

/** Clears the editor (it has the focus) and types `text` key by key, as a learner does. */
async function retype(page: Page, text: string) {
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Delete");
  for (const [index, line] of text.split("\n").entries()) {
    if (index > 0) await enter(page);
    await page.keyboard.type(line.trimStart());
  }
}

/** The lesson's solution, typed with no indentation of its own: Enter adds it after each colon. */
const SOLUTION = "def countdown(n):\n    while n > 0:\n        yield n\n        n -= 1";

test("typed text, the caret and the focus survive the swap to CodeMirror", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await signedIn(page, `swap-${testInfo.project.name}`);
  let release = () => {};
  const released = new Promise<void>((done) => (release = done));
  await onEditorChunk(page, async (route, body) => {
    await released;
    await route.fulfill({ body, contentType: "application/javascript" });
  });
  await page.goto(lesson2);
  await expect(runButton(page)).toBeEnabled();
  await expect(plain(page)).toHaveAttribute("data-editor", "plain");
  await plain(page).click();
  await retype(page, "def f(x):\nreturn x");
  // The caret between "return" and " x".
  for (let i = 0; i < 2; i++) await page.keyboard.press("ArrowLeft");
  const before = await plain(page).boundingBox();
  release();
  await expect(swapped(page)).toBeVisible();
  await expect(plain(page)).toHaveCount(0);
  // The editor takes the textarea's box: the swap moves nothing on the page.
  expect(await page.locator("[data-editor=code]").boundingBox()).toEqual(before);
  // Typing goes on in CodeMirror, where the caret was.
  await page.keyboard.type("ed");
  await expect.poll(() => editorText(page)).toBe("def f(x):\n    returned x");
  await expect(editor(page)).toBeFocused();
});

test("with CodeMirror's chunk blocked, the textarea stays: Tab, Enter after a colon, Esc to Run, and Run passes", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await signedIn(page, `blocked-${testInfo.project.name}`);
  await onEditorChunk(page, (route) => route.abort());
  await page.goto(lesson2);
  await expect(plain(page)).toHaveAttribute("data-editor", "failed");
  await expect(swapped(page)).toHaveCount(0);
  await plain(page).click();
  // Tab inserts four spaces at the caret.
  await retype(page, "x");
  await page.keyboard.press("ArrowLeft"); // Home does nothing with a phone's user agent
  await page.keyboard.press("Tab");
  expect(await editorText(page)).toBe("    x");
  await expect(plain(page)).toBeFocused();
  // Enter keeps the indentation and adds four spaces after a colon.
  await retype(page, SOLUTION);
  expect(await editorText(page)).toBe(SOLUTION);
  // Esc moves the focus to Run, named in the line under the editor.
  await expect(editor(page)).toHaveAccessibleDescription(/Esc leaves the editor/);
  await page.keyboard.press("Escape");
  await expect(runButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-verdict]")).toHaveText("✓ 5 of 5 checks passed", {
    timeout: 90_000,
  });
});

test("in CodeMirror: Tab, Enter after a colon, Esc to Run, Run passes; 16px text and no sideways page scroll", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await signedIn(page, `codemirror-${testInfo.project.name}`);
  await page.goto(lesson2);
  await expect(swapped(page)).toBeVisible();
  await expect(editor(page)).toHaveAccessibleDescription(/Esc leaves the editor/);
  await editor(page).click();
  await retype(page, "x");
  await page.keyboard.press("ArrowLeft"); // Home does nothing with a phone's user agent
  await page.keyboard.press("Tab");
  await expect.poll(() => editorText(page)).toBe("    x");
  await retype(page, SOLUTION);
  await expect.poll(() => editorText(page)).toBe(SOLUTION);
  // A long line scrolls inside the editor, not the page.
  await enter(page);
  await page.keyboard.type(`# ${"long ".repeat(60)}`);
  const sideways = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(sideways).toBeLessThanOrEqual(0);
  expect(await swapped(page).evaluate((element) => getComputedStyle(element).fontSize)).toBe(
    "16px",
  );
  await page.keyboard.press("Escape");
  await expect(runButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-verdict]")).toHaveText("✓ 5 of 5 checks passed", {
    timeout: 90_000,
  });
});
