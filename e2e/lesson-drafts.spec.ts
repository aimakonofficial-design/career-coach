import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import { grant, signIn, testEmail } from "./helpers";

// Plan for Phase 2, item L3 (sections 4.4 and 8, "The editor remembers"; issue #157): the
// lesson's draft on this device, the saves to the server and the version that decides between
// them, and the client router's cache after a save or a pass.
const course = "w01-python-that-runs-unattended";
const lessonPath = (n: number, locale = "en") => `/${locale}/courses/${course}/lessons/${n}`;
const screens = JSON.parse(
  readFileSync(path.resolve(__dirname, `../content/courses/${course}/screens.en.json`), "utf8"),
) as { exercise: { starter: string } | null }[];
const STARTER = screens[1]?.exercise?.starter ?? "";
const WRONG = "def countdown(n):\n    while n >= 0:\n        yield n\n        n -= 1\n";
const RIGHT = "def countdown(n):\n    while n > 0:\n        yield n\n        n -= 1\n";

const editor = (page: Page) => page.getByRole("textbox", { name: "Your code" });
const runButton = (page: Page) => page.getByRole("button", { name: "Run", exact: true });
const consoleBox = (page: Page) => page.getByTestId("console");

async function signedIn(page: Page, name: string) {
  const email = testEmail(`drafts-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });
  return email;
}

/** Types the code and presses Run, then waits until that run has ended. */
async function run(page: Page, code: string) {
  await editor(page).fill(code);
  const before = Number(await consoleBox(page).getAttribute("data-runs"));
  await runButton(page).click();
  await expect(consoleBox(page)).toHaveAttribute("data-runs", String(before + 1), {
    timeout: 90_000,
  });
  await page.mouse.move(0, 0);
}

/** The text of every visible link and button whose background is the --primary token. */
function filled(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = "var(--primary)";
    document.body.append(probe);
    const primary = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [...document.querySelectorAll("a, button")]
      .filter((element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return box.width > 0 && style.visibility !== "hidden" && style.backgroundColor === primary;
      })
      .map((element) => element.textContent?.trim());
  });
}

/**
 * Holds the answers to the client router's requests for lesson 2 (`?_rsc=`, the refresh after
 * a save or a pass) from the `from`-th one on, until `release` is called: a navigation made
 * meanwhile discards that refresh (Next 15.5, `app-router-instance.js`, `dispatchAction`).
 */
async function holdRefreshes(page: Page, from: number) {
  let seen = 0;
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname === lessonPath(2) && url.searchParams.has("_rsc"),
    async (route: Route) => {
      seen += 1;
      if (seen >= from) await released;
      await route.continue();
    },
  );
  return { release, seen: () => seen };
}

test("issue #157 case B: Next while the save's refresh is on its way, then Back: the saved code, and no conflict", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await signedIn(page, `case-b-${testInfo.project.name}`);
  await page.goto(lessonPath(2));
  await expect(editor(page)).toHaveValue(STARTER);
  const held = await holdRefreshes(page, 1);
  await run(page, WRONG);
  await expect.poll(held.seen).toBe(1);
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(new RegExp(`${lessonPath(3)}$`));
  held.release();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${lessonPath(2)}$`));
  await expect(editor(page)).toHaveValue(WRONG);
  await run(page, RIGHT);
  await expect(page.getByText("✓ Lesson 2 done.", { exact: false })).toBeVisible();
  await expect(page.getByText("Newer code was saved from another device.")).toHaveCount(0);
});

test("issue #157 case A: Next while the pass's refresh is on its way, then Back: the lesson is done", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await signedIn(page, `case-a-${testInfo.project.name}`);
  await page.goto(lessonPath(2));
  // The save's refresh goes through; the pass's is held.
  const held = await holdRefreshes(page, 2);
  await run(page, RIGHT);
  await expect(page.getByText("✓ Lesson 2 done.", { exact: false })).toBeVisible();
  await expect.poll(held.seen).toBeGreaterThanOrEqual(2);
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(new RegExp(`${lessonPath(3)}$`));
  held.release();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${lessonPath(2)}$`));
  await expect(editor(page)).toHaveValue(RIGHT);
  await expect.poll(() => filled(page)).toEqual(["Next"]);
});
