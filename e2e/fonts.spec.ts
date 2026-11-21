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

test("on a slow connection the lesson text does not jump when the fonts arrive", async ({
  page,
}, testInfo) => {
  const email = `e2e-fonts-slow-${testInfo.project.name}-${Date.now()}@example.test`;
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });

  // 400 kbit/s down, 400 ms latency, nothing cached: fonts arrive seconds after the text.
  const client = await page.context().newCDPSession(page);
  await client.send("Network.enable");
  await client.send("Network.setCacheDisabled", { cacheDisabled: true });
  await client.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 400,
    downloadThroughput: (400 * 1024) / 8,
    uploadThroughput: (400 * 1024) / 8,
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
  // Lesson 5 has the most inline code near the top; it moved most when this was found (#35).
  await page.goto(lesson.replace(/2$/, "5"), { waitUntil: "load", timeout: 60_000 });
  await page.evaluate(() => document.fonts.ready);
  // Both fonts did arrive late, so the measurement covers the moment they were applied.
  const loaded = await page.evaluate(() =>
    [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family),
  );
  expect(loaded.some((name) => name.includes("Geist Mono"))).toBe(true);
  await page.waitForTimeout(1500);
  const shift = await page.evaluate(() => (window as unknown as { __shift: number }).__shift);
  console.log(`layout shift on a slow connection (${testInfo.project.name}): ${shift.toFixed(4)}`);
  expect(shift).toBeLessThan(0.1);
});
