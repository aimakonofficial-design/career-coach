import { expect, test, type Browser, type BrowserContextOptions } from "@playwright/test";
import { grant, signIn, testEmail } from "./helpers";

// Issue #111. Under parallel load the server's stream reaches the browser in more than one
// piece, and hydration can start before the last piece has arrived. A part of the page sent
// later (an async server component, or any element after the first 3200 characters of a row)
// is then the child of an element React has already matched; when it arrived, the React that
// Next 15.5 ships resumed that element from the wrong place in the document and failed with
// error #418, then rendered the whole page again on the client. Fixed upstream in
// facebook/react#35494, which patches/next@15.5.29.patch backports (decision 0016).
//
// The journey loads pages from several browser contexts at once and fails on any page error
// or console error: sign-in signed out (in the three languages), and a course page and a
// lesson page signed in, the pages where the error was most frequent. CI runs Playwright with
// one worker, so the parallel load comes from inside the test. Its numbers before and after the
// patch are in pull request #113.
const course = "/courses/w01-python-that-runs-unattended";
const SIGNED_OUT = ["/en/sign-in", "/ru/sign-in", "/uz/sign-in"];
const SIGNED_IN = [`/en${course}`, `/en${course}/lessons/1`, `/ru${course}/lessons/2`];
const CONTEXTS_PER_GROUP = 3;
const LOADS_PER_CONTEXT = 12;

/** The device of the project this test runs in, for contexts the test opens itself. */
function deviceOptions(use: BrowserContextOptions): BrowserContextOptions {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL } = use;
  return { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL };
}

/** Opens a context and loads `pages` in turn, `LOADS_PER_CONTEXT` times; returns its errors. */
async function loadAll(
  browser: Browser,
  options: BrowserContextOptions,
  pages: string[],
  offset: number,
) {
  const problems: string[] = [];
  const context = await browser.newContext(options);
  try {
    const page = await context.newPage();
    let current = "";
    page.on("pageerror", (error) => problems.push(`${current}: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(`${current}: ${message.text()}`);
    });
    for (let i = 0; i < LOADS_PER_CONTEXT; i++) {
      current = pages[(offset + i) % pages.length] ?? "";
      const response = await page.goto(current);
      // A redirect (to sign-in, or to the course page) would mean the page was not loaded.
      expect(new URL(page.url()).pathname, current).toBe(current);
      expect(response?.status(), current).toBe(200);
      // Next adds its route announcer once the page has hydrated (or, after a failed
      // hydration, been rendered again on the client): by then any error was reported.
      await page.locator("next-route-announcer").waitFor({ state: "attached" });
    }
  } finally {
    await context.close();
  }
  return problems;
}

test("pages hydrate without an error when many browsers load them at once", async ({
  browser,
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const device = deviceOptions(testInfo.project.use);

  // One learner, enrolled; every signed-in context shares this session.
  const email = testEmail(`hydration-${testInfo.project.name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });
  const storageState = await page.context().storageState();

  const groups = Array.from({ length: CONTEXTS_PER_GROUP }, (_, i) => [
    loadAll(browser, device, SIGNED_OUT, i),
    loadAll(browser, { ...device, storageState }, SIGNED_IN, i),
  ]).flat();
  const problems = (await Promise.all(groups)).flat();
  expect(problems).toEqual([]);
});
