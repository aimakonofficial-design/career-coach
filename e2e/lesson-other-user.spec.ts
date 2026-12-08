import { expect, test, type Browser, type Page } from "@playwright/test";
import { withTestDatabase } from "./database";
import { grant, readMagicLink, signIn, testEmail } from "./helpers";

// Plan item L3b-1 (issue #166, binding): every write from a lesson page carries the page's
// user tag, and the server refuses one that is not the session's. A lesson tab of learner A,
// left open while learner B signs in in another tab of the same browser, writes nothing
// into B's account, and says why. And the sign-out marker ends at sign-in (R1).
const course = "w01-python-that-runs-unattended";
const lesson2 = `/en/courses/${course}/lessons/2`;
const RIGHT = "def countdown(n):\n    while n > 0:\n        yield n\n        n -= 1\n";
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

test("reviewer M1 on #171: B opens a lesson in another tab first, which stops A's tab without a word; A's next Run is refused, and from then on the tab says why and sends nothing", async ({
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
  // A's draft is on the device; its saves are refused on the way until B is in, so A's
  // account gets no row either.
  await page.route("**/lessons/2/code", (route) => route.abort());
  await editor(page).fill("# a's draft\n");
  await expect
    .poll(() =>
      page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("cc:draft:"))),
    )
    .toHaveLength(1);

  // B signs in in another tab and opens a lesson: B's page removes A's draft, and A's tab,
  // hearing it, stops keeping and saving, with nothing shown yet.
  const other = await context.newPage();
  await other.goto(await linkFor(browser, b));
  await expect(other.getByTestId("signed-in-as")).toContainText(b);
  await grant(b, { track: "frontier" });
  await other.goto(lesson2);
  await expect(other.getByRole("button", { name: "Run", exact: true })).toBeEnabled();
  await page.unroute("**/lessons/2/code");

  const sent: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/lessons\/2\/(code|run)$/.test(path)) sent.push(path.split("/").at(-1)!);
  });
  // Typing in A's tab sends nothing, and nothing says so (the stopped-tab line is L3b-2's).
  await editor(page).fill(RIGHT);
  await page.waitForTimeout(4_000);
  expect(sent).toEqual([]);
  await expect(page.getByText(OTHER_USER)).toHaveCount(0);
  // A's Run: its report goes out, is refused as another user's, and the notice shows.
  const refused = page.waitForResponse((response) => response.url().endsWith("/lessons/2/run"));
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(consoleBox(page)).toHaveAttribute("data-runs", "1", { timeout: 90_000 });
  expect((await refused).status()).toBe(403);
  await expect(page.getByText(OTHER_USER)).toBeVisible();
  await expect(page.getByText("✓ Lesson 2 done.", { exact: false })).toHaveCount(0);
  // From the notice on, nothing more is sent.
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(consoleBox(page)).toHaveAttribute("data-runs", "2", { timeout: 90_000 });
  await editor(page).fill(`${RIGHT}# more\n`);
  await page.waitForTimeout(4_000);
  expect(sent).toEqual(["run"]);
  expect(await rows(a)).toEqual([]);
  expect(await rows(b)).toEqual([]);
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
