import type { Page } from "@playwright/test";
import { expect, test } from "./fixture-test";
import { grant, passQuiz, signIn, testEmail } from "./helpers";
import { expectWayBack, fitsAt } from "./project-page";

// Plan item J1b-1a on the fixture server (`course-locks` on): the headline outcomes, which no
// course of the real content has; the locked second course's project page, which redirects to
// its course page (section 7.5); and a track with every course done, whose done course leads
// to the path. Runs in `fixture-desktop` and `fixture-mobile`.
const first = "w01-fixture-first";
const second = "w02-fixture-second";

async function learner(page: Page, name: string) {
  const email = testEmail(`fixture-project-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "fixture" });
  return email;
}

test("the headline outcomes above the checklist, in English and Russian; the locked second course's project page redirects to its course page", async ({
  page,
}, testInfo) => {
  await learner(page, `outcomes-${testInfo.project.name}`);
  for (const [locale, heading, outcome] of [
    ["en", "What you will have at the end", "Repository link"],
    ["ru", "Что у вас будет в итоге", "Ссылка на репозиторий"],
  ] as const) {
    await page.goto(`/${locale}/courses/${first}/project`);
    const outcomes = page.getByRole("region", { name: heading });
    await expect(outcomes.getByRole("listitem")).toHaveText([outcome]);
    await fitsAt(page, 320);
  }
  // The page's title names the course; a locked course's answers carry none (as the lesson's).
  const answers = async (locale: string, course: string) => {
    const url = `/${locale}/courses/${course}/project`;
    const html = await page.request.get(url, { maxRedirects: 0 });
    const rsc = await page.request.get(url, { maxRedirects: 0, headers: { RSC: "1" } });
    return (await html.text()) + (await rsc.text());
  };
  const titles = { en: "Project · Fixture", ru: "Проект · " };
  expect(await answers("en", first)).toContain(`${titles.en} first course`);
  for (const locale of ["en", "ru"] as const) {
    expect(await answers(locale, second), locale).not.toContain(titles[locale]);
    await page.goto(`/${locale}/courses/${second}/project`);
    await expect(page).toHaveURL(new RegExp(`/${locale}/courses/${second}$`));
    await expect(page.getByTestId("course-locked")).toBeVisible();
  }
});

test("every course of the track done: Go to your path leads to the path, with Back to course plain beside it", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `all-done-${testInfo.project.name}`);
  await passQuiz(email, first);
  await passQuiz(email, second);
  await page.goto(`/en/courses/${second}/project`);
  await expect(page.getByText("✓ Quiz passed. Course 2 is done.")).toBeVisible();
  await expectWayBack(page, {
    locale: "en",
    courseId: second,
    name: "Back to course",
    filled: "Go to your path",
  });
  // The first course's page too: every course of the track is done.
  await page.goto(`/en/courses/${first}/project`);
  await expect(page.getByRole("link", { name: "Go to your path" })).toHaveCount(1);
  await page.getByRole("link", { name: "Go to your path" }).click();
  await expect(page).toHaveURL(/\/en\/path$/);
});
