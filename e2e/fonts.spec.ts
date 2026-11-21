import { expect, test, type Page } from "@playwright/test";
import { grant, signIn } from "./helpers";

const lesson = "/en/courses/w01-python-that-runs-unattended/lessons/2";

/** The font a run of text is really drawn in: the first family in its list that is loaded. */
async function fonts(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  return page.evaluate(() => {
    const family = (selector: string) => {
      const element = document.querySelector(selector);
      return element ? getComputedStyle(element).fontFamily : "";
    };
    const loaded = [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family);
    return {
      body: family("body"),
      heading: family("h1"),
      inlineCode: family(".content-html code"),
      block: family("pre"),
      loaded,
    };
  });
}

test("every page is set in Geist, and all code in Geist Mono", async ({ page }, testInfo) => {
  // Signed out: the sign-in page.
  await page.goto("/en/sign-in");
  let seen = await fonts(page);
  expect(seen.body).toMatch(/^"?Geist"?,/);
  expect(seen.heading).toMatch(/^"?Geist"?,/);
  // The stand-in list ends in a generic family, so a device without Arial never gets serif.
  expect(seen.body).toMatch(/sans-serif$/);
  expect(seen.loaded.some((name) => /^"?Geist"?$/.test(name))).toBe(true);

  const email = `e2e-fonts-${testInfo.project.name}-${Date.now()}@example.test`;
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });

  for (const address of ["/ru/courses/w01-python-that-runs-unattended", lesson]) {
    await page.goto(address);
    seen = await fonts(page);
    expect(seen.body, address).toMatch(/^"?Geist"?,/);
    expect(seen.heading, address).toMatch(/^"?Geist"?,/);
  }
  // On the lesson: text in the lesson and both kinds of code.
  expect(seen.inlineCode).toMatch(/^"?Geist Mono"?,/);
  expect(seen.block).toMatch(/^"?Geist Mono"?,/);
  // The stand-in while Geist Mono loads is a monospace font, never a proportional one.
  expect(seen.inlineCode).not.toContain("Fallback");
  expect(seen.inlineCode).toMatch(/monospace$/);
  expect(seen.loaded.some((name) => /^"?Geist Mono"?$/.test(name))).toBe(true);
});

test("text never moves when the fonts arrive late, whatever fonts the device has", async ({
  page,
  browserName,
}, testInfo) => {
  // Layout shift is reported by Chromium only; elsewhere this would pass without measuring.
  test.skip(browserName !== "chromium", "the layout-shift entry type exists only in Chromium");

  const email = `e2e-fonts-late-${testInfo.project.name}-${Date.now()}@example.test`;
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });

  // Every font file is held back until the lesson's text is on screen, then released.
  // No throttle and no dependence on the machine's speed: the fonts are late by construction.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let requested = 0;
  await page.route(/\.woff2(\?.*)?$/, async (route) => {
    requested += 1;
    await held;
    await route.continue();
  });
  await page.addInitScript(() => {
    const state = window as unknown as { __shift: number };
    state.__shift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
      })[]) {
        if (!entry.hadRecentInput) state.__shift += entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  const shift = () => page.evaluate(() => (window as unknown as { __shift: number }).__shift);

  // Lesson 5 has the most inline code near the top; it moved most when this was found (#35).
  await page.goto(lesson.replace(/2$/, "5"), { waitUntil: "domcontentloaded" });
  // The text is readable while the fonts are still on their way: nothing is hidden.
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator(".content-html code").first()).toBeVisible();
  expect(requested).toBeGreaterThan(0);
  // A browser still accepts a font that arrives within about a tenth of a second of the
  // first draw. Wait well past that, so the fonts are late by any browser's measure.
  await page.waitForTimeout(1500);
  const widths = () =>
    page.evaluate(() =>
      [".content-html code", ".content-html p", "h1"].map((selector) => {
        const box = document.querySelector(selector)!.getBoundingClientRect();
        return [Math.round(box.width * 100), Math.round(box.height * 100)];
      }),
    );
  const before = await shift();
  const drawn = await widths();

  release();
  // The files arrive and are cached; give the browser time to apply them if it were going to.
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1000);
  const moved = (await shift()) - before;
  testInfo.annotations.push({
    type: "layout shift when fonts arrive",
    description: moved.toFixed(4),
  });
  // "Never moves": far below the 0.1 that counts as a poor page. With fonts that are
  // swapped in late this measured 0.05 to 0.28 depending on the machine.
  expect(moved).toBeLessThan(0.01);
  // And directly: inline code, a paragraph and the heading are exactly as large as before,
  // so the late fonts were not swapped in.
  expect(await widths()).toEqual(drawn);

  // On the next page the cached fonts are used from the first paint.
  await page.unroute(/\.woff2(\?.*)?$/);
  await page.goto(lesson);
  await page.evaluate(() => document.fonts.ready);
  const loaded = await page.evaluate(() =>
    [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family),
  );
  expect(loaded.some((name) => /^"?Geist"?$/.test(name))).toBe(true);
  expect(loaded.some((name) => /^"?Geist Mono"?$/.test(name))).toBe(true);
});
