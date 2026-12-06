import { expect, test, type Page } from "@playwright/test";

// The browser's Sentry SDK is loaded after the page's load event (src/instrumentation-client.ts):
// evaluated with the page, it was the largest part of the work before the page could respond
// (Lighthouse's Total Blocking Time). The test server has no DSN, but the SDK is loaded all the
// same, as on a deployed page. "sentry-trace" (the name of the SDK's trace header) is in the
// SDK's code and in no script of ours.
const SDK_MARK = "sentry-trace";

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

for (const path of ["/en", "/en/sign-in"]) {
  test(`${path}: the Sentry SDK is loaded after the page, never with it`, async ({ page }) => {
    const holdsSdk = new Map<string, boolean>();
    const withSdk = async (list: Script[]) => {
      for (const { url } of list) {
        if (!holdsSdk.has(url))
          holdsSdk.set(url, (await (await page.request.get(url)).text()).includes(SDK_MARK));
      }
      return list.filter(({ url }) => holdsSdk.get(url));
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
    // The page's own scripts were seen, and none of them holds the SDK.
    expect(before.length).toBeGreaterThan(2);
    expect(before.filter(({ url }) => holdsSdk.get(url)).map(({ url }) => url)).toEqual([]);
    for (const { url, start } of await withSdk(seen.list)) {
      expect(start, url).toBeGreaterThanOrEqual(seen.loadEnd);
    }
  });
}
