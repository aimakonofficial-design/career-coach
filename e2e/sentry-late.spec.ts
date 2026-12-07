import { expect, test, type Page } from "@playwright/test";
import { grant, signIn, testEmail } from "./helpers";

// The browser's Sentry SDK is loaded late (src/instrumentation-client.ts): evaluated with the
// page, it was the largest part of the work before the page could respond (Lighthouse's Total
// Blocking Time). The test server has no DSN, but the SDK is loaded all the same, as on a
// deployed page. Two strings of the SDK's own code, from two of its parts, and in no script of
// ours: "sentry-trace" (the trace header's name) and "__sentry_captured__" (what
// captureException marks an error with). A script holding either holds the SDK.
const SDK_MARKS = ["sentry-trace", "__sentry_captured__"];

type Script = { url: string; start: number };

/** Every script the page has asked for (when, in ms), and the end of its load event. */
const scripts = (page: Page) =>
  page.evaluate(() => {
    const [navigation] = performance.getEntriesByType(
      "navigation",
    ) as PerformanceNavigationTiming[];
    const list = (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
      .filter((entry) => new URL(entry.name).pathname.endsWith(".js"))
      .map((entry) => ({ url: entry.name, start: entry.startTime }));
    return { loadEnd: navigation?.loadEventEnd ?? 0, list };
  });

/** Opens `path`: no script before the load event holds the SDK, and all of it comes after. */
async function sdkComesAfterLoad(page: Page, path: string) {
  const marks = new Map<string, string[]>();
  const withSdk = async (list: Script[]) => {
    for (const { url } of list) {
      if (!marks.has(url)) {
        const text = await (await page.request.get(url)).text();
        marks.set(
          url,
          SDK_MARKS.filter((mark) => text.includes(mark)),
        );
      }
    }
    return list.filter(({ url }) => marks.get(url)!.length > 0);
  };

  await page.goto(path);
  let seen = await scripts(page);
  await expect
    .poll(async () => (await withSdk((seen = await scripts(page)).list)).length, {
      timeout: 15_000,
    })
    .toBeGreaterThan(0);

  expect(seen.loadEnd).toBeGreaterThan(0);
  const before = seen.list.filter(({ start }) => start < seen.loadEnd);
  // The page's own scripts were seen, and none of them holds any part of the SDK.
  expect(before.length).toBeGreaterThan(2);
  expect(before.filter(({ url }) => marks.get(url)!.length > 0).map(({ url }) => url)).toEqual([]);
  const late = await withSdk(seen.list);
  for (const { url, start } of late) expect(start, url).toBeGreaterThanOrEqual(seen.loadEnd);
  // Both parts arrived, late, in one script.
  expect(late.map(({ url }) => marks.get(url))).toEqual([SDK_MARKS]);
}

for (const path of ["/en", "/en/sign-in"]) {
  test(`${path}: the Sentry SDK is loaded after the page, never with it`, async ({ page }) => {
    await sdkComesAfterLoad(page, path);
  });
}

test("a signed-in lesson page: the Sentry SDK is loaded after the page, never with it", async ({
  page,
}) => {
  const email = testEmail("sentry-late");
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });
  await sdkComesAfterLoad(page, "/en/courses/w01-python-that-runs-unattended/lessons/2");
  await expect(page).toHaveURL(/\/lessons\/2$/);
});
