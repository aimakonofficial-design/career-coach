import type { Page } from "@playwright/test";
import { expect, fixtureScreens, test } from "./fixture-test";
import { grant, passQuiz, signIn, testEmail } from "./helpers";

// Plan item T1, the half of its check that needed a second course with lessons (issue
// #103), on the fixture server, which runs with `course-locks` on. Its track `fixture` has
// two courses; the second is locked until the first one's quiz is passed, or its own. The
// quiz page is item QZ2's, so a pass is written by `passQuiz`, as `submitQuiz` would store
// it. `recordRun` on a locked course is refused in src/server/course-locks.db.test.ts.
const first = "w01-fixture-first";
const second = "w02-fixture-second";
const lesson = (locale: string, n: number | string) => `/${locale}/courses/${second}/lessons/${n}`;
const testsUrl = (id: string, n: number) => `/api/courses/${id}/lessons/${n}/tests?locale=en`;
const NOT_FOUND = { status: 404, body: '{"error":"not_found"}', cache: "private, no-store" };
const tests = fixtureScreens(second)[1]!.exercise!.tests;

/** A new learner enrolled in the fixture track, on a page of the fixture server. */
async function learner(page: Page, name: string) {
  const email = testEmail(`fixture-locks-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "fixture" });
  return email;
}

/** A fetch() made by the page itself: same origin, with the browser's own headers. */
function ask(page: Page, url: string) {
  return page.evaluate(async (address) => {
    const response = await fetch(address);
    return {
      status: response.status,
      body: await response.text(),
      cache: response.headers.get("cache-control"),
    };
  }, url);
}

test("the second course's tests route answers the not-found body until the first course's quiz is passed, then the tests", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `chain-${testInfo.project.name}`);
  // Locked: the same bytes as a course that does not exist (journey 6's locked case).
  expect(await ask(page, testsUrl(second, 2))).toEqual(NOT_FOUND);
  expect(await ask(page, testsUrl(second, 3))).toEqual(NOT_FOUND);
  expect(await ask(page, testsUrl("w09-fixture-none", 2))).toEqual(NOT_FOUND);
  // The first course is open.
  expect((await ask(page, testsUrl(first, 2))).status).toBe(200);

  await passQuiz(email, first);
  const open = await ask(page, testsUrl(second, 2));
  expect(open).toMatchObject({ status: 200, cache: "private, no-store" });
  expect((JSON.parse(open.body) as { tests: string }).tests).toBe(tests);
});

test("test-out: a pass of the second course's own quiz opens its tests route, with the first course untouched", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `testout-${testInfo.project.name}`);
  expect(await ask(page, testsUrl(second, 2))).toEqual(NOT_FOUND);
  await passQuiz(email, second);
  const open = await ask(page, testsUrl(second, 2));
  expect(open.status).toBe(200);
  expect((JSON.parse(open.body) as { tests: string }).tests).toBe(tests);
});

test("a locked lesson address redirects to the course page, and neither its HTML nor its RSC answer holds anything of the lesson, in English and Russian", async ({
  page,
}, testInfo) => {
  const email = await learner(page, `leak-${testInfo.project.name}`);
  // What a lesson shows or keeps, in both languages: titles, text, the example and what
  // explains it, instructions, code, tests and checks.
  const secrets = (locale: string) =>
    fixtureScreens(second, locale).flatMap((screen) => [
      screen.title,
      screen.concept,
      ...(screen.hook ? [screen.hook] : []),
      ...(screen.example ? [screen.example.code, ...screen.example.explain] : []),
      ...(screen.exercise
        ? [
            ...screen.exercise.instructions,
            screen.exercise.starter,
            screen.exercise.solution,
            screen.exercise.tests,
            screen.exercise.checks,
          ]
        : []),
    ]);
  // Split at line ends and at HTML tags, so a sentence with <code> in it is searched for in
  // the pieces a page would hold.
  const words = [...secrets("en"), ...secrets("ru")]
    .flatMap((text) => text.split(/\n|<[^>]+>/))
    .map((line) => line.trim())
    .filter((line) => line.length >= 8);
  expect(words.length).toBeGreaterThan(20);
  // Each piece is searched as written, as the text it stands for (entities decoded), and as
  // a page or a payload escapes it (security on #105): in HTML, text only or with quotes too;
  // in JSON, once or twice (an RSC payload inlined into a page's script is a JSON string in a
  // JSON string), with or without <, > and & written as \u escapes.
  const decode = (text: string) =>
    text
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#x27;|&#39;/g, "'")
      .replace(/&amp;/g, "&");
  const htmlText = (text: string) =>
    text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const htmlAll = (text: string) => htmlText(text).replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
  const json = (text: string) => JSON.stringify(text).slice(1, -1);
  const unicode = (text: string) =>
    text.replace(/&/g, "\\u0026").replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
  const forms = (piece: string) => {
    const text = decode(piece);
    return [
      ...new Set(
        [piece, text, htmlText(text), htmlAll(text)].flatMap((form) => [
          form,
          json(form),
          json(json(form)),
          unicode(json(form)),
          unicode(json(json(form))),
        ]),
      ),
    ];
  };
  const leaked = (text: string) =>
    words.filter((word) => forms(word).some((form) => text.includes(form)));

  /** The lesson address's own answers, as a page load and as the router's RSC request. */
  const answers = async (locale: string, n: number | string) => {
    const html = await page.request.get(lesson(locale, n), { maxRedirects: 0 });
    const rsc = await page.request.get(lesson(locale, n), {
      maxRedirects: 0,
      headers: { RSC: "1" },
    });
    // The router's request is answered 200 with an RSC payload that carries the redirect.
    expect(rsc.status()).toBe(200);
    expect(rsc.headers()["content-type"]).toMatch(/^text\/x-component/);
    return { html, htmlText: await html.text(), rscText: await rsc.text() };
  };

  for (const locale of ["en", "ru"]) {
    for (const n of [1, 2, 3, 99]) {
      const where = `${locale} lesson ${n}`;
      const { html, htmlText, rscText } = await answers(locale, n);
      expect(html.status(), where).toBe(307);
      expect(new URL(html.headers()["location"] ?? "", "http://x").pathname, where).toBe(
        `/${locale}/courses/${second}`,
      );
      expect(leaked(htmlText), `${where}, HTML`).toEqual([]);
      expect(leaked(rscText), `${where}, RSC`).toEqual([]);
    }
    const response = await page.goto(lesson(locale, 2));
    expect(response?.status()).toBe(200);
    await expect(page).toHaveURL(new RegExp(`/${locale}/courses/${second}$`));
  }

  // The check can see a lesson: once the course is open, the same requests carry it.
  await passQuiz(email, first);
  for (const [locale, title] of [
    ["en", "Squaring a number"],
    ["ru", "Квадрат числа"],
  ] as const) {
    const open = await answers(locale, 2);
    expect(open.html.status(), locale).toBe(200);
    expect(leaked(open.htmlText), locale).toContain(title);
    expect(leaked(open.rscText), locale).toContain(title);
  }
  // And the pieces this check added (follow-up 2 of #104): an instruction cut at its <code>
  // and a line explaining the example are found where a lesson shows them.
  const open = await answers("en", 2);
  for (const piece of ["that returns n times n.", "is the square."]) {
    expect(words).toContain(piece);
    expect(leaked(open.htmlText)).toContain(piece);
  }
  // A sentence with a quote, &, < and > (added to the fixture for this), found however the
  // answer escapes it (security on #105).
  for (const [locale, piece] of [
    ["en", 'Some call it "n squared" &amp; write it as n &lt; n * n for n &gt; 1.'],
    ["ru", 'Это называют "n в квадрате" &amp; пишут n &lt; n * n при n &gt; 1.'],
  ] as const) {
    const lessonAnswers = await answers(locale, 2);
    expect(words).toContain(piece);
    for (const [where, text] of [
      ["HTML", lessonAnswers.htmlText],
      ["RSC", lessonAnswers.rscText],
    ] as const) {
      expect(leaked(text), `${locale} ${where}`).toContain(piece);
    }
    // In the RSC answer it is there only JSON-escaped: a search for the raw text missed it.
    expect(lessonAnswers.rscText.includes(piece), locale).toBe(false);
  }
});
