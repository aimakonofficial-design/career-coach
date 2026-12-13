import { readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Browser, type Page, type Response, type Route } from "@playwright/test";
import { withTestDatabase } from "./database";
import { MAGIC_LINK_DIR } from "../playwright.config";
import { grant, signIn, testEmail } from "./helpers";
import { test as gated } from "./site-gate";

// Plan for Phase 2, item L3 (sections 4.4 and 8, "The editor remembers"; journey 3; issue
// #157): the lesson's draft on this device, the saves to the server and the version that
// decides between them, the conflict line, clearing at sign-out, and the client router's
// cache after a save or a pass.
const course = "w01-python-that-runs-unattended";
const lessonPath = (n: number, locale = "en") => `/${locale}/courses/${course}/lessons/${n}`;
const screens = JSON.parse(
  readFileSync(path.resolve(__dirname, `../content/courses/${course}/screens.en.json`), "utf8"),
) as { exercise: { starter: string } | null }[];
const STARTER = screens[1]?.exercise?.starter ?? "";
const WRONG = "def countdown(n):\n    while n >= 0:\n        yield n\n        n -= 1\n";
const RIGHT = "def countdown(n):\n    while n > 0:\n        yield n\n        n -= 1\n";
const CONFLICT = "Newer code for this lesson was saved in another tab or on another device.";
const STORAGE_OFF =
  "Your code is still saved to your account. This browser can't also keep a copy on this device (its storage is full or turned off).";
const USE = "Use the newer code";
const STOPPED =
  "This page has stopped saving because you signed out in another tab. Copy any code you want to keep, then reload the page.";
const KEEP = "Keep the code shown here";
const SIGNED_OUT =
  "This page has stopped saving because you are signed out. Sign in again, then reload this page.";

const editor = (page: Page) => page.getByRole("textbox", { name: "Your code" });
const runButton = (page: Page) => page.getByRole("button", { name: "Run", exact: true });
const consoleBox = (page: Page) => page.getByTestId("console");
const conflictLine = (page: Page) => page.getByRole("group", { name: CONFLICT });
const isSave = (request: { method(): string; url(): string }) =>
  request.method() === "POST" &&
  new URL(request.url()).pathname === `/api/courses/${course}/lessons/2/code`;
/** The site's keys on this device. */
const siteKeys = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("cc:")));

async function signedIn(page: Page, name: string) {
  const email = testEmail(`drafts-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });
  return email;
}

/** A second device: its own browser context, signed in as the same learner. */
async function secondDevice(browser: Browser, email: string, contextOptions: object) {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  // The first sign-in's link is used: the helper must wait for the new one.
  await rm(path.join(MAGIC_LINK_DIR, `${encodeURIComponent(email)}.txt`), { force: true });
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  return page;
}

/** Two animation frames: React has committed, and its effects have run. */
const frames = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );

/** Types the code and presses Run, then waits until that run has ended. */
async function run(page: Page, code: string) {
  // Hydrated first: a fill during hydration can land in front of the code (CI run 48456535879).
  await expect(runButton(page)).toBeEnabled();
  await editor(page).fill(code);
  const before = Number(await consoleBox(page).getAttribute("data-runs"));
  await runButton(page).click();
  await expect(consoleBox(page)).toHaveAttribute("data-runs", String(before + 1), {
    timeout: 90_000,
  });
  await page.mouse.move(0, 0);
}

/** Replaces the code and waits for the save that follows the pause. */
async function typeAndWaitForSave(page: Page, code: string) {
  const saved = page.waitForResponse((response) => isSave(response.request()));
  await editor(page).fill(code);
  await expect(editor(page)).toHaveValue(code);
  return saved;
}

async function storedCode(email: string) {
  return withTestDatabase(async (client) => {
    const { rows } = await client.query<{ last_code: string | null; code_version: number }>(
      `SELECT p.last_code, p.code_version FROM lesson_progress p JOIN users u ON u.id = p.user_id
       WHERE u.email = $1 AND p.course_id = $2 AND p.screen_index = 2`,
      [email, course],
    );
    return rows[0] ?? null;
  });
}

/** The text of every visible link and button whose background is the --primary token. */
function filled(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = "var(--primary)";
    document.body.append(probe);
    const primary = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [...document.querySelectorAll("a, button")]
      .filter((element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return box.width > 0 && style.visibility !== "hidden" && style.backgroundColor === primary;
      })
      .map((element) => element.textContent?.trim());
  });
}

/**
 * Holds the answers to the client router's requests for lesson 2 (`?_rsc=`, the refresh after
 * a save or a pass) from the `from`-th one on, until `release` is called: a navigation made
 * meanwhile discards that refresh (Next 15.5, `app-router-instance.js`, `dispatchAction`).
 */
async function holdRefreshes(page: Page, from: number) {
  let seen = 0;
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname === lessonPath(2) && url.searchParams.has("_rsc"),
    async (route: Route) => {
      seen += 1;
      if (seen >= from) await released;
      await route.continue();
    },
  );
  return { release, seen: () => seen };
}

test("issue #157 case B: Next while the save's refresh is on its way, then Back: the saved code, and no conflict", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await signedIn(page, `case-b-${testInfo.project.name}`);
  await page.goto(lessonPath(2));
  await expect(editor(page)).toHaveValue(STARTER);
  const held = await holdRefreshes(page, 1);
  await run(page, WRONG);
  await expect.poll(held.seen).toBe(1);
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(new RegExp(`${lessonPath(3)}$`));
  held.release();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${lessonPath(2)}$`));
  await expect(editor(page)).toHaveValue(WRONG);
  await run(page, RIGHT);
  await expect(page.getByText("✓ Lesson 2 done.", { exact: false })).toBeVisible();
  await expect(page.getByText(CONFLICT)).toHaveCount(0);
});

test("issue #157 case A: Next while the pass's refresh is on its way, then Back: the lesson is done", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await signedIn(page, `case-a-${testInfo.project.name}`);
  await page.goto(lessonPath(2));
  // A passing Run makes one refresh now (save and report together): it is held.
  const held = await holdRefreshes(page, 1);
  await run(page, RIGHT);
  await expect(page.getByText("✓ Lesson 2 done.", { exact: false })).toBeVisible();
  await expect.poll(held.seen).toBe(1);
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(new RegExp(`${lessonPath(3)}$`));
  held.release();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${lessonPath(2)}$`));
  await expect(editor(page)).toHaveValue(RIGHT);
  await page.mouse.move(0, 0);
  await expect.poll(() => filled(page)).toEqual(["Next"]);
});

test("typing is saved once, three seconds after the last change, with no page refresh; reloaded, the code and the caret are there", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const email = await signedIn(page, `typing-${testInfo.project.name}`);
  await page.goto(lessonPath(2));
  await expect(runButton(page)).toBeEnabled();
  const saves: number[] = [];
  const refreshes: string[] = [];
  page.on("request", (request) => {
    if (isSave(request)) saves.push(Date.now());
    const url = new URL(request.url());
    // A refresh asks for the page itself (Next's prefetches ask for the pages it links to).
    if (url.pathname === lessonPath(2) && url.searchParams.has("_rsc")) refreshes.push(url.href);
  });
  await editor(page).click();
  await editor(page).evaluate((box: HTMLTextAreaElement) => box.setSelectionRange(0, 0));
  const typed = "# counting down\n";
  await editor(page).pressSequentially(typed, { delay: 150 });
  const last = Date.now();
  await expect.poll(() => saves.length, { timeout: 10_000 }).toBe(1);
  expect(saves[0]! - last).toBeGreaterThanOrEqual(2_500);
  await page.waitForTimeout(4_000);
  expect(saves).toHaveLength(1);
  expect(refreshes).toEqual([]);
  expect((await storedCode(email))?.last_code).toBe(typed + STARTER);

  await page.reload();
  await expect(editor(page)).toHaveValue(typed + STARTER);
  await expect
    .poll(() => editor(page).evaluate((box: HTMLTextAreaElement) => box.selectionStart))
    .toBe(typed.length);
  // The code is the server's too: without this device's copy it comes back the same.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(editor(page)).toHaveValue(typed + STARTER);
  // Undo after a reload gives nothing the learner did not type (plan 4.3, L2a); hydrated
  // first, so that the press reaches the page's own handler.
  await expect(runButton(page)).toBeEnabled();
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor(page)).toHaveValue(typed + STARTER);
  expect(page.url()).not.toContain("counting");
});

gated(
  "a closed tab with unsaved text: it comes back from this device, over the older saved code, and is saved",
  async ({ page, context, gate }, testInfo) => {
    test.setTimeout(120_000);
    const email = await signedIn(page, `closed-${testInfo.project.name}`);
    await page.goto(lessonPath(2));
    await expect(runButton(page)).toBeEnabled();
    expect((await typeAndWaitForSave(page, WRONG)).status()).toBe(200);
    // The site cannot be reached for saves, the save on closing the tab included: the gate
    // answers them (e2e/site-gate.ts). Not setOffline: in run 49072545084 the closing save,
    // sent while offline, reached the site after the context went back online.
    gate.refuseSaves();
    await editor(page).fill(RIGHT);
    await page.close();
    // The tab sent its text as it closed, and it was refused before it reached the site.
    await expect.poll(() => gate.refused).toEqual([RIGHT]);
    gate.open();
    expect((await storedCode(email))?.last_code).toBe(WRONG);

    const again = await context.newPage();
    const saved = again.waitForResponse((response) => isSave(response.request()));
    await again.goto(lessonPath(2));
    await expect(editor(again)).toHaveValue(RIGHT);
    expect((await saved).status()).toBe(200);
    expect((await storedCode(email))?.last_code).toBe(RIGHT);
    await expect(again.getByText(CONFLICT)).toHaveCount(0);
    // One save reached the site after the tab closed, the new tab's; none came from the closed one.
    expect(gate.forwarded).toEqual([WRONG, RIGHT]);
    expect(gate.refused).toEqual([RIGHT]);
  },
);

test("a tab closed with unsaved text while the site can be reached: the closing save stores it, and the next tab shows it and sends nothing", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(120_000);
  const email = await signedIn(page, `closed-online-${testInfo.project.name}`);
  await page.goto(lessonPath(2));
  await expect(runButton(page)).toBeEnabled();
  expect((await typeAndWaitForSave(page, WRONG)).status()).toBe(200);
  await editor(page).fill(RIGHT);
  await page.close();
  // The save sent as the tab closed arrives; the device's draft still says it is unsaved.
  await expect.poll(async () => (await storedCode(email))?.last_code).toBe(RIGHT);

  const again = await context.newPage();
  const saves: string[] = [];
  again.on("request", (request) => isSave(request) && saves.push(request.url()));
  const confirmed = again.waitForResponse((response) =>
    response.url().includes(`/lessons/2/tests`),
  );
  await again.goto(lessonPath(2));
  await expect(editor(again)).toHaveValue(RIGHT);
  await expect(runButton(again)).toBeEnabled();
  expect((await confirmed).status()).toBe(200);
  // Longer than the pause after which a change is saved (three seconds): nothing is sent,
  // since the site already holds this text.
  await again.waitForTimeout(4_000);
  expect(saves).toEqual([]);
  await expect(again.getByText(CONFLICT)).toHaveCount(0);
  expect((await storedCode(email))?.last_code).toBe(RIGHT);
});

test("qa M1 on #165: Next within the pause, then Back at once: the page left and the page back save the same text, and no conflict line follows", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const email = await signedIn(page, `back-${testInfo.project.name}-${testInfo.repeatEachIndex}`);
  await page.goto(lessonPath(2));
  await expect(runButton(page)).toBeEnabled();
  // The save made by the page that is left is held until the page back has saved: the
  // order that let the second save of one text raise the version twice (200, 409, 200).
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let saves = 0;
  await page.route(`**/api/courses/${course}/lessons/2/code`, async (route) => {
    if ((saves += 1) === 1) await held;
    await route.continue();
  });
  await editor(page).fill(`${STARTER}# one\n`);
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(new RegExp(`${lessonPath(3)}$`));
  await expect.poll(() => saves).toBe(1);
  const reopened = page.waitForResponse((response) => isSave(response.request()));
  await page.goBack();
  await expect(editor(page)).toHaveValue(`${STARTER}# one\n`);
  expect((await reopened).status()).toBe(200);
  const left = page.waitForResponse((response) => isSave(response.request()));
  release();
  expect((await left).status()).toBe(409);
  // The page left takes the 409 as its own text already stored: it sends nothing more.
  await page.waitForTimeout(1_500);
  expect(saves).toBe(2);
  expect((await typeAndWaitForSave(page, `${STARTER}# one\n# two\n`)).status()).toBe(200);
  await expect(page.getByRole("group")).toHaveCount(0);
  expect(await storedCode(email)).toEqual({
    last_code: `${STARTER}# one\n# two\n`,
    code_version: 2,
  });
});

test("two devices: a save from an older version shows the conflict line, nothing is overwritten, and either choice settles it", async ({
  page,
  browser,
  contextOptions,
}, testInfo) => {
  test.setTimeout(180_000);
  const email = await signedIn(page, `devices-${testInfo.project.name}`);
  const other = await secondDevice(browser, email, contextOptions);
  await page.goto(lessonPath(2));
  await other.goto(lessonPath(2));
  await expect(runButton(other)).toBeEnabled();
  await expect(runButton(page)).toBeEnabled();

  // This device saves first; the other, still on version 0, saves after a pause: refused.
  expect((await typeAndWaitForSave(page, WRONG)).status()).toBe(200);
  expect((await typeAndWaitForSave(other, "# mine\n")).status()).toBe(409);
  await expect(conflictLine(other)).toBeVisible();
  await expect(conflictLine(other).getByRole("button")).toHaveText([USE, KEEP]);
  // A phone in portrait, down to 320px: no sideways scroll, and both buttons at least 44px.
  await other.setViewportSize({ width: 320, height: 700 });
  for (const button of await conflictLine(other).getByRole("button").all())
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  expect(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect((await storedCode(email))?.last_code).toBe(WRONG);
  // Nothing is saved while the line waits, and it stays after a reload.
  await editor(other).fill("# mine, still\n");
  await other.reload();
  await expect(editor(other)).toHaveValue("# mine, still\n");
  await expect(conflictLine(other)).toBeVisible();
  expect((await storedCode(email))?.last_code).toBe(WRONG);

  // The newer code; the next Run saves and passes with no conflict.
  await conflictLine(other).getByRole("button", { name: USE }).click();
  await expect(editor(other)).toHaveValue(WRONG);
  await expect(conflictLine(other)).toHaveCount(0);
  await run(other, RIGHT);
  await expect(other.getByText("✓ Lesson 2 done.", { exact: false })).toBeVisible();
  await expect(other.getByText(CONFLICT)).toHaveCount(0);
  expect((await storedCode(email))?.last_code).toBe(RIGHT);

  // Keep mine, on the first device: its text over the newer one.
  expect((await typeAndWaitForSave(page, "# first device\n")).status()).toBe(409);
  await conflictLine(page).getByRole("button", { name: KEEP }).click();
  await expect(conflictLine(page)).toHaveCount(0);
  await expect.poll(async () => (await storedCode(email))?.last_code).toBe("# first device\n");
  await other.reload();
  await expect(editor(other)).toHaveValue("# first device\n");
  await expect(conflictLine(other)).toHaveCount(0);
  await other.context().close();
});

test("sign-out removes what this device keeps; another learner's copies go once the server has confirmed this learner's page, as it loads (L3b-2b-1); a tab left open says at once that it stopped, and sends nothing, also after the same learner signs in again (L3b-2a)", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(180_000);
  const email = await signedIn(page, `signout-${testInfo.project.name}`);
  await page.evaluate(() => localStorage.setItem("cc:draft:someone-else:c:1", "{}"));
  await page.goto(lessonPath(2));
  await expect(runButton(page)).toBeEnabled();
  await expect.poll(() => siteKeys(page)).toEqual([]);
  await typeAndWaitForSave(page, WRONG);
  // One copy: this learner's, under a name that is not their account's id.
  await expect.poll(() => siteKeys(page)).toEqual([expect.stringMatching(/^cc:draft:[\w-]{16}:/)]);
  await page.reload();
  await expect(editor(page)).toHaveValue(WRONG);

  // Sign out in another tab of the same browser.
  const home = await context.newPage();
  await home.goto("/en");
  await home.getByRole("button", { name: "Sign out" }).click();
  await expect(home).toHaveURL(/\/en\/sign-in$/);
  await expect.poll(() => siteKeys(home)).toEqual([]);
  await expect
    .poll(async () => (await context.cookies()).map((cookie) => cookie.name))
    .not.toContain("cc-signed-out");
  // The lesson still open says so at once, with no Run, and keeps nothing more on the device.
  await expect(page.getByText(STOPPED)).toBeVisible();
  await expect(page.getByText(STOPPED)).toHaveClass(/border-danger/);
  await editor(page).fill(RIGHT);
  expect(await siteKeys(home)).toEqual([]);
  // The same learner signs in again there. The old tab's Run checks the code in this browser
  // and sends nothing: a report would record a pass without its code (L3b-2a item 4).
  await rm(path.join(MAGIC_LINK_DIR, `${encodeURIComponent(email)}.txt`), { force: true });
  await signIn(home, email);
  await expect(home.getByTestId("signed-in-as")).toBeVisible();
  const sent: string[] = [];
  page.on("request", (request) => {
    if (/\/lessons\/2\/(code|run)$/.test(new URL(request.url()).pathname)) sent.push(request.url());
  });
  await run(page, RIGHT);
  await expect(page.locator("[data-verdict]")).toHaveText("✓ 5 of 5 checks passed");
  await expect(page.getByText(/Lesson 2 done/)).toHaveCount(0);
  await expect(page.getByText(STOPPED)).toHaveCount(1);
  expect(sent).toEqual([]);
  // A stopped page keeps no console output on the device (security on #174).
  await frames(page);
  expect((await siteKeys(page)).filter((key) => key.startsWith("cc:console:"))).toEqual([]);
  const row = await withTestDatabase(async (client) => {
    const { rows } = await client.query<{ status: string; last_code: string }>(
      `SELECT p.status, p.last_code FROM lesson_progress p JOIN users u ON u.id = p.user_id
       WHERE u.email = $1 AND p.screen_index = 2`,
      [email],
    );
    return rows;
  });
  expect(row).toEqual([{ status: "started", last_code: WRONG }]);
});

test("where the browser keeps nothing (storage switched off, or full), one line says so and the code is still saved", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const email = await signedIn(page, `storage-${testInfo.project.name}`);
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });
  });
  await page.goto(lessonPath(2));
  await expect(page.getByText(STORAGE_OFF)).toBeVisible();
  expect((await typeAndWaitForSave(page, WRONG)).status()).toBe(200);
  expect((await storedCode(email))?.last_code).toBe(WRONG);

  const full = await page.context().newPage();
  await full.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  await full.goto(lessonPath(2));
  // Hydrated first: a fill during hydration can land in front of the code (#183).
  await expect(runButton(full)).toBeEnabled();
  await expect(editor(full)).toHaveValue(WRONG);
  await expect(full.getByText(STORAGE_OFF)).toHaveCount(0);
  await editor(full).fill(RIGHT);
  await expect(full.getByText(STORAGE_OFF)).toBeVisible();
  // Nothing scrolls sideways with the line shown.
  expect(await full.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

/** Test setup, as the course-progress journeys write it: a completed row `minutes` ago. */
async function completedRow(email: string, n: number, minutes: number) {
  await withTestDatabase(async (client) => {
    const done = await client.query(
      `INSERT INTO lesson_progress (id, user_id, course_id, screen_index, status, completed_at,
         updated_at, activity_at)
       SELECT gen_random_uuid()::text, id, $2, $3, 'completed', timezone('UTC', now()),
         timezone('UTC', now()) - make_interval(mins => $4),
         timezone('UTC', now()) - make_interval(mins => $4)
       FROM users WHERE email = $1`,
      [email, course, n, minutes],
    );
    expect(done.rowCount).toBe(1);
  });
}

test("what counts as activity (item ACT1; the owner, 2026-12-08): typing in a lesson never run makes it current; typing in a completed lesson keeps the draft and moves nothing; a Run of it does", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const email = await signedIn(page, `activity-${testInfo.project.name}`);
  const box = page.getByRole("main").getByRole("region", { name: "Where you are" });
  const pathRow = page
    .getByRole("main")
    .locator("li")
    .filter({ has: page.locator(`a[href$="/courses/${course}"]`) });
  const lessonRow = (n: number) =>
    page.locator('section[aria-labelledby="lessons-heading"] ol > li').nth(n - 1);
  const continueLink = page.getByRole("link", { name: /^Continue: Lesson/ });
  /** The path's box and the course page's Continue both lead to lesson `n`. */
  const bothLeadTo = async (n: number, title: string) => {
    await page.goto("/en/path");
    await expect(box.getByRole("link")).toHaveText(`Continue: Lesson ${n} · ${title}`);
    await expect(box.getByRole("link")).toHaveAttribute("href", new RegExp(`${lessonPath(n)}$`));
    await expect(pathRow).toContainText("Active");
    await page.goto(`/en/courses/${course}`);
    await expect(continueLink).toHaveText(`Continue: Lesson ${n} · ${title}`);
    await expect(lessonRow(n)).toContainText("Current · continue");
    await expect(page.locator('[aria-current="step"]')).toHaveCount(1);
  };
  const saveOf = (n: number) =>
    page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === `/api/courses/${course}/lessons/${n}/code`,
    );

  // Lessons 2 and 3 completed: the place is lesson 4.
  await completedRow(email, 2, 20);
  await completedRow(email, 3, 10);
  await bothLeadTo(4, "Reading a huge file lazily");
  // A wrapped label is centred like a one-line one (#167).
  await page.setViewportSize({ width: 320, height: 700 });
  expect(
    await continueLink
      .locator("span")
      .first()
      .evaluate((s) => getComputedStyle(s).textAlign),
  ).toBe("center");
  await page.goto("/en/path");
  expect(
    await box
      .getByRole("link")
      .locator("span")
      .first()
      .evaluate((s) => getComputedStyle(s).textAlign),
  ).toBe("center");
  await page.setViewportSize(testInfo.project.use.viewport ?? { width: 1280, height: 720 });

  await test.step("typing in a lesson that is not completed and was never run makes it current", async () => {
    await page.goto(lessonPath(7));
    await expect(runButton(page)).toBeEnabled();
    const saved = saveOf(7);
    await editor(page).fill("# typed, never run\n");
    expect((await saved).status()).toBe(200);
    await bothLeadTo(7, "Tests: the smallest check that would catch the bug");
    await expect(lessonRow(2)).toContainText("Done");
  });

  await test.step("typing in completed lesson 2 stores the draft and moves nothing (qa's scenario)", async () => {
    await page.goto(lessonPath(2));
    await expect(runButton(page)).toBeEnabled();
    const saved = saveOf(2);
    await editor(page).fill(WRONG);
    expect((await saved).status()).toBe(200);
    await bothLeadTo(7, "Tests: the smallest check that would catch the bug");
    expect(await storedCode(email)).toEqual({ last_code: WRONG, code_version: 1 });
    await page.goto(lessonPath(2));
    await expect(editor(page)).toHaveValue(WRONG);
  });

  await test.step("a Run of completed lesson 2 does: the first lesson after it not completed", async () => {
    await expect(runButton(page)).toBeEnabled();
    const reported = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === `/api/courses/${course}/lessons/2/run`,
    );
    await run(page, WRONG);
    expect((await reported).status()).toBe(200);
    await bothLeadTo(4, "Reading a huge file lazily");
    await expect(lessonRow(2)).toContainText("Done");
  });
});

test("a save after a pause that fails (L3b-2b-1): one line under Run, replaced, not repeated; the next change saves and clears it; a Run clears it too", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await signedIn(page, `pause-${testInfo.project.name}`);
  await page.goto(lessonPath(2));
  await expect(runButton(page)).toBeEnabled();
  const UNREACHED =
    "Your latest changes are not saved yet: the site could not be reached. They will be saved with your next change or Run.";
  await page.route("**/lessons/2/code", (route) => route.abort());
  const failed = page.waitForRequest((request) => isSave(request));
  await editor(page).fill("# one\n");
  await failed;
  await expect(page.getByText(UNREACHED)).toBeVisible();
  // Below the console nothing is said about it.
  await expect(page.locator("[data-notes]")).toHaveText("");
  const again = page.waitForRequest((request) => isSave(request));
  await editor(page).fill("# two\n");
  await again;
  await expect(page.getByText(UNREACHED)).toHaveCount(1);
  // Back on line: the next change is saved, and the line goes.
  await page.unroute("**/lessons/2/code");
  expect((await typeAndWaitForSave(page, "# three\n")).status()).toBe(200);
  await expect(page.getByText(UNREACHED)).toHaveCount(0);
  // Failing again, then a Run: the line goes when the Run starts.
  await page.route("**/lessons/2/code", (route) => route.abort());
  const third = page.waitForRequest((request) => isSave(request));
  await editor(page).fill("# four\n");
  await third;
  await expect(page.getByText(UNREACHED)).toBeVisible();
  await runButton(page).click();
  await expect(page.getByText(UNREACHED)).toHaveCount(0);
  await expect(consoleBox(page)).toHaveAttribute("data-runs", "1", { timeout: 90_000 });
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a page holding a conflict whose draft another page removes, with no sign-out announced (L3b-2b-1; architect's ruling D5): the account-changed line, and no conflict buttons", async ({
  page,
  browser,
  contextOptions,
}, testInfo) => {
  test.setTimeout(180_000);
  const email = await signedIn(page, `changed-${testInfo.project.name}`);
  const other = await secondDevice(browser, email, contextOptions);
  await page.goto(lessonPath(2));
  await other.goto(lessonPath(2));
  await expect(runButton(other)).toBeEnabled();
  await expect(runButton(page)).toBeEnabled();
  expect((await typeAndWaitForSave(page, WRONG)).status()).toBe(200);
  expect((await typeAndWaitForSave(other, "# mine\n")).status()).toBe(409);
  await expect(conflictLine(other)).toBeVisible();
  // Another tab of that browser removes the draft without announcing a clearing.
  const key = (await siteKeys(other)).find((k) => k.startsWith("cc:draft:"))!;
  const tab = await other.context().newPage();
  await tab.goto("/en");
  await tab.evaluate((k) => localStorage.removeItem(k), key);
  const CHANGED =
    "This page has stopped saving because the account in use changed in another tab. Copy any code you want to keep, then reload the page.";
  await expect(other.getByText(CHANGED)).toBeVisible();
  await expect(other.getByText(CHANGED)).toHaveClass(/border-danger/);
  await expect(conflictLine(other)).toHaveCount(0);
  expect(await siteKeys(other)).not.toContain(key);
  // A Run on the stopped page keeps no console output on the device (security on #174).
  await run(other, RIGHT);
  await frames(other);
  expect((await siteKeys(other)).filter((k) => k.startsWith("cc:console:"))).toEqual([]);
  await other.context().close();
});

// L3b-2b-1, item 4: leaving within the pause sent one save and fetched the page opened twice,
// the second time by the departing page's refresh once its save was stored. Both ways that
// happened: the save's answer arriving after the page has gone, and a save stored on hiding
// before the page goes.
for (const how of ["answered after the page has gone", "stored on hiding, before leaving"]) {
  test(`leaving lesson 2 within the pause, ${how}: one save and one fetch of lesson 3 (L3b-2b-1)`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    await signedIn(page, `leave-${how.split(" ")[0]}-${testInfo.project.name}`);
    await page.goto(lessonPath(2));
    await expect(runButton(page)).toBeEnabled();
    const saves: number[] = [];
    const fetches: string[] = [];
    page.on("request", (request) => {
      if (isSave(request)) saves.push(Date.now());
      const url = new URL(request.url());
      // A fetch of the page itself; Next's prefetches of the pages it links to are marked.
      const prefetch = request.headers()["next-router-prefetch"] !== undefined;
      if (url.pathname === lessonPath(3) && url.searchParams.has("_rsc") && !prefetch)
        fetches.push(url.href);
    });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const first = how.startsWith("answered");
    if (first)
      await page.route(`**/api/courses/${course}/lessons/2/code`, async (route) => {
        await held;
        await route.continue();
      });
    const answered = page.waitForResponse((response) => isSave(response.request()));
    await editor(page).fill(WRONG);
    if (!first) {
      await page.evaluate(() => {
        const set = (state: string) =>
          Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
        set("hidden");
        document.dispatchEvent(new Event("visibilitychange"));
        set("visible");
      });
      expect((await answered).status()).toBe(200);
    }
    await page.getByRole("link", { name: "Next" }).click();
    await expect(page).toHaveURL(new RegExp(`${lessonPath(3)}$`));
    release();
    if (first) expect((await answered).status()).toBe(200);
    await page.waitForTimeout(3_000);
    expect(saves).toHaveLength(1);
    expect(fetches).toHaveLength(1);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    // Back shows the saved code: the draft covers the page kept by the router (issue #157).
    await page.goBack();
    await expect(editor(page)).toHaveValue(WRONG);
    await expect(page.getByText(CONFLICT)).toHaveCount(0);
  });
}

// With no draft on this device, nothing else covers issue #157's case B for the page left:
// after the page has gone, a stored save still drops the router's cache (L3b-2b-1, item 4).
for (const how of ["answered after the page has gone", "stored on hiding, before leaving"]) {
  test(`storage switched off, leaving lesson 2 within the pause, ${how}, then Back: the saved code, the next save stored, no conflict (L3b-2b-1)`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const email = await signedIn(
      page,
      `off-${how.split(" ")[0]}${testInfo.repeatEachIndex}-${testInfo.project.name}`,
    );
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("The operation is insecure.", "SecurityError");
        },
      });
    });
    await page.goto(lessonPath(2));
    await expect(page.getByText(STORAGE_OFF)).toBeVisible();
    await expect(runButton(page)).toBeEnabled();
    const fetched: Response[] = [];
    page.on("response", (response) => {
      const url = new URL(response.url());
      const prefetch = response.request().headers()["next-router-prefetch"] !== undefined;
      if (url.pathname === lessonPath(3) && url.searchParams.has("_rsc") && !prefetch)
        fetched.push(response);
    });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const first = how.startsWith("answered");
    if (first)
      await page.route(`**/api/courses/${course}/lessons/2/code`, async (route) => {
        await held;
        await route.continue();
      });
    const answered = page.waitForResponse((response) => isSave(response.request()));
    await editor(page).fill(WRONG);
    if (!first) {
      await page.evaluate(() => {
        const set = (state: string) =>
          Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
        set("hidden");
        document.dispatchEvent(new Event("visibilitychange"));
        set("visible");
      });
      expect((await answered).status()).toBe(200);
    }
    await page.getByRole("link", { name: "Next" }).click();
    await expect(page).toHaveURL(new RegExp(`${lessonPath(3)}$`));
    release();
    if (first) expect((await answered).status()).toBe(200);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    // The navigation's fetch of lesson 3, then the departing page's refresh once its save is
    // stored: with no draft here, the refresh is what keeps Back from the old render.
    await expect.poll(() => fetched.length).toBe(2);
    // This orders the test: Back only once the refresh is read in full and React has applied
    // it. A learner with storage off who presses Back while the refresh is still landing may
    // see the old render (the starter, then a 409 and the conflict line for their own text).
    // qa reproduced that in 31 of 32 runs at e59519d and 15 of 16 on main df15124, in the four
    // runner engines: it is older than L3b-2b-1, and recorded in #166.
    await fetched[1]!.finished();
    await frames(page);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${lessonPath(2)}$`));
    await expect(runButton(page)).toBeEnabled();
    await expect(editor(page)).toHaveValue(WRONG);
    expect((await typeAndWaitForSave(page, RIGHT)).status()).toBe(200);
    await expect(page.getByText(CONFLICT)).toHaveCount(0);
    expect((await storedCode(email))?.last_code).toBe(RIGHT);
  });
}

test("reviewer M1 on #174: a pass recorded after the page has gone (Next before the report's answer), then Back: the lesson shows as passed, and Next is the filled button", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const email = await signedIn(page, `gone-pass-${testInfo.project.name}`);
  await page.goto(lessonPath(2));
  await expect(runButton(page)).toBeEnabled();
  // The report is handled by the server at once; only its answer is held.
  let fetched = () => {};
  const reached = new Promise<void>((done) => (fetched = done));
  let open = () => {};
  const gate = new Promise<void>((done) => (open = done));
  await page.route(`**/api/courses/${course}/lessons/2/run`, async (route) => {
    const response = await route.fetch();
    fetched();
    await gate;
    await route.fulfill({ response });
  });
  const answered = page.waitForResponse((r) => r.url().endsWith("/lessons/2/run"));
  await run(page, RIGHT);
  await expect(page.locator("[data-verdict]")).toHaveText("✓ 5 of 5 checks passed");
  await reached;
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(new RegExp(`${lessonPath(3)}$`));
  open();
  await (await answered).finished();
  await frames(page);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${lessonPath(2)}$`));
  await expect(editor(page)).toHaveValue(RIGHT);
  await page.mouse.move(0, 0);
  await expect.poll(() => filled(page)).toEqual(["Next"]);
  const row = await withTestDatabase(async (client) => {
    const { rows } = await client.query<{ status: string }>(
      `SELECT p.status FROM lesson_progress p JOIN users u ON u.id = p.user_id
       WHERE u.email = $1 AND p.screen_index = 2`,
      [email],
    );
    return rows;
  });
  expect(row).toEqual([{ status: "completed" }]);
});

for (const reason of ["signed out (401)", "a newer version (409)"]) {
  test(`designer M2 on #174: a save after a pause fails, then the next is answered ${reason}: only that answer's line shows, the pause line is gone`, async ({
    page,
    context,
    browser,
    contextOptions,
  }, testInfo) => {
    test.setTimeout(180_000);
    const name = `pause-${reason.startsWith("signed") ? "401" : "409"}-${testInfo.project.name}`;
    const email = await signedIn(page, name);
    await page.goto(lessonPath(2));
    await expect(runButton(page)).toBeEnabled();
    const UNREACHED =
      "Your latest changes are not saved yet: the site could not be reached. They will be saved with your next change or Run.";
    await page.route("**/lessons/2/code", (route) => route.abort());
    const failed = page.waitForRequest((request) => isSave(request));
    await editor(page).fill("# one\n");
    await failed;
    await expect(page.getByText(UNREACHED)).toBeVisible();
    await page.unroute("**/lessons/2/code");
    if (reason.startsWith("signed")) await context.clearCookies();
    else {
      const other = await secondDevice(browser, email, contextOptions);
      await other.goto(lessonPath(2));
      await expect(runButton(other)).toBeEnabled();
      expect((await typeAndWaitForSave(other, WRONG)).status()).toBe(200);
      await other.context().close();
    }
    const answer = await typeAndWaitForSave(page, "# two\n");
    expect(answer.status()).toBe(reason.startsWith("signed") ? 401 : 409);
    if (reason.startsWith("signed"))
      await expect(page.locator("p.border-danger")).toHaveText(SIGNED_OUT);
    else await expect(conflictLine(page)).toBeVisible();
    await expect(page.getByText(UNREACHED)).toHaveCount(0);
    await expect(page.locator("p.text-danger:not(.border-danger)")).toHaveCount(0);
  });
}

test("security on #174: a lesson page whose tests answer is a 404, or never arrives, confirms nothing: another learner's copy stays", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await signedIn(page, `tests-404-${testInfo.project.name}`);
  for (const answer of ["404", "abort"]) {
    await page.evaluate(() => localStorage.setItem("cc:draft:someone-else:c:1", "{}"));
    await page.route("**/lessons/2/tests**", (route) =>
      answer === "404"
        ? route.fulfill({
            status: 404,
            contentType: "application/json",
            body: '{"error":"not_found"}',
          })
        : route.abort(),
    );
    const tests = (url: string) => url.includes("/lessons/2/tests");
    // The 404 answer read, or the request failed: only then could the page act on it.
    const settled =
      answer === "404"
        ? page
            .waitForResponse((r) => tests(r.url()) && r.status() === 404)
            .then((r) => r.finished())
        : page.waitForEvent("requestfailed", (r) => tests(r.url()));
    await page.goto(lessonPath(2));
    await settled;
    await frames(page);
    expect(await siteKeys(page), answer).toContain("cc:draft:someone-else:c:1");
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
  // The control: answered, the same page removes it as it loads.
  await page.goto(lessonPath(2));
  await expect.poll(() => siteKeys(page)).not.toContain("cc:draft:someone-else:c:1");
});

test("designer on #174: output cut when it was kept says so in its own words after a reload", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await signedIn(page, `restored-cut-${testInfo.project.name}`);
  await page.goto(lessonPath(2));
  await expect(runButton(page)).toBeEnabled();
  await run(page, 'print("x" * 9000)\n');
  await frames(page);
  await page.reload();
  const restored = page.locator("[data-restored]");
  await expect(restored).toContainText("… the rest was not kept on this device.");
  await expect(restored).not.toContainText("only the first 500 lines");
});
