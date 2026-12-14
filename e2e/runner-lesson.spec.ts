import { rm } from "node:fs/promises";
import path from "node:path";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
  type Request,
} from "@playwright/test";
import { MAGIC_LINK_DIR } from "../playwright.config";
import { withTestDatabase } from "./database";
import {
  expectEarlyCaretKept,
  grant,
  readMagicLink,
  signIn,
  testEmail,
  userTagOf,
} from "./helpers";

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
  // Hydrated first: a fill during hydration can land in front of the code (CI run 48456535879).
  await expect(runButton(page)).toBeEnabled();
  await page.getByRole("textbox", { name: "Your code" }).fill(code);
  const console = page.getByTestId("console");
  const before = Number(await console.getAttribute("data-runs"));
  await runButton(page).click();
  await expect(console).toHaveAttribute("data-runs", String(before + 1), { timeout: 90_000 });
}

/** Records every write and removal of the page's storage, before the call goes through. */
const spyOnStorage = (page: Page) =>
  page.addInitScript(() => {
    const ops: string[][] = [];
    (window as unknown as { __ops: string[][] }).__ops = ops;
    const set = Storage.prototype.setItem;
    const remove = Storage.prototype.removeItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      ops.push(["set", key, value]);
      return set.call(this, key, value);
    };
    Storage.prototype.removeItem = function (key: string) {
      ops.push(["remove", key, ""]);
      return remove.call(this, key);
    };
  });
const storageOps = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __ops: [op: string, key: string, value: string][] }).__ops,
  );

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

/** B signs in in a new tab of `context`, by a link asked for from another browser. */
async function signInElsewhere(context: BrowserContext, browser: Browser, email: string) {
  const asker = await browser.newContext();
  const ask = await asker.newPage();
  await rm(path.join(MAGIC_LINK_DIR, `${encodeURIComponent(email)}.txt`), { force: true });
  await ask.goto("/en/sign-in");
  await ask.locator("#email").fill(email);
  await ask.locator('form:has(#email) button[type="submit"]').click();
  await expect(ask).toHaveURL(/check-email/);
  await asker.close();
  const other = await context.newPage();
  await other.goto(await readMagicLink(email));
  await expect(other.getByTestId("signed-in-as")).toContainText(email);
  await grant(email, { track: "frontier" });
  return other;
}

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

  test("a caret or a selection placed before the page hydrates is kept, with the focus: text typed after lands at the caret and replaces the selection (issue #180)", async ({
    page,
  }, testInfo) => {
    const email = testEmail(`runner-early-${testInfo.project.name}`);
    await signIn(page, email);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(email, { track: "frontier" });
    await expectEarlyCaretKept(page, lesson);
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

  test("qa M1 on #171: a page rendered for A and refreshed under B's session by its own Run keeps A's keys; after a reload B's page neither shows nor saves A's text", async ({
    page,
    context,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const a = testEmail(`runner-reload-a${testInfo.repeatEachIndex}-${testInfo.project.name}`);
    const b = testEmail(`runner-reload-b${testInfo.repeatEachIndex}-${testInfo.project.name}`);
    const editor = page.getByRole("textbox", { name: "Your code" });
    await spyOnStorage(page);
    await signIn(page, a);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(a, { track: "frontier" });
    const asked = page.waitForResponse((r) => r.url().includes("/lessons/2/tests"));
    await page.goto(lesson);
    expect(await (await asked).json()).toMatchObject({ same: true });
    await expect(runButton(page)).toBeEnabled();
    // A's Run is reported under A's session; only its answer is held, until B has signed in
    // in another tab, so the Run's refresh renders lesson 2 for B into A's mounted page.
    let fetched = () => {};
    const reached = new Promise<void>((done) => (fetched = done));
    let open = () => {};
    const gate = new Promise<void>((done) => (open = done));
    await page.route("**/lessons/2/run", async (route) => {
      const response = await route.fetch();
      fetched();
      await gate;
      await route.fulfill({ response });
    });
    const refreshed = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === lesson &&
        new URL(r.url()).searchParams.has("_rsc") &&
        !r.request().headers()["next-router-prefetch"],
      { timeout: 90_000 },
    );
    await run(page, WRONG);
    await reached;
    await signInElsewhere(context, browser, b);
    await page.bringToFront();
    open();
    // The refresh read in full, and two frames for React to show it (no fixed wait).
    await (await refreshed).finished();
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    // The page took B's render while still saving: nothing has stopped it yet.
    await expect(page.locator("p.border-danger")).toHaveCount(0);
    const refused = page.waitForResponse((r) => r.url().endsWith("/lessons/2/code"));
    await editor.fill("# A after the refresh\n");
    expect((await refused).status()).toBe(403);
    await expect(page.locator("p.border-danger")).toBeVisible();
    // A's text is kept, if at all, under A's name only: nothing is ever done to B's keys.
    const tagA = await userTagOf(a);
    const tagB = await userTagOf(b);
    const ops = await storageOps(page);
    expect(ops.filter(([, key]) => key.includes(tagB))).toEqual([]);
    expect(
      ops.some(
        ([op, key, value]) =>
          op === "set" && key.includes(tagA) && value.includes("A after the refresh"),
      ),
    ).toBe(true);
    await page.unroute("**/lessons/2/run");
    // The reload is B's page: it shows neither A's text nor saves it.
    const sent: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/lessons/2/code")) sent.push(r.postData() ?? "");
    });
    await page.reload();
    await expect(runButton(page)).toBeEnabled();
    await expect(editor).not.toHaveValue(/A after the refresh/);
    // Saves go one after another: once B's own is answered, an opening save would have gone.
    const own = page.waitForResponse(
      (r) => r.url().endsWith("/lessons/2/code") && r.request().postData()!.includes("B's own"),
    );
    await editor.fill("# B's own\n");
    expect((await own).status()).toBe(200);
    expect(sent.join("")).not.toContain("A after the refresh");
    const bRows = await withTestDatabase(async (client) => {
      const { rows } = await client.query<{ last_code: string | null }>(
        `SELECT p.last_code FROM lesson_progress p JOIN users u ON u.id = p.user_id WHERE u.email = $1`,
        [b],
      );
      return rows.map((row) => row.last_code ?? "");
    });
    expect(bRows.join("")).not.toContain("A after the refresh");
  });

  test("qa on #173 (L3b-2b-1): A's page shown again by Back under B's session stops at mount and keeps or sends nothing as B", async ({
    page,
    context,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const a = testEmail(`runner-mount-a${testInfo.repeatEachIndex}-${testInfo.project.name}`);
    const b = testEmail(`runner-mount-b${testInfo.repeatEachIndex}-${testInfo.project.name}`);
    const editor = page.getByRole("textbox", { name: "Your code" });
    const lesson3 = lesson.replace(/2$/, "3");
    await spyOnStorage(page);
    await signIn(page, a);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(a, { track: "frontier" });
    await page.goto(lesson);
    await expect(runButton(page)).toBeEnabled();
    // B signs in in another tab, by a link asked for elsewhere.
    await signInElsewhere(context, browser, b);
    await page.bringToFront();
    // A's tab is refused and stops; Next opens lesson 3, rendered for B, and B saves there.
    await editor.fill("# A typed after B signed in\n");
    await expect(page.locator("p.border-danger")).toBeVisible({ timeout: 15_000 });
    await page.getByRole("link", { name: "Next" }).click();
    await expect(page).toHaveURL(new RegExp(`${lesson3}$`));
    await expect(runButton(page)).toBeEnabled();
    const saved3 = page.waitForResponse((r) => r.url().endsWith("/lessons/3/code"));
    await editor.fill("# lesson 3 after Next\n");
    expect((await saved3).status()).toBe(200);
    // The spy records: B's own lesson 3 page wrote B's draft, as it should. From Back on,
    // nothing may touch a key of B's.
    const tagB = await userTagOf(b);
    const before = await storageOps(page);
    expect(
      before.some(
        ([op, key, value]) =>
          op === "set" &&
          key === `cc:draft:${tagB}:w01-python-that-runs-unattended:3` &&
          value.includes("lesson 3 after Next"),
      ),
    ).toBe(true);
    await page.evaluate(() => ((window as unknown as { __ops: unknown[] }).__ops.length = 0));
    // Back: lesson 2 as rendered for A. The page, mounted again, asks the tests route whether
    // it is the session's user's: it is not, so it stops before anything is typed.
    const asked = page.waitForResponse((r) => r.url().includes("/lessons/2/tests"));
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${lesson}$`));
    expect(await (await asked).json()).toMatchObject({ same: false });
    await expect(page.locator("p.border-danger")).toBeVisible();
    const typed: string[] = [];
    page.on("request", (r) => r.url().endsWith("/lessons/2/code") && typed.push(r.url()));
    // A Run on the stopped page: its save would go out before the Run ends, and none does.
    await run(page, "# lesson 2 after Back\n");
    expect(typed).toEqual([]);
    expect((await storageOps(page)).filter(([, key]) => key.includes(tagB))).toEqual([]);
  });

  test("round 2 of #174 (L3b-2b-1): a pass answered after lesson 2 has gone and after a sign-out in another tab cleared the device writes nothing back: no key of that learner's is left", async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = testEmail(`runner-late-pass${testInfo.repeatEachIndex}-${testInfo.project.name}`);
    await signIn(page, email);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(email, { track: "frontier" });
    const tag = await userTagOf(email);
    const siteKeys = () =>
      page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("cc:")));
    await page.goto(lesson);
    await expect(runButton(page)).toBeEnabled();
    // The report is handled by the server at once; only its answer is held.
    let fetched = () => {};
    const reached = new Promise<void>((done) => (fetched = done));
    let open = () => {};
    const gate = new Promise<void>((done) => (open = done));
    await page.route("**/lessons/2/run", async (route) => {
      const response = await route.fetch();
      fetched();
      await gate;
      await route.fulfill({ response });
    });
    const answered = page.waitForResponse((r) => r.url().endsWith("/lessons/2/run"));
    await run(page, RIGHT);
    await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed");
    await reached;
    await page.getByRole("link", { name: "Next" }).click();
    await expect(page).toHaveURL(new RegExp(`${lesson.replace(/2$/, "3")}$`));
    await expect(runButton(page)).toBeEnabled();
    // Signed out in another tab: the sign-in page clears the device, this tab's included.
    const home = await context.newPage();
    await home.goto("/en");
    await home.getByRole("button", { name: "Sign out" }).click();
    await expect(home).toHaveURL(/\/en\/sign-in$/);
    await expect.poll(siteKeys).toEqual([]);
    // The answer arrives in the tab that left lesson 2, whose document is still there.
    open();
    await (await answered).finished();
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    expect((await siteKeys()).filter((key) => key.includes(tag))).toEqual([]);
    expect(await siteKeys()).toEqual([]);
    await page.unroute("**/lessons/2/run");
  });

  test("qa on #174 (L3b-2b-3): a pass answered after a sign-out in the same tab, reached by the app's own links from lesson 3, writes nothing back", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = testEmail(`runner-same-tab${testInfo.repeatEachIndex}-${testInfo.project.name}`);
    await signIn(page, email);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(email, { track: "frontier" });
    const tag = await userTagOf(email);
    const siteKeys = () =>
      page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("cc:")));
    await page.goto(lesson);
    await expect(runButton(page)).toBeEnabled();
    // A mark on the document: it must still be the same one when the answer arrives.
    await page.evaluate(() => ((window as unknown as { __doc: string }).__doc = "lesson 2"));
    let fetched = () => {};
    const reached = new Promise<void>((done) => (fetched = done));
    let open = () => {};
    const gate = new Promise<void>((done) => (open = done));
    await page.route("**/lessons/2/run", async (route) => {
      const response = await route.fetch();
      fetched();
      await gate;
      await route.fulfill({ response }).catch(() => {});
    });
    // The answer read in full, or the request failed: either way it has ended.
    const ended = new Promise<void>((done) => {
      page.on("requestfinished", (r) => r.url().endsWith("/lessons/2/run") && done());
      page.on("requestfailed", (r) => r.url().endsWith("/lessons/2/run") && done());
    });
    await run(page, RIGHT);
    await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed");
    await reached;
    await page.getByRole("link", { name: "Next" }).click();
    await expect(page).toHaveURL(new RegExp(`${lesson.replace(/2$/, "3")}$`));
    await expect(runButton(page)).toBeEnabled();
    // Lesson 3 → the course title link → the course page → the top bar's path link.
    const courseUrl = "/en/courses/w01-python-that-runs-unattended";
    await page.locator(`header a[href$="${courseUrl}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`${courseUrl}$`));
    await page.getByRole("navigation").locator('a[href$="/en/path"]').first().click();
    await expect(page).toHaveURL(/\/en\/path$/);
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/en\/sign-in$/);
    await expect.poll(siteKeys).toEqual([]);
    // The document that ran lesson 2 is still this one, so its answer arrives here.
    expect(await page.evaluate(() => (window as unknown as { __doc?: string }).__doc)).toBe(
      "lesson 2",
    );
    open();
    await ended;
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    expect((await siteKeys()).filter((key) => key.includes(tag))).toEqual([]);
    expect(await siteKeys()).toEqual([]);
    await page.unroute("**/lessons/2/run");
  });

  test("qa M2 and security SF5 on #171: A's page shown again by Back while B is signed in removes none of B's drafts; B's own lesson tab goes on saving, and B's typing comes back after a reload", async ({
    page,
    context,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const a = testEmail(`runner-back-a${testInfo.repeatEachIndex}-${testInfo.project.name}`);
    const b = testEmail(`runner-back-b${testInfo.repeatEachIndex}-${testInfo.project.name}`);
    const lesson5 = lesson.replace(/2$/, "5");
    const editorOf = (tab: Page) => tab.getByRole("textbox", { name: "Your code" });
    await signIn(page, a);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(a, { track: "frontier" });
    await page.goto(lesson);
    await expect(runButton(page)).toBeEnabled();
    const other = await signInElsewhere(context, browser, b);
    // 1-2: A types, is refused and told; Next, then (below) Back.
    await page.bringToFront();
    await editorOf(page).fill("# A typed after B signed in\n");
    await expect(page.locator("p.border-danger")).toBeVisible({ timeout: 15_000 });
    await page.getByRole("link", { name: "Next" }).click();
    await expect(runButton(page)).toBeEnabled();
    // 3: B has lesson 5 open in the other tab, with a saved draft.
    await other.goto(lesson5);
    await expect(runButton(other)).toBeEnabled();
    const first = other.waitForResponse((r) => r.url().endsWith("/lessons/5/code"));
    await editorOf(other).fill("# B lesson 5 first\n");
    expect((await first).status()).toBe(200);
    const bKey = `cc:draft:${await userTagOf(b)}:w01-python-that-runs-unattended:5`;
    const bDraft = () => other.evaluate((key) => localStorage.getItem(key), bKey);
    await expect.poll(bDraft).toContain("B lesson 5 first");
    // 4: A's page for lesson 2, as rendered for A, is shown again and mounts.
    await page.bringToFront();
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${lesson}$`));
    await expect(runButton(page)).toBeEnabled();
    // 5: B's draft is still there, B's tab says nothing, and what B types is kept and saved.
    expect(await bDraft()).toContain("B lesson 5 first");
    await other.bringToFront();
    const second = other.waitForResponse((r) => r.url().endsWith("/lessons/5/code"));
    await editorOf(other).fill("# B lesson 5 second\n");
    expect((await second).status()).toBe(200);
    expect(await bDraft()).toContain("B lesson 5 second");
    await expect(other.locator("p.border-danger")).toHaveCount(0);
    // 6-7: B's Run saves the code with it, and after a reload B's typing is there.
    const saved = other.waitForResponse((r) => r.url().endsWith("/lessons/5/code"));
    const reported = other.waitForResponse((r) => r.url().endsWith("/lessons/5/run"), {
      timeout: 90_000,
    });
    // The refresh that follows a stored save, awaited before the reload, which it would abort;
    // asked for before the Run, since it can follow the report at once.
    const refreshed = other.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === lesson5 &&
        new URL(r.url()).searchParams.has("_rsc") &&
        !r.request().headers()["next-router-prefetch"],
      { timeout: 90_000 },
    );
    await other.getByRole("button", { name: "Run", exact: true }).click();
    expect((await saved).status()).toBe(200);
    expect((await reported).status()).toBe(200);
    // Read in full, shown, and the prefetches after it settled: a reload during them is
    // aborted in Firefox (qa on #173).
    await (await refreshed).finished();
    await other.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    await other.waitForLoadState("networkidle");
    await other.reload();
    await expect(editorOf(other)).toHaveValue("# B lesson 5 second\n");
    const codes = (email: string) =>
      withTestDatabase(async (client) => {
        const { rows } = await client.query<{ n: number; last_code: string | null }>(
          `SELECT p.screen_index AS n, p.last_code FROM lesson_progress p JOIN users u ON u.id = p.user_id
           WHERE u.email = $1 ORDER BY 1`,
          [email],
        );
        return rows.map((row) => `${row.n}:${row.last_code ?? ""}`);
      });
    expect(await codes(b)).toEqual(["5:# B lesson 5 second\n"]);
    expect(await codes(a)).toEqual([]);
  });

  test("the last console output on this device (L3b-2b-1): after a reload it is back under its label, not announced, and goes at the next Run", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = testEmail(`runner-console-${testInfo.project.name}`);
    await signIn(page, email);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(email, { track: "frontier" });
    await page.goto(lesson);
    // The Run's refresh (its save was stored) is read in full before the reload, which it
    // could otherwise abort (NS_BINDING_ABORTED in Firefox, seen once in 40 under load).
    const refreshed = page.waitForResponse(
      (r) => new URL(r.url()).pathname === lesson && new URL(r.url()).searchParams.has("_rsc"),
    );
    await run(page, WRONG);
    await expect(verdict(page)).toHaveText("✗ Check 1 of 5 failed");
    await (await refreshed).finished();
    // Never sent: no request carries what the program printed.
    const sent: string[] = [];
    page.on("request", (r) => sent.push(r.postData() ?? ""));
    await page.reload();
    const restored = page.locator("[data-restored]");
    await expect(restored).toContainText("From your last run on this device");
    await expect(restored).toContainText("✗ Check 1 of 5 failed");
    await expect(restored).toContainText("got[5, 4, 3, 2, 1, 0]");
    // Outside every live region, and the live verdict is empty.
    expect(
      await restored.evaluate((el) => el.closest("[aria-live], [role=status], [role=log]")),
    ).toBeNull();
    await expect(verdict(page)).toHaveText("");
    await expect(page.getByTestId("console")).not.toContainText("Nothing has run yet");
    expect(sent.join("")).not.toContain("got");
    // The same for this Run's refresh: Firefox aborted the reload once when it began 40 ms
    // after the refresh had (NS_BINDING_ABORTED, full e2e on c3e957c).
    const refreshedAgain = page.waitForResponse(
      (r) => new URL(r.url()).pathname === lesson && new URL(r.url()).searchParams.has("_rsc"),
    );
    await run(page, RIGHT);
    await expect(restored).toHaveCount(0);
    await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed");
    await (await refreshedAgain).finished();
    await page.reload();
    await expect(page.locator("[data-restored]")).toContainText("✓ 5 of 5 checks passed");
    // Removed in another tab, the kept output is not written back (security on #174): a
    // change here writes the draft, and the console key stays gone.
    const key = await page.evaluate(() =>
      Object.keys(localStorage).find((k) => k.startsWith("cc:console:")),
    );
    expect(key).toBeDefined();
    const tab = await page.context().newPage();
    await tab.goto("/en");
    await tab.evaluate((k) => localStorage.removeItem(k), key!);
    await tab.close();
    const draftWritten = page.evaluate(
      () =>
        new Promise<void>((done) => {
          const set = Storage.prototype.setItem;
          Storage.prototype.setItem = function (k: string, v: string) {
            set.call(this, k, v);
            if (k.startsWith("cc:draft:")) done();
          };
        }),
    );
    await page.getByRole("textbox", { name: "Your code" }).press("End");
    await page.keyboard.type("# more");
    await draftWritten;
    expect(await page.evaluate((k) => localStorage.getItem(k), key!)).toBeNull();
  });

  test("qa on #173 (L3b-2b-1): A's text typed just before A's tab closes is removed when B's lesson page loads, with no save of B's", async ({
    page,
    context,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const a = testEmail(`runner-left-a-${testInfo.project.name}`);
    const b = testEmail(`runner-left-b-${testInfo.project.name}`);
    await signIn(page, a);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(a, { track: "frontier" });
    // A's saves never arrive; A types in a tab of its own and closes it within the pause.
    const tab = await context.newPage();
    await context.route("**/lessons/*/code", (route) => route.abort());
    await tab.goto(lesson);
    await expect(runButton(tab)).toBeEnabled();
    await tab.getByRole("textbox", { name: "Your code" }).fill("# A's last words\n");
    const aKey = `cc:draft:${await userTagOf(a)}:w01-python-that-runs-unattended:2`;
    await expect
      .poll(() => tab.evaluate((key) => localStorage.getItem(key), aKey))
      .toContain("A's last words");
    await tab.close();
    await context.unroute("**/lessons/*/code");
    const other = await signInElsewhere(context, browser, b);
    const saves: string[] = [];
    other.on("request", (r) => r.url().endsWith("/code") && saves.push(r.url()));
    const confirmed = other.waitForResponse((r) => r.url().includes("/lessons/3/tests"));
    await other.goto(lesson.replace(/2$/, "3"));
    expect(await (await confirmed).json()).toMatchObject({ same: true });
    await expect
      .poll(() =>
        other.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("cc:"))),
      )
      .toEqual([]);
    expect(saves).toEqual([]);
  });
});

// Offline (plan item L3b-2b-2; the architect's Q2, D4 and his ruling on the page's links; the
// designer's lines). The browser's flag comes from context.setOffline; Firefox still reaches
// localhost under it (seen with Playwright 1.65), so while "offline" the site's API is also
// refused here, as an unreachable network would refuse it.
const OFFLINE =
  "You are offline. Your code is kept on this device and will be saved to your account when you are back online.";
const OFFLINE_NO_COPY =
  "You are offline. Keep this page open: your code will be saved to your account when you are back online.";
const BAR = "You are offline. Your code is kept on this device.";
const BAR_NO_COPY = "You are offline. Keep this page open.";
const NAV = "You are offline: other pages will open once you are back online.";
const DONE_OFFLINE =
  "✓ Lesson 2 done. It is recorded on this device and will be added to your progress once the site can be reached.";
const DONE = "✓ Lesson 2 done. That is 1 of 11 lessons in this course.";
const SIGNED_OUT_QUEUED =
  "This page has stopped saving because you are signed out. Your finished lesson is kept on this device: sign in again, then reload this page to record it.";
const STOPPED =
  "This page has stopped saving because you signed out in another tab. Copy any code you want to keep, then reload the page.";
const OTHER_USER =
  "This page has stopped saving because another tab is now signed in to a different account. Copy any code you want to keep, then reload the page.";
const UNREACHED =
  "Your result was not saved because the site could not be reached. Check your connection, then press Run again.";
const COURSE = "Python that runs unattended";

async function offline(page: Page, off: boolean) {
  if (off) await page.route("**/api/**", (route) => route.abort("internetdisconnected"));
  else await page.unroute("**/api/**");
  await page.context().setOffline(off);
}
/**
 * The worker's Python downloads in flight, per browser context, seen by the context's own
 * request events (they include the workers' requests in Chromium, Firefox and WebKit, checked
 * with Playwright 1.65). Nothing is routed: the responses reach the worker unchanged.
 */
const pythonLoads = new WeakMap<BrowserContext, { requests: Set<Request>; last: number }>();
function watchPython(context: BrowserContext) {
  if (pythonLoads.has(context)) return;
  const loads = { requests: new Set<Request>(), last: Date.now() };
  pythonLoads.set(context, loads);
  const python = (r: Request) => new URL(r.url()).pathname.startsWith("/pyodide/");
  const ended = (r: Request) => {
    if (!python(r)) return;
    loads.requests.delete(r);
    loads.last = Date.now();
  };
  context.on("request", (r) => {
    if (!python(r)) return;
    loads.requests.add(r);
    loads.last = Date.now();
  });
  context.on("requestfinished", ended);
  context.on("requestfailed", ended);
}
/** Opens the lesson with its Python downloads watched from the first request. */
async function open(page: Page) {
  watchPython(page.context());
  await page.goto(lesson);
}

/**
 * A first Run, online: Python is loaded and the tests are here. Its refresh is read in full
 * first: a refresh cut off by going offline is followed by a full load of the page, which
 * offline shows nothing (seen in Chromium). Then the spare worker that Run started has to have
 * its Python too: none in flight and none started for 1.5 s. Offline it could not load it, and
 * the next Run would say Python could not be loaded (Firefox in CI, run 48476263878).
 */
async function warm(page: Page) {
  const refreshed = page.waitForResponse(
    (r) => new URL(r.url()).pathname === lesson && new URL(r.url()).searchParams.has("_rsc"),
  );
  await run(page, WRONG);
  await (await refreshed).finished();
  const loads = pythonLoads.get(page.context())!;
  await expect
    .poll(() => loads.requests.size === 0 && Date.now() - loads.last >= 1_500, {
      timeout: 90_000,
    })
    .toBe(true);
}
/**
 * The lesson tab is closed and the same learner signs in again in the first tab: the lesson's
 * page records the queued pass when it opens, and the device's queue is empty.
 */
async function signedInAgainRecords(page: Page, tab: Page, email: string) {
  await tab.close();
  await rm(path.join(MAGIC_LINK_DIR, `${encodeURIComponent(email)}.txt`), { force: true });
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  const recorded = page.waitForResponse((r) => r.url().endsWith("/lessons/2/run"));
  await page.goto(lesson);
  expect((await recorded).status()).toBe(200);
  await expect(page.getByText(DONE)).toBeVisible();
  expect(await queuedOf(page)).toBeUndefined();
  expect((await lessonRow(email))?.status).toBe("completed");
}
const wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024;
const queuedOf = (page: Page) =>
  page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("cc:draft:"));
    return key ? (JSON.parse(localStorage.getItem(key)!) as { queued?: unknown }).queued : null;
  });
const lessonRow = (email: string) =>
  withTestDatabase(async (client) => {
    const { rows } = await client.query<{ status: string; last_code: string }>(
      `SELECT p.status, p.last_code FROM lesson_progress p JOIN users u ON u.id = p.user_id
       WHERE u.email = $1 AND p.course_id = 'w01-python-that-runs-unattended' AND p.screen_index = 2`,
      [email],
    );
    return rows[0];
  });

test.describe("offline (plan item L3b-2b-2)", () => {
  test("the lines under the editor and in the bar; the page's own links stay, the status shows once; back online the text is saved and the same press navigates", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = testEmail(`runner-offline-${testInfo.project.name}`);
    await signIn(page, email);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(email, { track: "frontier" });
    await open(page);
    await warm(page);
    await offline(page, true);
    const nav = page.getByRole("navigation", { name: "Lesson navigation" });
    await expect(page.getByText(OFFLINE)).toBeVisible();
    // Below lg only; plain text, outside every live region.
    const bar = nav.getByText(BAR, { exact: true });
    await expect(bar).toHaveCount(1);
    if (wide(page)) await expect(bar).toBeHidden();
    else {
      await expect(bar).toBeVisible();
      expect(await bar.evaluate((el) => el.closest("[aria-live], [role=status]"))).toBeNull();
    }
    // The navigation line's region: polite and atomic, there and empty before any press, and
    // not a second status (the page's one is the verdict; the architect's addendum, point 3).
    const navLine = nav.locator('[aria-live="polite"][aria-atomic="true"]');
    await expect(navLine).toHaveCount(1);
    await expect(navLine).toHaveText("");
    const typed = `${WRONG}# typed offline\n`;
    await page.getByRole("textbox", { name: "Your code" }).fill(typed);

    // Next from the keyboard keeps the focus; Previous, the course title and a dot stay too.
    const next = nav.getByRole("link", { name: "Next" });
    await next.focus();
    await page.keyboard.press("Enter");
    await expect(next).toBeFocused();
    await nav.getByRole("link", { name: "Previous" }).click();
    await page.getByRole("link", { name: COURSE, exact: true }).click();
    if (wide(page)) await nav.getByRole("link", { name: /^Lesson 3:/ }).click();
    await next.click();
    await expect(page).toHaveURL(lesson);
    await expect(page.getByRole("textbox", { name: "Your code" })).toHaveValue(typed);
    await expect(navLine).toHaveText(NAV);
    await expect(page.getByText(NAV)).toHaveCount(1);
    await expect(page.locator('[role="status"]')).toHaveCount(1);
    // The navigation line takes the bar's reminder's place.
    await expect(nav.getByText(BAR, { exact: true })).toHaveCount(0);

    // Back online: the lines go, nothing navigates by itself, the typed text is saved.
    const saved = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().endsWith("/lessons/2/code") &&
        r.request().postData()?.includes("# typed offline") === true,
    );
    await offline(page, false);
    expect((await saved).status()).toBe(200);
    await expect(page.getByText(OFFLINE)).toHaveCount(0);
    await expect(navLine).toHaveText("");
    await expect(nav.getByText(BAR, { exact: true })).toHaveCount(0);
    await expect(page).toHaveURL(lesson);
    expect((await lessonRow(email))?.last_code).toBe(typed);
    await nav.getByRole("link", { name: "Previous" }).click();
    await expect(page).toHaveURL(lesson.replace(/2$/, "1"));
  });

  test("a pass offline: its card and its queue on the device; back online it is recorded and the card becomes the done card in place", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = testEmail(`runner-offline-pass-${testInfo.project.name}`);
    await signIn(page, email);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(email, { track: "frontier" });
    await open(page);
    await warm(page);
    await offline(page, true);
    await run(page, RIGHT);
    await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed");
    const card = page.locator("[data-notes] p").first();
    await expect(card).toHaveText(DONE_OFFLINE);
    await expect(page.locator("[data-notes] p")).toHaveCount(1);
    expect(await queuedOf(page)).toEqual({ passed: true, total: 5, failedCheck: null });
    // Next waits for the server (#131): Run stays the filled one (the architect's addendum).
    await page.mouse.move(0, 0);
    await expect.poll(() => filled(page)).toEqual(["Run"]);
    expect((await lessonRow(email))?.status).toBe("started");

    // Recorded in place at `online`: the first attempt can be refused while the network comes
    // back, so up to two retries, 2 and 4 s later (the architect's second addendum).
    const recorded = page.waitForResponse(
      (r) => r.url().endsWith("/lessons/2/run") && r.status() === 200,
      { timeout: 30_000 },
    );
    await offline(page, false);
    expect((await recorded).status()).toBe(200);
    await expect(card).toHaveText(DONE);
    await expect(page.locator("[data-notes] p")).toHaveCount(1);
    await page.mouse.move(0, 0);
    await expect.poll(() => filled(page)).toEqual(["Next"]);
    expect(await queuedOf(page)).toBeUndefined();
    expect((await lessonRow(email))?.status).toBe("completed");
  });

  test("signed out with a pass queued: one framed line says the lesson is kept; with the tab closed and the learner signed in again, the lesson's page records it when it opens", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = testEmail(`runner-offline-out-${testInfo.project.name}`);
    await signIn(page, email);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(email, { track: "frontier" });
    // The lesson in a tab of its own, closed later.
    const tab = await page.context().newPage();
    await open(tab);
    await warm(tab);
    await offline(tab, true);
    await run(tab, RIGHT);
    await expect(tab.getByText(DONE_OFFLINE)).toBeVisible();
    // The session ends while offline: the queued pass is answered 401 when back. The text not
    // yet saved waits until the pass has had its 401: a 401 on either write stops the page, so
    // the code save's, first, would leave the pass's retry unsent (plan item FL1, issue #223).
    await tab.context().clearCookies();
    const refused = tab.waitForResponse(
      (r) => r.url().endsWith("/lessons/2/run") && r.status() === 401,
      { timeout: 30_000 },
    );
    let release = () => {};
    const passRefused = new Promise<void>((done) => (release = done));
    void refused.then(release, release);
    await tab.route("**/lessons/2/code", async (route) => {
      await passRefused;
      await route.continue();
    });
    const codeRefused = tab.waitForResponse(
      (r) => r.url().endsWith("/lessons/2/code") && r.status() === 401,
      { timeout: 30_000 },
    );
    let passes = 0;
    tab.on("request", (r) => {
      if (r.url().endsWith("/lessons/2/run")) passes += 1;
    });
    await offline(tab, false);
    expect((await refused).status()).toBe(401);
    const passesAtRefusal = passes;
    // The held save is let go, and has its own 401.
    await codeRefused;
    await expect(tab.getByText(SIGNED_OUT_QUEUED)).toBeVisible();
    await expect(tab.getByText(SIGNED_OUT_QUEUED)).toBeInViewport();
    await expect(tab.getByText(SIGNED_OUT_QUEUED)).toHaveCount(1);
    // The page has stopped: no pass leaves it after the 401, past the 2-second retry.
    await tab.waitForTimeout(3_000);
    expect(passes).toBe(passesAtRefusal);
    await expect(tab.getByText(SIGNED_OUT_QUEUED)).toHaveCount(1);
    expect(await queuedOf(tab)).toEqual({ passed: true, total: 5, failedCheck: null });
    expect((await lessonRow(email))?.status).toBe("started");
    await signedInAgainRecords(page, tab, email);
  });

  test("signed out with a pass queued, and the first run after coming back online fails unanswered: the code save's 401 stops the page, no run is sent again, and the lesson's page records the pass when it next opens signed in (plan item FL1, issue #223)", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = testEmail(`runner-offline-first-${testInfo.project.name}`);
    await signIn(page, email);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(email, { track: "frontier" });
    const tab = await page.context().newPage();
    await open(tab);
    await warm(tab);
    await offline(tab, true);
    await run(tab, RIGHT);
    await expect(tab.getByText(DONE_OFFLINE)).toBeVisible();
    await tab.context().clearCookies();
    // From the moment the tab is back online: every pass sent, and the first one aborted once,
    // as if it had still met the offline flag (the failure the trace of #223 shows). The text
    // not yet saved waits until that pass has been aborted, so the order is always this one.
    let online = false;
    const passes: string[] = [];
    const order: string[] = [];
    tab.on("request", (r) => {
      if (online && r.url().endsWith("/lessons/2/run")) passes.push(r.url());
    });
    tab.on("response", (r) => {
      if (r.url().endsWith("/lessons/2/code") && r.status() === 401) order.push("code 401");
    });
    let aborted = false;
    let releaseCode = () => {};
    const passAborted = new Promise<void>((done) => (releaseCode = done));
    await tab.route("**/lessons/2/run", async (route) => {
      if (!online) return route.fallback();
      if (aborted) return route.continue();
      aborted = true;
      await route.abort("internetdisconnected");
      order.push("run aborted");
      releaseCode();
    });
    await tab.route("**/lessons/2/code", async (route) => {
      if (!online) return route.fallback();
      await passAborted;
      await route.continue();
    });
    const codeRefused = tab.waitForResponse(
      (r) => r.url().endsWith("/lessons/2/code") && r.status() === 401,
      { timeout: 30_000 },
    );
    online = true;
    await offline(tab, false);
    await codeRefused;
    await expect(tab.getByText(SIGNED_OUT_QUEUED)).toBeVisible();
    await expect(tab.getByText(SIGNED_OUT_QUEUED)).toBeInViewport();
    await expect(tab.getByText(SIGNED_OUT_QUEUED)).toHaveCount(1);
    // The aborted pass came first, then the save's 401 stopped the page.
    expect(aborted).toBe(true);
    expect(order.slice(0, 2)).toEqual(["run aborted", "code 401"]);
    // The page has stopped: its pending retry of the pass is not sent.
    expect(passes).toHaveLength(1);
    await tab.waitForTimeout(3_000);
    expect(passes).toHaveLength(1);
    expect(await queuedOf(tab)).toEqual({ passed: true, total: 5, failedCheck: null });
    expect((await lessonRow(email))?.status).toBe("started");
    await signedInAgainRecords(page, tab, email);
  });

  test("signed out with a pass queued, then signed out in another tab: the card and the kept-lesson line go, and the line is the sign-out's (reviewer M1)", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = testEmail(`runner-offline-halt-${testInfo.project.name}`);
    await signIn(page, email);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(email, { track: "frontier" });
    const tab = await page.context().newPage();
    await open(tab);
    await warm(tab);
    await offline(tab, true);
    await run(tab, RIGHT);
    await expect(tab.getByText(DONE_OFFLINE)).toBeVisible();
    await tab.context().clearCookies();
    const refused = tab.waitForResponse(
      (r) => r.url().endsWith("/lessons/2/run") && r.status() === 401,
      { timeout: 30_000 },
    );
    await offline(tab, false);
    expect((await refused).status()).toBe(401);
    await expect(tab.getByText(SIGNED_OUT_QUEUED)).toBeVisible();
    await expect(tab.getByText(DONE_OFFLINE)).toBeVisible();
    // Signed in again in the first tab, and signed out there: the device is cleared.
    await rm(path.join(MAGIC_LINK_DIR, `${encodeURIComponent(email)}.txt`), { force: true });
    await signIn(page, email);
    await page.goto("/en");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/en\/sign-in$/);
    await expect(tab.getByText(STOPPED)).toBeVisible();
    await expect(tab.getByText(SIGNED_OUT_QUEUED)).toHaveCount(0);
    await expect(tab.getByText(DONE_OFFLINE)).toHaveCount(0);
    // No draft is left on the device, and so no queue.
    expect(await queuedOf(tab)).toBeNull();
    expect((await lessonRow(email))?.status).toBe("started");
  });

  test("a pass queued, then another account signs in on the device: A's page stops with its line, the card goes, nothing of A's is kept and no pass is recorded (qa's T3, reviewer M1)", async ({
    page,
    context,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const a = testEmail(`runner-offline-a-${testInfo.project.name}`);
    const b = testEmail(`runner-offline-b-${testInfo.project.name}`);
    await signIn(page, a);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(a, { track: "frontier" });
    const tab = await context.newPage();
    await open(tab);
    await warm(tab);
    await offline(tab, true);
    await run(tab, RIGHT);
    await expect(tab.getByText(DONE_OFFLINE)).toBeVisible();
    // The device is back online, but A's page still cannot reach the site while B signs in.
    await context.setOffline(false);
    await signInElsewhere(context, browser, b);
    // Every answer to the page's pass from here on: the server never accepts it.
    const passAnswers: number[] = [];
    tab.on("response", (r) => {
      if (r.url().endsWith("/lessons/2/run")) passAnswers.push(r.status());
    });
    // A's page reaches the site again at its next `online`: B's session refuses its first
    // write there, the queued pass or the text not yet saved, whichever arrives first (both are
    // sent at `online`; a gate run on c7c325c saw the save refused first), and the page stops.
    const refused = tab.waitForResponse(
      (r) => /\/lessons\/2\/(run|code)$/.test(r.url()) && r.status() === 403,
      { timeout: 30_000 },
    );
    await tab.unroute("**/api/**");
    await context.setOffline(true);
    await context.setOffline(false);
    expect((await refused).status()).toBe(403);
    await expect(tab.getByText(OTHER_USER)).toBeVisible();
    await expect(tab.getByText(DONE_OFFLINE)).toHaveCount(0);
    const tagA = await userTagOf(a);
    await expect
      .poll(() =>
        tab.evaluate((tag) => Object.keys(localStorage).filter((k) => k.includes(tag)), tagA),
      )
      .toEqual([]);
    expect(await lessonRow(a)).toMatchObject({ status: "started" });
    expect(await lessonRow(b)).toBeUndefined();
    expect(passAnswers.filter((status) => status >= 200 && status < 300)).toEqual([]);
  });

  test("qa's T3, in a fixed order: the page's saves are held until the queued pass is refused, so the pass itself gets B's 403 (other_user); then the page stops, the card goes, nothing of A's is kept and nothing is recorded", async ({
    page,
    context,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const a = testEmail(`runner-offline-a2-${testInfo.project.name}`);
    const b = testEmail(`runner-offline-b2-${testInfo.project.name}`);
    await signIn(page, a);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(a, { track: "frontier" });
    const tab = await context.newPage();
    await open(tab);
    await warm(tab);
    await offline(tab, true);
    await run(tab, RIGHT);
    await expect(tab.getByText(DONE_OFFLINE)).toBeVisible();
    await context.setOffline(false);
    await signInElsewhere(context, browser, b);
    const passAnswers: number[] = [];
    tab.on("response", (r) => {
      if (r.url().endsWith("/lessons/2/run")) passAnswers.push(r.status());
    });
    // The text not yet saved waits until the pass has had B's answer (a retry after `online`
    // sends it again if the first try still met the offline flag).
    const refused = tab.waitForResponse(
      (r) => r.url().endsWith("/lessons/2/run") && r.status() === 403,
      { timeout: 30_000 },
    );
    let release = () => {};
    const passRefused = new Promise<void>((done) => (release = done));
    void refused.then(release, release);
    await tab.route("**/lessons/2/code", async (route) => {
      await passRefused;
      await route.continue();
    });
    await tab.unroute("**/api/**");
    await context.setOffline(true);
    await context.setOffline(false);
    expect(await (await refused).json()).toEqual({ error: "other_user" });
    await expect(tab.getByText(OTHER_USER)).toBeVisible();
    await expect(tab.getByText(DONE_OFFLINE)).toHaveCount(0);
    const tagA = await userTagOf(a);
    await expect
      .poll(() =>
        tab.evaluate((tag) => Object.keys(localStorage).filter((k) => k.includes(tag)), tagA),
      )
      .toEqual([]);
    expect(await lessonRow(a)).toMatchObject({ status: "started" });
    expect(await lessonRow(b)).toBeUndefined();
    expect(passAnswers.filter((status) => status >= 200 && status < 300)).toEqual([]);
  });

  test("where the device keeps nothing, a pass offline is not queued: the not-saved note, no done card, and nothing sent back online", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = testEmail(`runner-offline-nocopy-${testInfo.project.name}`);
    await signIn(page, email);
    await expect(page.getByTestId("signed-in-as")).toBeVisible();
    await grant(email, { track: "frontier" });
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("The operation is insecure.", "SecurityError");
        },
      });
    });
    await open(page);
    await warm(page);
    await offline(page, true);
    await expect(page.getByText(OFFLINE_NO_COPY)).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Lesson navigation" });
    if (!wide(page)) await expect(nav.getByText(BAR_NO_COPY, { exact: true })).toBeVisible();
    await run(page, RIGHT);
    await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed");
    await expect(page.getByText(UNREACHED)).toBeVisible();
    await expect(page.getByText(DONE_OFFLINE)).toHaveCount(0);
    await expect(page.getByText("✓ Lesson 2 done.", { exact: false })).toHaveCount(0);
    const reports: string[] = [];
    page.on("request", (r) => r.url().endsWith("/lessons/2/run") && reports.push(r.url()));
    await offline(page, false);
    await expect(page.getByText(OFFLINE_NO_COPY)).toHaveCount(0);
    // The next Run's report is the only one sent: no queue was kept in memory either.
    await run(page, RIGHT);
    await expect(page.getByText(DONE)).toBeVisible();
    expect(reports).toHaveLength(1);
    expect((await lessonRow(email))?.status).toBe("completed");
  });
});
