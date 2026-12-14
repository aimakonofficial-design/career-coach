import { expect, type Page } from "@playwright/test";
import { filledControls } from "./helpers";

// Helpers of the project page's journeys (plan item J1b-1a), on both servers.

/**
 * The way back to the course (decision 0030, as qa defined "visible" for row J1b-1): found by
 * its role and its name in the page's language, visible, not covered, reached by Tab, pointing
 * at the course page; and the page has exactly the one filled control `filled`.
 */
export async function expectWayBack(
  page: Page,
  {
    locale,
    courseId,
    name,
    filled,
  }: { locale: string; courseId: string; name: string; filled: string },
) {
  const back = page.getByRole("link", { name, exact: true });
  await expect(back).toHaveCount(1);
  await back.scrollIntoViewIfNeeded();
  await expect(back).toBeInViewport();
  await expect(back).toHaveAttribute("href", `/${locale}/courses/${courseId}`);
  const covered = await back.evaluate((link) => {
    const box = link.getBoundingClientRect();
    const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return !(top && link.contains(top));
  });
  expect(covered, "Back to course is covered").toBe(false);
  expect(await filledControls(page)).toEqual([filled]);
  // Reached by Tab from the top of the page.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  let reached = false;
  for (let i = 0; i < 60 && !reached; i++) {
    await page.keyboard.press("Tab");
    reached = await back.evaluate((link) => document.activeElement === link);
  }
  expect(reached, "Back to course is reached by Tab").toBe(true);
}

/** No sideways scroll, and every control's box (a checkbox's: its label) at least 44 by 44 px. */
export async function fitsAt(page: Page, width: number) {
  await page.setViewportSize({ width, height: 800 });
  const found = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    short: [...document.querySelectorAll("a, button, label:has(input)")]
      .filter((element) => element.getBoundingClientRect().width > 0)
      .map((element) => {
        const box = element.getBoundingClientRect();
        return [element.textContent?.trim(), Math.min(box.width, box.height)];
      })
      .filter(([, size]) => Number(size) < 44),
  }));
  expect(found, `at ${width}px`).toEqual({ scroll: 0, short: [] });
}
