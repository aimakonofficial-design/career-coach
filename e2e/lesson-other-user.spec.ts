import { expect, test, type Browser, type Page } from "@playwright/test";
import { withTestDatabase } from "./database";
import { grant, readMagicLink, signIn, testEmail, userTagOf } from "./helpers";

// Plan item L3b-1 (issue #166, binding): every write from a lesson page carries the page's
// user tag, and the server refuses one that is not the session's. A lesson tab of learner A,
// left open while learner B signs in in another tab of the same browser, writes nothing
// into B's account, and says why. And the sign-out marker ends at sign-in (R1).
const course = "w01-python-that-runs-unattended";
const lesson2 = `/en/courses/${course}/lessons/2`;
const RIGHT = "def countdown(n):\n    while n > 0:\n        yield n\n        n -= 1\n";
const SIGNED_OUT =
  "This page has stopped saving because you are signed out. Sign in again, then reload this page.";
const OTHER_USER =
  "This page has stopped saving because another tab is now signed in to a different account. Copy any code you want to keep, then reload the page.";

const editor = (page: Page) => page.getByRole("textbox", { name: "Your code" });
const consoleBox = (page: Page) => page.getByTestId("console");

/** Asks for a sign-in link in a browser of its own, as if from another device. */
async function linkFor(browser: Browser, email: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/en/sign-in");
  await page.locator("#email").fill(email);
  await page.locator('form:has(#email) button[type="submit"]').click();
  await expect(page).toHaveURL(/\/check-email/);
  await context.close();
  return readMagicLink(email);
}

/** Everything the lesson rows of an account hold. */
const rows = (email: string) =>
  withTestDatabase(async (client) => {
    const { rows: found } = await client.query<{ last_code: string | null; status: string }>(
      `SELECT p.last_code, p.status FROM lesson_progress p JOIN users u ON u.id = p.user_id
       WHERE u.email = $1 ORDER BY p.screen_index`,
      [email],
    );
    return found;
  });

test("issue #166: A's lesson tab, with B signed in in another tab, saves and records nothing into B's account, and says why", async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const a = testEmail(`other-a-${testInfo.project.name}`);
  const b = testEmail(`other-b-${testInfo.project.name}`);
  await signIn(page, a);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(a, { track: "frontier" });
  await page.goto(lesson2);
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeEnabled();

  // B signs in in another tab of this browser, with no sign-out: the session is B's now.
  const other = await context.newPage();
  await other.goto(await linkFor(browser, b));
  await expect(other.getByTestId("signed-in-as")).toContainText(b);

  // A's tab: a save after a pause is refused as another user's, and the page says so.
  const refused = page.waitForResponse(
    (response) => response.url().endsWith("/lessons/2/code") && response.status() === 403,
  );
  await editor(page).fill(RIGHT);
  expect(await (await refused).json()).toEqual({ error: "other_user" });
  await expect(page.getByText(OTHER_USER)).toBeVisible();
  // From the line on, nothing is sent: a Run checks the code in this browser only, and
  // neither its save nor its report goes out (security SF1 on #171); typing sends nothing.
  const sent: string[] = [];
  page.on("request", (request) => {
    if (/\/lessons\/2\/(code|run)$/.test(new URL(request.url()).pathname)) sent.push(request.url());
  });
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(consoleBox(page)).toHaveAttribute("data-runs", "1", { timeout: 90_000 });
  await expect(page.locator("[data-verdict]")).toHaveText("✓ 5 of 5 checks passed");
  await expect(page.getByText("✓ Lesson 2 done.", { exact: false })).toHaveCount(0);
  await expect(page.getByText(OTHER_USER)).toHaveCount(1);
  // A stopped page keeps no console output on the device (security on #174).
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  expect(
    await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("cc:console:"))),
  ).toEqual([]);
  await editor(page).fill(`${RIGHT}# more\n`);
  await page.waitForTimeout(4_000);
  expect(sent).toEqual([]);
  // The line is a framed notice, and nothing scrolls sideways at 320px.
  await expect(page.getByText(OTHER_USER)).toHaveClass(/border-danger/);
  await page.setViewportSize({ width: 320, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // Nothing in B's account: no code, no pass, no place; and A's is untouched.
  expect(await rows(b)).toEqual([]);
  expect(await rows(a)).toEqual([]);
});

test("security SF5 on #171 and L3b-2b-1: B's lesson page, confirmed as B's when it loads, removes A's draft; A's tab, with text not yet saved, writes it back and saves at once, is refused, says why and removes its draft itself; no loop", async ({
  page,
  context,
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const a = testEmail(`stopped-a-${testInfo.project.name}`);
  const b = testEmail(`stopped-b-${testInfo.project.name}`);
  await signIn(page, a);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(a, { track: "frontier" });
  await page.goto(lesson2);
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeEnabled();
  const drafts = () =>
    page.evaluate(() =>
      Object.keys(localStorage)
        .filter((key) => key.startsWith("cc:draft:"))
        .sort(),
    );
  // A's draft is on the device and not saved: its saves are refused on the way until B is in.
  await page.route("**/lessons/2/code", (route) => route.abort());
  await editor(page).fill("# a's draft\n");
  await expect.poll(drafts).toEqual([`cc:draft:${await userTagOf(a)}:${course}:2`]);

  // B signs in in another tab.
  const other = await context.newPage();
  await other.goto(await linkFor(browser, b));
  await expect(other.getByTestId("signed-in-as")).toContainText(b);
  await grant(b, { track: "frontier" });
  await page.unroute("**/lessons/2/code");
  const sent: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/lessons\/2\/(code|run)$/.test(path)) sent.push(path.split("/").at(-1)!);
  });

  // B opens a lesson, with no save: the tests route's answer confirms the page as B's, and
  // the page removes A's draft. A's tab hears it, writes its text back and saves it at once;
  // the server refuses it as another user's, the notice shows without a Run, and A's tab
  // removes its own draft.
  const refused = page.waitForResponse((response) => response.url().endsWith("/lessons/2/code"));
  const confirmed = other.waitForResponse((response) =>
    response.url().includes("/lessons/2/tests"),
  );
  await other.goto(lesson2);
  expect(await (await confirmed).json()).toMatchObject({ same: true });
  expect((await refused).status()).toBe(403);
  await expect(page.getByText(OTHER_USER)).toBeVisible();
  await expect.poll(drafts).toEqual([]);
  const bSaved = other.waitForResponse((response) => response.url().endsWith("/lessons/2/code"));
  await editor(other).fill("# b's code\n");
  expect((await bSaved).status()).toBe(200);
  const bOnly = [`cc:draft:${await userTagOf(b)}:${course}:2`];
  await expect.poll(drafts).toEqual(bOnly);
  // No loop: B's further saves remove nothing more, A's tab writes nothing back, and from the
  // notice on A's tab sends nothing, a Run included.
  const bAgain = other.waitForResponse((response) => response.url().endsWith("/lessons/2/code"));
  await editor(other).fill("# b's code, again\n");
  expect((await bAgain).status()).toBe(200);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(consoleBox(page)).toHaveAttribute("data-runs", "1", { timeout: 90_000 });
  await expect(page.getByText("✓ Lesson 2 done.", { exact: false })).toHaveCount(0);
  await expect(page.getByText(OTHER_USER)).toHaveCount(1);
  expect(sent).toEqual(["code"]);
  expect(await drafts()).toEqual(bOnly);
  expect(await rows(a)).toEqual([]);
  expect((await rows(b)).map((row) => row.last_code)).toEqual(["# b's code, again\n"]);
});

test("qa on #171: signed out under the page, a Run shows the signed-out line above the bar at once (1280×720 on desktop, 412×839 on Pixel 7), and nothing more is sent", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(180_000);
  const screen = { desktop: { width: 1280, height: 720 }, mobile: { width: 412, height: 839 } };
  expect(page.viewportSize()).toEqual(screen[testInfo.project.name as keyof typeof screen]);
  const email = testEmail(`signed-out-${testInfo.project.name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });
  await page.goto(lesson2);
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeEnabled();
  // The session ends with no sign-out in this browser (it expired, or ended elsewhere).
  await context.clearCookies();
  const sent: string[] = [];
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (/\/lessons\/2\/(code|run)$/.test(path))
      sent.push(`${path.split("/").at(-1)} ${response.status()}`);
  });
  await editor(page).fill(RIGHT);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const line = page.getByText(SIGNED_OUT);
  await expect(line).toBeVisible();
  await expect(line).toHaveClass(/border-danger/);
  await expect(consoleBox(page)).toHaveAttribute("data-runs", "1", { timeout: 90_000 });
  // Above the lesson's bar, inside the screen.
  const box = (await line.boundingBox())!;
  const bar = (await page.getByRole("navigation", { name: "Lesson navigation" }).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
  expect(sent).toEqual(["code 401"]);
  // A second Run and more typing send nothing.
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(consoleBox(page)).toHaveAttribute("data-runs", "2", { timeout: 90_000 });
  await editor(page).fill(`${RIGHT}# more\n`);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(consoleBox(page)).toHaveAttribute("data-runs", "3", { timeout: 90_000 });
  expect(sent).toEqual(["code 401"]);
  await expect(line).toHaveCount(1);
  expect(await rows(email)).toEqual([]);
});

test("security R1 on #166: a sign-in ends the sign-out marker, so the sign-in page later clears nothing", async ({
  page,
  context,
}, testInfo) => {
  const email = testEmail(`marker-${testInfo.project.name}`);
  const url = new URL(test.info().project.use.baseURL ?? "http://localhost");
  await context.addCookies([
    { name: "cc-signed-out", value: "1", domain: url.hostname, path: "/", sameSite: "Lax" },
  ]);
  // The sign-in page is not opened before the link: the link is asked for elsewhere.
  await page.goto(await linkFor(page.context().browser()!, email));
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  const names = (await context.cookies()).map((cookie) => cookie.name);
  expect(names).not.toContain("cc-signed-out");
});
