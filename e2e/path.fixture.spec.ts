import type { Page } from "@playwright/test";
import { expect, test } from "./fixture-test";
import { grant, passQuiz, signIn, testEmail } from "./helpers";

// Plan item T2b on the fixture server, which runs with `course-locks` on: a locked course on
// the path that has lessons (none of the real content's locked courses has any), its total
// from the content and no count of its own; then the first course's pass opens it. The
// fixture track has one part and two courses, of four and three lessons.
const first = "w01-fixture-first";
const second = "w02-fixture-second";

const row = (page: Page, id: string) =>
  page
    .getByRole("main")
    .locator("li")
    .filter({ has: page.locator(`a[href$="/courses/${id}"]`) });

test("a locked course with lessons shows the lock, Test out available and its total; the first course's pass opens it", async ({
  page,
}, testInfo) => {
  const email = testEmail(`fixture-path-${testInfo.project.name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "fixture" });

  await page.goto("/en/path");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your path: Fixture track");
  expect(
    await page
      .locator("main details")
      .evaluateAll((all) => all.map((d) => (d as HTMLDetailsElement).open)),
  ).toEqual([true]);
  await expect(row(page, first)).toContainText("Active");
  await expect(row(page, first)).toContainText("4 lessons");
  await expect(row(page, second)).toContainText("Locked");
  await expect(row(page, second)).toContainText("Test out available");
  await expect(row(page, second)).toContainText("3 lessons");
  await expect(row(page, second)).not.toContainText("of 3");
  await expect(row(page, second).getByRole("link")).toHaveCount(1);

  // In Russian, the titles are the course files' own.
  await page.goto("/ru/path");
  await expect(row(page, second).getByRole("link")).toHaveAccessibleName(
    "2 · Второй тестовый курс",
  );
  await expect(row(page, second)).toContainText("Закрыт");
  await expect(row(page, second)).toContainText("3 урока");

  await passQuiz(email, first);
  await page.goto("/en/path");
  await expect(row(page, first)).toContainText("✓ Done by quiz");
  await expect(row(page, second)).not.toContainText("Locked");
  await expect(row(page, second)).toContainText("Active");
  await expect(row(page, second)).toContainText("3 lessons");
  await row(page, second).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/en/courses/${second}$`));
  await expect(page.getByTestId("course-progress")).toContainText("0 of 3 lessons done");
});
