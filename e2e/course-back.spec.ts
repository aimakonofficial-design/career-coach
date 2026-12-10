import { expect, test, type Page } from "@playwright/test";
import { grant, signIn, testEmail } from "./helpers";

// qa's M1 on #154 and issue #157: the browser's Back shows a page from the client router's
// cache, as it was rendered before. Once the server confirms a save or records a pass, the
// lesson page drops that cache (`router.refresh()`), so Back shows the course page and the
// lesson as they are now. Every step here is a client navigation, as a learner makes it.
const course = "w01-python-that-runs-unattended";
const RIGHT = "def countdown(n):\n    while n > 0:\n        yield n\n        n -= 1\n";
const WRONG = "def countdown(n):\n    while n >= 0:\n        yield n\n        n -= 1\n";

const editor = (page: Page) => page.getByRole("textbox", { name: "Your code" });
const consoleBox = (page: Page) => page.getByTestId("console");
const row = (page: Page, n: number) =>
  page.locator('section[aria-labelledby="lessons-heading"] ol > li').nth(n - 1);

async function learner(page: Page, name: string) {
  const email = testEmail(`course-back-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });
}

/** Types the code and presses Run, then waits until that run has ended. */
async function run(page: Page, code: string) {
  // Hydrated first: a fill during hydration can land in front of the code (CI run 48456535879).
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeEnabled();
  await editor(page).fill(code);
  const before = Number(await consoleBox(page).getAttribute("data-runs"));
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(consoleBox(page)).toHaveAttribute("data-runs", String(before + 1), {
    timeout: 90_000,
  });
}

test("after a pass, Back to the course page shows the new count, marks and Continue", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await learner(page, `pass-${testInfo.project.name}`);
  await page.goto(`/en/courses/${course}`);
  await expect(page.getByText("0 of 11 lessons done")).toBeVisible();
  await page.getByRole("link", { name: /^Continue: Lesson 1/ }).click();
  await expect(page).toHaveURL(/\/lessons\/1$/);
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(/\/lessons\/2$/);
  await run(page, RIGHT);
  await expect(
    page.getByText("✓ Lesson 2 done. That is 1 of 11 lessons in this course."),
  ).toBeVisible();
  // The lesson page keeps what the learner sees: the code and the done card stay.
  await expect(editor(page)).toHaveValue(RIGHT);

  await page.goBack();
  await expect(page).toHaveURL(/\/lessons\/1$/);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/courses/${course}$`));
  await expect(page.getByText("1 of 11 lessons done")).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
  await expect(row(page, 2)).toContainText("Done");
  await expect(row(page, 1)).not.toContainText("Current");
  // Lesson 2 was passed last: Continue leads to the first lesson after it not completed.
  await expect(page.getByRole("link", { name: /^Continue: Lesson / })).toHaveText(
    /^Continue: Lesson 3 · /,
  );
});

test("issue #157: after a Run saves the code, Next and Back show the saved code, and the next Run is no conflict", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await learner(page, `save-${testInfo.project.name}`);
  await page.goto(`/en/courses/${course}`);
  await page.getByRole("link", { name: "2. Generators: one item at a time Not started" }).click();
  await expect(page).toHaveURL(/\/lessons\/2$/);
  await run(page, WRONG);
  await expect(page.locator("[data-verdict]")).toHaveText("✗ Check 1 of 5 failed");
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(/\/lessons\/3$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/lessons\/2$/);
  await expect(editor(page)).toHaveValue(WRONG);
  await run(page, RIGHT);
  await expect(
    page.getByText("✓ Lesson 2 done. That is 1 of 11 lessons in this course."),
  ).toBeVisible();
  // No conflict line, whatever its wording: the workspace's only group is that line's.
  await expect(page.getByTestId("workspace").getByRole("group")).toHaveCount(0);
});

test("issue #157: Back twice at once after a pass, while every lesson page's refresh is still on its way: the course page is fetched again and shows the pass", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await learner(page, `twice-${testInfo.project.name}`);
  await page.goto(`/en/courses/${course}`);
  await expect(page.getByText("0 of 11 lessons done")).toBeVisible();
  await page.getByRole("link", { name: /^Continue: Lesson 1/ }).click();
  await expect(page).toHaveURL(/\/lessons\/1$/);
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL(/\/lessons\/2$/);
  // From now on the lessons' refreshes do not come back before both Backs are made.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/lessons\/[12]\?_rsc=/, async (route) => {
    await held;
    await route.continue().catch(() => undefined);
  });
  await run(page, RIGHT);
  await expect(page.getByText("✓ Lesson 2 done.", { exact: false })).toBeVisible();
  // What the course page asks of the server from here on, prefetches aside. A refresh asks
  // from the root ("refetch" on the root of the router's tree); a restore that lacks a
  // page asks for that page only.
  const asked: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    const headers = request.headers();
    if (url.pathname !== `/en/courses/${course}` || !url.searchParams.has("_rsc")) return;
    if (headers["next-router-prefetch"]) return;
    const tree = decodeURIComponent(headers["next-router-state-tree"] ?? "");
    asked.push(tree.endsWith(',"refetch"]') ? "refresh" : "other");
  });
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/courses/${course}$`));
  await expect(page.getByText("1 of 11 lessons done")).toBeVisible();
  // Shown from the cache, then fetched again exactly once (FreshOnReturn), and no more.
  await page.waitForTimeout(3_000);
  expect(asked).toEqual(["refresh"]);
  release();
});
