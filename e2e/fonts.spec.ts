import { expect, test, type Page } from "@playwright/test";
import { grant, signIn } from "./helpers";

const lesson = "/en/courses/w01-python-that-runs-unattended/lessons/2";

/**
 * What a page declares and what it has downloaded. This does NOT say which font the text
 * is drawn in: a font that arrived late is "loaded" and still not used on that page. The
 * second test measures what is drawn.
 */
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

test("every page asks for Geist and Geist Mono, with a generic stand-in, and downloads them", async ({
  page,
}, testInfo) => {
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

test("text is drawn in Geist when the fonts are there, and never moves when they arrive late", async ({
  page,
  browserName,
}, testInfo) => {
  // Layout shift is reported by Chromium only; elsewhere this would pass without measuring.
  test.skip(browserName !== "chromium", "the layout-shift entry type exists only in Chromium");

  const email = `e2e-fonts-late-${testInfo.project.name}-${Date.now()}@example.test`;
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });

  // Lesson 5 has the most inline code near the top; it moved most when this was found (#35).
  const lessonFive = lesson.replace(/2$/, "5");
  // The width of the text itself, in hundredths of a pixel: the first inline code, the
  // words of the heading and of the first paragraph. Two fonts never give the same three.
  const drawn = () =>
    page.evaluate(() => {
      const width = (node: Node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return Math.round(range.getBoundingClientRect().width * 100);
      };
      return {
        code: width(document.querySelector(".content-html code")!),
        heading: width(document.querySelector("h1")!),
        text: width(document.querySelector(".content-html p")!),
      };
    });

  // 1. With the font files in the browser's cache, a full page load is drawn in Geist.
  await page.goto(lessonFive);
  await page.evaluate(() => document.fonts.ready);
  await page.reload();
  await page.evaluate(() => document.fonts.ready);
  const inGeist = await drawn();

  // 2. Now every font file is held back until the text has been on screen for a while,
  // then released. No throttle and no dependence on the machine's speed: the fonts are
  // late by construction. (Intercepting requests also turns the browser's cache off.)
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

  await page.goto(lessonFive, { waitUntil: "domcontentloaded" });
  // The text is readable while the fonts are still on their way: nothing is hidden.
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator(".content-html code").first()).toBeVisible();
  expect(requested).toBeGreaterThan(0);
  // A browser still accepts a font that arrives within about a tenth of a second of the
  // first draw. Wait well past that, so the fonts are late by any browser's measure.
  await page.waitForTimeout(1500);
  const before = await shift();
  const inStandIn = await drawn();
  // The stand-ins are other fonts: this is what makes the comparisons below mean something,
  // and what shows that step 1 really was drawn in Geist and Geist Mono.
  expect(inStandIn.code).not.toBe(inGeist.code);
  expect(inStandIn.heading).not.toBe(inGeist.heading);

  release();
  // The files arrive; give the browser time to apply them if it were going to.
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
  // And directly: the text is exactly as wide as before, so the late fonts were not used.
  expect(await drawn()).toEqual(inStandIn);

  // 3. The stand-ins stay for as long as this document lives, which includes the pages
  // reached with Next and Previous: nothing changes font half-way through a visit.
  await page.getByRole("link", { name: "Next", exact: true }).click();
  await expect(page).toHaveURL(/\/lessons\/6$/);
  await page.getByRole("link", { name: "Previous", exact: true }).click();
  await expect(page).toHaveURL(/\/lessons\/5$/);
  await expect(page.locator(".content-html code").first()).toBeVisible();
  expect(await drawn()).toEqual(inStandIn);

  // 4. The next full page load is drawn in Geist again.
  await page.unroute(/\.woff2(\?.*)?$/);
  await page.reload();
  await page.evaluate(() => document.fonts.ready);
  expect(await drawn()).toEqual(inGeist);
});
