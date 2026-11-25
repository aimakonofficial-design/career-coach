import { expect, test, type Browser, type BrowserContextOptions } from "@playwright/test";

// Issue #111. Under parallel load the server's stream reaches the browser in more than one
// piece, and hydration can start before the last piece has arrived. A part of the page sent
// later (an async server component, or any element after the first 3200 characters of a row)
// is then the child of an element React has already matched; when it arrived, the React that
// Next 15.5 ships resumed that element from the wrong place in the document and failed with
// error #418, then rendered the whole page again on the client. Fixed upstream in
// facebook/react#35494, which patches/next@15.5.29.patch backports (decision 0016).
//
// The journey loads public pages from several browser contexts at once and fails on any page
// error or console error. CI runs Playwright with one worker, so the parallel load comes from
// inside the test. Before the fix it failed in 10 of 10 runs (16% of sign-in loads failed).
const CONTEXTS = 6;
const LOADS_PER_CONTEXT = 15;
const PAGES = ["/en/sign-in", "/ru/sign-in", "/uz/sign-in", "/en/check-email"];

/** The device of the project this test runs in, for contexts the test opens itself. */
function deviceOptions(use: BrowserContextOptions): BrowserContextOptions {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL } = use;
  return { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL };
}

async function loadInParallel(browser: Browser, options: BrowserContextOptions) {
  const problems: string[] = [];
  await Promise.all(
    Array.from({ length: CONTEXTS }, async (_, worker) => {
      const context = await browser.newContext(options);
      try {
        const page = await context.newPage();
        let current = "";
        page.on("pageerror", (error) => problems.push(`${current}: ${error.message}`));
        page.on("console", (message) => {
          if (message.type() === "error") problems.push(`${current}: ${message.text()}`);
        });
        for (let i = 0; i < LOADS_PER_CONTEXT; i++) {
          current = PAGES[(worker + i) % PAGES.length] ?? "/en/sign-in";
          await page.goto(current);
          // Next adds its route announcer once the page has hydrated (or, after a failed
          // hydration, been rendered again on the client): by then any error was reported.
          await page.locator("next-route-announcer").waitFor({ state: "attached" });
        }
      } finally {
        await context.close();
      }
    }),
  );
  return problems;
}

test("the public pages hydrate without an error when many browsers load them at once", async ({
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const problems = await loadInParallel(browser, deviceOptions(testInfo.project.use));
  expect(problems).toEqual([]);
});
