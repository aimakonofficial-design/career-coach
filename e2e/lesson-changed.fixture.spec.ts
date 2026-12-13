import type { Browser, Page, TestInfo } from "@playwright/test";
import { withTestDatabase } from "./database";
import { expect, fixtureFingerprints, fixtureScreens, leaked, test } from "./fixture-test";
import { grant, signIn, testEmail } from "./helpers";

// Plan item L3b-2b-3 on the fixture server (plan 11.5, "Needs re-check"; the architect's
// ruling D2; the designer's L3b-2b-3): a lesson whose exercise changed since it was completed
// or started keeps the learner's code and offers the lesson's starting code. The test writes
// the row under another fingerprint straight into the test database, as `grant()` writes
// enrolments.
const course = "w01-fixture-first";
const lesson = (n: number, locale = "en") => `/${locale}/courses/${course}/lessons/${n}`;
const exercise = (n: number) => fixtureScreens(course)[n - 1]!.exercise!;
const STARTER = exercise(2).starter;
const MINE = "def triple(n):\n    return n  # mine";
const RIGHT = exercise(2).solution;
const RECHECK =
  "This lesson's exercise changed after you finished it. It still counts as done. Run your code again to check it against the new version.";
const CHANGED =
  "This lesson's exercise changed since you last worked on it. Your code is still in the editor: run it to check it against the new version.";
const USED = "The starting code is now in the editor.";
const CONFLICT = "Newer code for this lesson was saved in another tab or on another device.";

const editor = (page: Page) => page.getByRole("textbox", { name: "Your code" });
const runButton = (page: Page) => page.getByRole("button", { name: "Run", exact: true });
const note = (page: Page) => page.getByTestId("changed-note");
const show = (page: Page) => page.getByRole("button", { name: "Show the starting code" });
const block = (page: Page) => page.getByRole("region", { name: "Starting code" });
const use = (page: Page) => page.getByRole("button", { name: "Use the starting code" });
const undo = (page: Page) => page.getByRole("button", { name: "Put back your code" });
const isSave = (request: { method(): string; url(): string }) =>
  request.method() === "POST" &&
  new URL(request.url()).pathname === `/api/courses/${course}/lessons/2/code`;

async function learner(page: Page, name: string) {
  const email = testEmail(name);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "fixture" });
  return email;
}

/** Lesson 2's row under a fingerprint the content no longer has. */
async function oldRow(email: string, status: "completed" | "started", code: string) {
  await withTestDatabase(async (client) => {
    const written = await client.query(
      `INSERT INTO lesson_progress (id, user_id, course_id, screen_index, status, content_hash,
         last_code, code_version, completed_at, updated_at, activity_at)
       SELECT gen_random_uuid()::text, id, $2, 2, $3::"LessonStatus", 'an older fingerprint', $4, 1,
         CASE WHEN $3 = 'completed' THEN timezone('UTC', now()) END,
         timezone('UTC', now()), timezone('UTC', now())
       FROM users WHERE email = $1`,
      [email, course, status, code],
    );
    expect(written.rowCount).toBe(1);
  });
}

const storedHash = (email: string) =>
  withTestDatabase(async (client) => {
    const { rows } = await client.query<{ content_hash: string | null }>(
      `SELECT p.content_hash FROM lesson_progress p JOIN users u ON u.id = p.user_id
       WHERE u.email = $1 AND p.course_id = $2 AND p.screen_index = 2`,
      [email, course],
    );
    return rows[0]?.content_hash ?? null;
  });

/** A second device of the same learner: its own context, the session's cookie, nothing kept. */
async function secondDevice(
  page: Page,
  browser: Browser,
  testInfo: TestInfo,
  extraHTTPHeaders: Record<string, string> | undefined,
) {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL } =
    testInfo.project.use;
  const { cookies } = await page.context().storageState();
  const other = await browser.newContext({
    ...{ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL, extraHTTPHeaders },
    storageState: { cookies, origins: [] },
  });
  return { other, second: await other.newPage() };
}

/** Types the code, presses Run and waits until that run has ended and its refresh has landed. */
async function run(page: Page, code: string) {
  // Hydrated first: a fill during hydration can land in front of the code (CI run 48456535879).
  await expect(runButton(page)).toBeEnabled();
  await editor(page).fill(code);
  const console = page.getByTestId("console");
  const before = Number(await console.getAttribute("data-runs"));
  const refreshed = page.waitForResponse(
    (r) => r.request().headers()["rsc"] === "1" && new URL(r.url()).pathname === lesson(2),
  );
  await runButton(page).click();
  await expect(console).toHaveAttribute("data-runs", String(before + 1), { timeout: 90_000 });
  await refreshed;
}

/** The lesson page's HTML and its RSC answer, as the browser gets them. */
async function answers(page: Page, url: string) {
  const html = await page.request.get(url);
  const rsc = await page.request.get(url, { headers: { RSC: "1" } });
  expect(html.status()).toBe(200);
  expect(rsc.headers()["content-type"]).toMatch(/^text\/x-component/);
  return [await html.text(), await rsc.text()];
}

test("a completed lesson whose exercise changed: done, with the note and the learner's code; a failed Run leaves both, a pass removes the note", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const email = await learner(page, `fixture-recheck-${testInfo.project.name}`);
  await oldRow(email, "completed", MINE);

  await page.goto(`/en/courses/${course}`);
  await expect(page.getByRole("main")).toContainText("Done · lesson changed, run it again");
  await expect(page.getByRole("main")).toContainText("1 of 4 lessons done");

  await page.goto(lesson(2));
  await expect(note(page)).toContainText(RECHECK);
  await expect(editor(page)).toHaveValue(MINE);
  // Not live, and nothing moved the focus when the page opened.
  await expect(note(page).locator("xpath=ancestor-or-self::*[@aria-live]")).toHaveCount(0);
  await expect(page.locator("body")).toBeFocused();

  // A failed Run: still done, the note still there, the stored fingerprint still the old one.
  await run(page, "def triple(n):\n    return n");
  await expect(page.getByTestId("console")).toContainText("triple(2) should be 6");
  await expect(note(page)).toContainText(RECHECK);
  await page.reload();
  await expect(note(page)).toContainText(RECHECK);
  expect(await storedHash(email)).toBe("an older fingerprint");
  await page.goto(`/en/courses/${course}`);
  await expect(page.getByRole("main")).toContainText("1 of 4 lessons done");

  // A pass: the note goes with the done card, and is not there on the next visit.
  await page.goto(lesson(2));
  await run(page, RIGHT);
  await expect(page.getByText("✓ Lesson 2 done.")).toBeVisible();
  await expect(note(page)).toHaveCount(0);
  await page.reload();
  await expect(editor(page)).toHaveValue(RIGHT);
  await expect(note(page)).toHaveCount(0);
  const stored = await storedHash(email);
  expect(stored).not.toBe("an older fingerprint");
  expect(fixtureFingerprints(course)).toContain(stored);
});

test("a started lesson whose exercise changed keeps the learner's code; the starting code is offered, used and put back; the note lasts the visit; nothing hidden reaches the browser", async ({
  page,
  browser,
  extraHTTPHeaders,
}, testInfo) => {
  test.setTimeout(180_000);
  const email = await learner(page, `fixture-changed-${testInfo.project.name}`);
  await oldRow(email, "started", MINE);
  await page.goto(lesson(2));
  await expect(note(page)).toContainText(CHANGED);
  await expect(editor(page)).toHaveValue(MINE);

  // The page's HTML and RSC answer: the starter, and no fingerprint, test or solution.
  const hashes = fixtureFingerprints(course);
  const hidden = [RIGHT.split("\n")[1]!.trim(), ...exercise(2).tests.split("\n")];
  for (const text of await answers(page, lesson(2))) {
    expect(text).not.toMatch(/contentHash|content_hash|an older fingerprint/);
    for (const hash of hashes) expect(text).not.toContain(hash);
    expect(leaked(hidden, text)).toEqual([]);
  }

  // A second device of the same learner, before anything is saved: the same code and note.
  const { other, second } = await secondDevice(page, browser, testInfo, extraHTTPHeaders);
  await second.goto(lesson(2));
  await expect(note(second)).toContainText(CHANGED);
  await expect(editor(second)).toHaveValue(MINE);
  await other.close();

  // Show: the block, named, focusable, scrolled inside itself; closed again by Hide.
  await expect(block(page)).toBeHidden();
  await expect(runButton(page)).toBeEnabled();
  await show(page).click();
  await expect(page.getByRole("button", { name: "Hide the starting code" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(block(page)).toHaveText(STARTER);
  await expect(block(page)).toHaveAttribute("tabindex", "0");
  await expect(block(page)).toHaveCSS("overflow", "auto");
  // Reached by Tab, the block shows the project's focus outline: 2px, solid, --foreground.
  await page.getByRole("button", { name: "Hide the starting code" }).focus();
  await page.keyboard.press("Tab");
  await expect(block(page)).toBeFocused();
  const foreground = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.color = "var(--foreground)";
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });
  await expect(block(page)).toHaveCSS("outline-style", "solid");
  await expect(block(page)).toHaveCSS("outline-width", "2px");
  await expect(block(page)).toHaveCSS("outline-color", foreground);

  // Use: the starter in the editor, Run focused, the line and the undo; the block closed.
  await use(page).click();
  await expect(editor(page)).toHaveValue(STARTER);
  await expect(runButton(page)).toBeFocused();
  await expect(note(page).locator("[aria-live=polite]")).toHaveText(`${USED}Put back your code`);
  await expect(block(page)).toBeHidden();
  await expect(show(page)).toHaveAttribute("aria-expanded", "false");
  // Undo: the learner's code back, Run focused, the line gone.
  await undo(page).click();
  await expect(editor(page)).toHaveValue(MINE);
  await expect(runButton(page)).toBeFocused();
  await expect(page.getByText(USED)).toHaveCount(0);
  // The undo goes at the next edit.
  await show(page).click();
  await use(page).click();
  await editor(page).press("End");
  await editor(page).pressSequentially("x");
  await expect(undo(page)).toHaveCount(0);
  await expect(page.getByText(USED)).toHaveCount(0);

  // Used again, the starting code is saved after the pause like typing.
  await editor(page).fill(MINE);
  await show(page).click();
  const saved = page.waitForResponse((r) => isSave(r.request()));
  await use(page).click();
  expect((await saved).status()).toBe(200);
  // The undo goes at a Run too; the note stays for the rest of this visit.
  const runs = page.getByTestId("console");
  await runButton(page).click();
  await expect(runs).toHaveAttribute("data-runs", "1", { timeout: 90_000 });
  await expect(undo(page)).toHaveCount(0);
  await expect(note(page)).toContainText(CHANGED);
  // The next visit: the starting code is the saved code, and the note has gone.
  await page.reload();
  await expect(editor(page)).toHaveValue(STARTER);
  await expect(note(page)).toHaveCount(0);
});

// Reviewer M1 and qa on #178: answering the conflict decides which code stands, so the line
// saying the starting code is there and its undo go with either answer; an undo left behind
// would put back older text over the code just chosen.
const ELSEWHERE = "def triple(n):\n    return 3 * n  # elsewhere";
for (const when of ["after Use", "while the conflict line shows"] as const)
  for (const answer of ["Use the newer code", "Keep the code shown here"] as const)
    test(`"${answer}" after Use ${when === "after Use" ? "met a conflict" : "pressed while a conflict line shows"}: no line about the starting code and no undo are left`, async ({
      page,
      browser,
      extraHTTPHeaders,
    }, testInfo) => {
      const email = await learner(
        page,
        `fixture-changed-conflict-${when.split(" ")[0]}-${answer.split(" ")[0]!.toLowerCase()}-${testInfo.project.name}`,
      );
      await oldRow(email, "started", MINE);
      await page.goto(lesson(2));
      await expect(note(page)).toContainText(CHANGED);
      await expect(runButton(page)).toBeEnabled();
      // Another device saves other code: this page's version is now behind.
      const { other, second } = await secondDevice(page, browser, testInfo, extraHTTPHeaders);
      await second.goto(lesson(2));
      // Hydrated first: a fill during the page's first effects can lose its select-all to the
      // caret's restore and land in front of the code (CI run 48456535879).
      await expect(runButton(second)).toBeEnabled();
      const elsewhere = second.waitForResponse((r) => isSave(r.request()));
      await editor(second).fill(ELSEWHERE);
      await expect(editor(second)).toHaveValue(ELSEWHERE);
      expect((await elsewhere).status()).toBe(200);
      await other.close();
      const conflictLine = page.getByRole("group", { name: CONFLICT });
      if (when === "while the conflict line shows") {
        const refused = page.waitForResponse((r) => isSave(r.request()));
        await editor(page).fill(`${MINE}\n# typed here`);
        expect((await refused).status()).toBe(409);
        await expect(conflictLine).toBeVisible();
      }
      await show(page).click();
      const refused =
        when === "after Use" ? page.waitForResponse((r) => isSave(r.request())) : null;
      await use(page).click();
      await expect(page.getByText(USED)).toBeVisible();
      if (refused) expect((await refused).status()).toBe(409);
      await expect(conflictLine).toBeVisible();
      await conflictLine.getByRole("button", { name: answer }).click();
      await expect(editor(page)).toHaveValue(answer === "Use the newer code" ? ELSEWHERE : STARTER);
      await expect(page.getByText(USED)).toHaveCount(0);
      await expect(undo(page)).toHaveCount(0);
    });

test("in a browser told it is not supported, with no Run, Use and Put back leave the focus in the editor", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `fixture-changed-unsupported-${testInfo.project.name}`);
  await oldRow(email, "started", MINE);
  // The tests route's answer to a browser that sends no fetch metadata (decision 0013 item 6).
  await page.route(`**/api/courses/${course}/lessons/2/tests*`, (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ error: "no_fetch_metadata" }),
    }),
  );
  await page.goto(lesson(2));
  await expect(
    page.getByRole("alert").filter({ hasText: "This browser is too old for the exercises." }),
  ).toBeVisible();
  await expect(runButton(page)).toHaveCount(0);
  await show(page).click();
  await use(page).click();
  await expect(editor(page)).toHaveValue(STARTER);
  await expect(editor(page)).toBeFocused();
  await undo(page).click();
  await expect(editor(page)).toHaveValue(MINE);
  await expect(editor(page)).toBeFocused();
});

test("a lesson whose exercise did not change carries no note and no second copy of the starter", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `fixture-unchanged-${testInfo.project.name}`);
  const saved = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === `/api/courses/${course}/lessons/3/code`,
  );
  await page.goto(lesson(3));
  await expect(runButton(page)).toBeEnabled();
  await editor(page).fill("print('mine')");
  await expect(editor(page)).toHaveValue("print('mine')");
  expect((await saved).status()).toBe(200);
  await page.reload();
  await expect(editor(page)).toHaveValue("print('mine')");
  await expect(note(page)).toHaveCount(0);
  // As on main: with a saved code, the starter is not on the page at all.
  for (const text of await answers(page, lesson(3)))
    expect(leaked([exercise(3).starter.split("\n")[0]!], text)).toEqual([]);
  expect(email).toBeTruthy();
});

test("the note at 320 px: no sideways scroll with the starting code open or used, and 44 px targets, in English, Russian and Uzbek", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `fixture-changed-320-${testInfo.project.name}`);
  await page.setViewportSize({ width: 320, height: 720 });
  const run = { en: "Run", ru: "Запустить", uz: "Ishga tushirish" };
  for (const locale of ["en", "ru", "uz"] as const) {
    // Each language opens the row as it was: the save after Use stored the new fingerprint.
    await withTestDatabase((client) =>
      client.query(
        `DELETE FROM lesson_progress p USING users u WHERE u.id = p.user_id AND u.email = $1`,
        [email],
      ),
    );
    await oldRow(email, "started", `${MINE}\n# ${"a long line ".repeat(30)}`);
    await page.goto(lesson(2, locale));
    // Hydrated first: a press during hydration can be lost (#183).
    await expect(page.getByRole("button", { name: run[locale], exact: true })).toBeEnabled();
    await expect(note(page)).toBeVisible();
    await note(page).getByRole("button").first().click();
    // Named in the page's language: "Starting code", "Начальный код", "Boshlang‘ich kod".
    await expect(note(page).getByRole("region")).toBeVisible();
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    const targets = async () => {
      for (const box of await note(page).getByRole("button").all())
        expect((await box.boundingBox())?.height, locale).toBeGreaterThanOrEqual(44);
    };
    expect(await wide(), locale).toBe(true);
    await targets();
    // Used: the line and the undo beside it; then its save, so none is left on the way.
    const saved = page.waitForResponse((r) => isSave(r.request()));
    await note(page).getByRole("button").nth(1).click();
    await expect(note(page).getByRole("button")).toHaveCount(2);
    expect(await wide(), locale).toBe(true);
    await targets();
    expect((await saved).status(), locale).toBe(200);
    // The device's draft of the saved starter is newer than the row written again: it goes.
    // The lesson page is left first: it may still write its draft after the save's answer
    // has reached the test (#179's run), and a page of the site with no lesson cannot.
    await page.goto("/favicon.ico");
    await page.evaluate(() => localStorage.clear());
  }
});
