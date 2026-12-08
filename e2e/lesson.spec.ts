import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { grant, signIn, testEmail } from "./helpers";

type SourceScreen = {
  example: { code: string } | null;
  exercise: { starter: string; solution: string; tests: string; checks: string } | null;
};
/** The lesson source, to know what a page must never send. */
const source = JSON.parse(
  readFileSync(
    path.resolve(__dirname, "../content/courses/w01-python-that-runs-unattended/screens.en.json"),
    "utf8",
  ),
) as SourceScreen[];

const course = "w01-python-that-runs-unattended";
const coursePath = (locale: string) => `/${locale}/courses/${course}`;
const lessonPath = (locale: string, n: number | string) => `${coursePath(locale)}/lessons/${n}`;

/** Signs in a new learner; by default one enrolled in the (internal) Frontier track. */
async function signedIn(
  page: Page,
  name: string,
  access: { track?: string } = { track: "frontier" },
) {
  const email = testEmail(`lesson-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, access);
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("a signed-out visitor is sent to sign-in and learns nothing about a lesson", async ({
  page,
  request,
}) => {
  await page.goto(lessonPath("ru", 2));
  await expect(page).toHaveURL(/\/ru\/sign-in$/);

  const kinds: Record<string, string>[] = [{}, { RSC: "1" }];
  const answers: { status: number; body: string }[] = [];
  for (const path of [
    lessonPath("en", 2),
    lessonPath("en", 99),
    "/en/courses/w99-none/lessons/1",
  ]) {
    for (const headers of kinds) {
      const response = await request.get(path, { maxRedirects: 0, headers });
      const body = await response.text();
      expect(body, path).not.toContain("Generators");
      expect(body, path).not.toContain("countdown");
      expect(body, path).not.toContain("Python that runs unattended");
      answers.push({ status: response.status(), body });
    }
  }
  // A lesson that exists, a number out of range and an unknown course answer alike.
  expect(new Set(answers.filter((_, i) => i % 2 === 0).map((a) => a.status)).size).toBe(1);
  expect(new Set(answers.filter((_, i) => i % 2 === 1).map((a) => a.status)).size).toBe(1);
});

test("walk Course 1 from lesson 1 to 11 with Next, and back", async ({ page }, testInfo) => {
  await signedIn(page, `walk-${testInfo.project.name}`);
  await page.goto(coursePath("en"));
  await page.locator('section[aria-labelledby="lessons-heading"] ol a').first().click();

  const titles: string[] = [];
  for (let n = 1; n <= 11; n += 1) {
    await expect(page).toHaveURL(new RegExp(`${lessonPath("en", n)}$`));
    titles.push(await page.getByRole("heading", { level: 1 }).innerText());
    await expect(page.getByTestId("fallback-notice")).toHaveCount(0);
    await noSidewaysScroll(page);
    // Lessons with an exercise have two panes; the first and last have one column.
    const single = n === 1 || n === 11;
    await expect(page.getByTestId(single ? "lesson-single" : "lesson-panes")).toBeVisible();
    await expect(page.getByRole("link", { name: "Previous" })).toHaveCount(n === 1 ? 0 : 1);
    const next = page.getByRole("link", { name: n < 11 ? "Next" : "Back to course" });
    // Every link in the bottom bar is a 44px target: Previous, Next and, on wide screens, the dots.
    for (const link of await page.locator("nav[aria-label] a:visible").all()) {
      const box = (await link.boundingBox())!;
      expect(Math.min(box.width, box.height), `lesson ${n}`).toBeGreaterThanOrEqual(44);
    }
    if (n === 5) {
      await page.reload(); // every lesson has its own URL
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(titles[4]!);
    }
    await next.click();
  }
  await expect(page).toHaveURL(new RegExp(`${coursePath("en")}$`));
  expect(new Set(titles).size).toBe(11);

  await page.goto(lessonPath("en", 2));
  await page.getByRole("link", { name: "Previous" }).click();
  await expect(page).toHaveURL(new RegExp(`${lessonPath("en", 1)}$`));
});

test("a lesson shows the concept, example, expected output, instructions and starter, and never the solution, the hidden tests or the tutor's notes", async ({
  page,
}, testInfo) => {
  await signedIn(page, `lesson-${testInfo.project.name}`);
  const response = await page.goto(lessonPath("en", 2));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Generators: one item at a time",
  );
  await expect(page.getByRole("heading", { level: 2, name: "Example" })).toBeVisible();
  await expect(page.getByText("Expected output")).toBeVisible();
  await expect(page.getByTestId("instructions").getByRole("listitem")).toHaveCount(3);
  // The example's code and its output are on the page, as text.
  await expect(page.getByRole("region", { name: "Example code" })).toContainText(
    source[1]!.example!.code.split("\n")[0]!,
  );
  await expect(page.getByRole("region", { name: "Expected output" })).not.toBeEmpty();
  // Inline code in the lesson text is set in a monospace font, unlike the sentence around it.
  const fonts = await page.evaluate(() => {
    const code = document.querySelector(".content-html code")!;
    return [getComputedStyle(code).fontFamily, getComputedStyle(code.parentElement!).fontFamily];
  });
  expect(fonts[0]).toMatch(/mono/i);
  expect(fonts[0]).not.toBe(fonts[1]);
  // The starter is in the editor (plan item L1; section 11.7 of the Phase 2 plan).
  await expect(page.getByRole("heading", { level: 2, name: "Your code" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Your code" })).toHaveValue(
    source[1]!.exercise!.starter,
  );
  await expect(page).toHaveTitle("Generators: one item at a time · Python that runs unattended");

  // What the server sent (the HTML and the data inside it) and what the page shows.
  const html = (await response!.text()) + (await page.content());
  expect(html).toContain("def countdown(n):");
  // The reference solution yields in a loop; the starter does not.
  expect(html).not.toContain("while n &gt; 0");
  expect(html).not.toContain("while n > 0");
  expect(html).not.toContain("n -= 1");
  // The hidden tests run in the browser and come from the tests route; the page does not send them.
  expect(html).not.toContain("assert list(countdown");
  expect(html).not.toContain("types.GeneratorType");
  expect(html).not.toContain("inspect.getsource");
  // The tutor's notes.
  expect(html).not.toContain("does not call list()");

  // The editor and Run (plan item L1).
  await expect(page.getByRole("button", { name: "Run", exact: true })).toHaveCount(1);
  await expect(page.getByRole("textbox")).toHaveCount(1);
});

test("no lesson sends its hidden tests, its solution or the tutor's notes", async ({
  page,
}, testInfo) => {
  await signedIn(page, `leak-${testInfo.project.name}`);
  const lines = (text: string) =>
    text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length >= 12);
  let checked = 0;
  for (const [index, screen] of source.entries()) {
    if (!screen.exercise) continue;
    const { starter, solution, tests, checks } = screen.exercise;
    // What the lesson legitimately shows: its own starter and example code.
    const shown = `${starter}\n${screen.example?.code ?? ""}`;
    const secret = [...lines(tests), ...lines(solution), checks.trim()].filter(
      (line) => !shown.includes(line),
    );
    expect(secret.length, `lesson ${index + 1} has something to look for`).toBeGreaterThan(0);
    for (const locale of ["en", "ru"]) {
      const response = await page.goto(lessonPath(locale, index + 1));
      // The HTML the server sent (with the data for the client inside it) and the page.
      const sent = (await response!.text()) + (await page.content());
      const decoded = sent
        .replaceAll("&gt;", ">")
        .replaceAll("&lt;", "<")
        .replaceAll("&amp;", "&")
        .replaceAll("&#x27;", "'")
        .replaceAll("&quot;", '"')
        .replaceAll("\\u003e", ">")
        .replaceAll("\\u003c", "<")
        .replaceAll("\\u0026", "&")
        .replaceAll('\\"', '"');
      for (const line of secret) {
        // A line of the tests or the solution that the lesson's own text quotes is not a leak.
        if (line.length < 20 && (await page.getByRole("main").innerText()).includes(line)) continue;
        expect(decoded.includes(line), `lesson ${index + 1} (${locale}) sends: ${line}`).toBe(
          false,
        );
        checked += 1;
      }
    }
  }
  expect(checked).toBeGreaterThan(60);
});

test("no lesson and no course page sends a content fingerprint", async ({ page }, testInfo) => {
  // Fingerprints are compared on the server (plan for Phase 2, section 5.1; decision 0012).
  // They are read here from the compiled content the server under test was built with.
  const compiled = <T>(locale: string, file: string) =>
    JSON.parse(
      readFileSync(
        path.resolve(__dirname, `../.content/${locale}/courses/${course}/${file}`),
        "utf8",
      ),
    ) as T;
  type Hashed = { contentHash: string | null };
  const all = (locale: string) => ({
    lessons: compiled<{ screens: Hashed[] }>(locale, "screens.json").screens.map(
      (screen) => screen.contentHash,
    ),
    tasks: compiled<{ tasks: Hashed[] }>(locale, "practice.json").tasks.map(
      (task) => task.contentHash,
    ),
    items: compiled<{ itemHashes: string[] }>(locale, "quiz.json").itemHashes,
  });
  const { lessons, tasks, items } = all("en");
  // A lesson has a fingerprint exactly when it has an exercise: nine do, two do not.
  expect(lessons.map((hash) => hash !== null)).toEqual(source.map((s) => s.exercise !== null));
  const withExercise = lessons.filter((hash) => hash !== null);
  expect(withExercise).toHaveLength(9);
  expect(lessons.filter((hash) => hash === null)).toHaveLength(2);
  expect(tasks).toHaveLength(4);
  expect(items).toHaveLength(10);
  const hashes = [...withExercise, ...tasks, ...items] as string[];
  expect(hashes.length).toBeGreaterThanOrEqual(23);
  for (const hash of hashes) expect(hash).toMatch(/^[0-9a-f]{16}$/);
  // Lessons and practice tasks all differ. Two choice questions may share their options and
  // correct index, so quiz items are not required to.
  expect(new Set([...withExercise, ...tasks]).size).toBe(9 + 4);
  expect(all("ru")).toEqual({ lessons, tasks, items });

  const clean = (sent: string, what: string) => {
    expect(sent.length, what).toBeGreaterThan(2000);
    expect(sent.includes("contentHash"), `${what} names the field`).toBe(false);
    expect(sent.includes("itemHashes"), `${what} names the list`).toBe(false);
    for (const hash of hashes) {
      expect(sent.includes(hash), `${what} sends the fingerprint ${hash}`).toBe(false);
    }
  };

  await signedIn(page, `fingerprint-${testInfo.project.name}`);
  // What the router itself fetches (prefetches and client navigations), kept as it arrives.
  const fetched: Promise<{ url: string; body: string } | null>[] = [];
  page.on("response", (response) => {
    if (!(response.headers()["content-type"] ?? "").startsWith("text/x-component")) return;
    fetched.push(
      response.text().then(
        (body) => ({ url: response.url(), body }),
        () => null, // the page moved on before the body arrived
      ),
    );
  });
  for (const locale of ["en", "ru"]) {
    const paths = [coursePath(locale), ...source.map((_, index) => lessonPath(locale, index + 1))];
    for (const address of paths) {
      const response = await page.goto(address);
      expect(response!.status(), address).toBe(200);
      // The HTML the server sent (with the data for the client inside it) and the page.
      clean((await response!.text()) + (await page.content()), address);
      // The same page as the router asks for it: the RSC payload.
      const rsc = await page.request.get(address, { headers: { RSC: "1" } });
      expect(rsc.status(), `${address} (RSC)`).toBe(200);
      expect(rsc.headers()["content-type"], `${address} (RSC)`).toContain("text/x-component");
      clean(await rsc.text(), `${address} (RSC)`);
    }
    // A navigation made in the browser, without a page load: lesson 2 to 3 and back.
    await page.goto(lessonPath(locale, 2));
    await page.locator('nav[aria-label] a[href$="/lessons/3"]:visible').last().click();
    await expect(page).toHaveURL(new RegExp(`${lessonPath(locale, 3)}$`));
    await page.locator('nav[aria-label] a[href$="/lessons/2"]:visible').first().click();
    await expect(page).toHaveURL(new RegExp(`${lessonPath(locale, 2)}$`));
    clean(await page.content(), `${lessonPath(locale, 2)} after a client navigation`);
  }
  const payloads = (await Promise.all(fetched)).filter((payload) => payload !== null);
  expect(payloads.filter((payload) => payload.url.includes("/lessons/")).length).toBeGreaterThan(0);
  for (const { url, body } of payloads) {
    expect(body.includes("contentHash") || body.includes("itemHashes"), url).toBe(false);
    for (const hash of hashes) {
      expect(body.includes(hash), `${url} sends the fingerprint ${hash}`).toBe(false);
    }
  }
});

test("content HTML sits in a div with no paragraph, link or list item above it, on every lesson", async ({
  page,
}, testInfo) => {
  await signedIn(page, `contain-${testInfo.project.name}`);
  for (let n = 1; n <= 11; n += 1) {
    await page.goto(lessonPath("ru", n));
    const report = await page.evaluate(() => {
      const blocks = [...document.querySelectorAll(".content-html")];
      const nav = document.querySelector("nav[aria-label]");
      const main = document.querySelector("main");
      return {
        blocks: blocks.length,
        notDivs: blocks.filter((el) => el.tagName !== "DIV").length,
        badAncestors: blocks.filter((el) => el.parentElement?.closest("p, a, li")).length,
        outsideMain: blocks.filter((el) => !main?.contains(el)).length,
        // The page's own navigation is never swallowed by content, and never leaves the page.
        navInContent: blocks.some((el) => el.contains(nav)),
        navInBody: Boolean(nav && document.body.contains(nav) && !main?.contains(nav)),
        mains: document.querySelectorAll("main").length,
      };
    });
    expect(report, `lesson ${n}`).toMatchObject({
      notDivs: 0,
      badAncestors: 0,
      outsideMain: 0,
      navInContent: false,
      navInBody: true,
      mains: 1,
    });
    expect(report.blocks).toBeGreaterThan(0);
  }
});

test("layout: one column on a phone, two panes on a wide screen; long code scrolls inside its block", async ({
  page,
}, testInfo) => {
  await signedIn(page, `layout-${testInfo.project.name}`);
  await page.goto(lessonPath("en", 2));
  const concept = (await page.locator(".content-html").first().boundingBox())!;
  const starter = (await page.getByRole("heading", { level: 2, name: "Your code" }).boundingBox())!;
  if (testInfo.project.name === "mobile") {
    // Explanation first, the editor below it; position shown as text, not dots.
    expect(concept.y).toBeLessThan(starter.y);
    expect(Math.abs(concept.x - starter.x)).toBeLessThan(40);
    await expect(page.getByTestId("lesson-position")).toHaveText("2 / 11");
  } else {
    // Side by side; every lesson is one dot, the current one marked.
    expect(starter.x).toBeGreaterThan(concept.x + concept.width - 1);
    await expect(page.getByRole("link", { name: /^Lesson \d+: / })).toHaveCount(11);
    await expect(page.locator('nav a[aria-current="page"]')).toHaveAccessibleName(
      "Lesson 2: Generators: one item at a time",
    );
  }
  for (const n of [2, 5, 8]) {
    await page.goto(lessonPath("en", n));
    await noSidewaysScroll(page);
  }
  // A tablet in portrait: the bar shows the position, not eleven dots, and nothing overflows.
  await page.setViewportSize({ width: 768, height: 1024 });
  for (const n of [2, 11]) {
    await page.goto(lessonPath("uz", n));
    await noSidewaysScroll(page);
    await expect(page.getByTestId("lesson-position")).toBeVisible();
  }
  await page.setViewportSize({ width: 320, height: 568 });
  for (const n of [2, 8]) {
    await page.goto(lessonPath("ru", n));
    await noSidewaysScroll(page);
  }
});

test("Russian lessons are in Russian; Uzbek falls back to English with a notice", async ({
  page,
}, testInfo) => {
  await signedIn(page, `locales-${testInfo.project.name}`);
  await page.goto(lessonPath("ru", 2));
  await expect(page.getByTestId("fallback-notice")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: "Пример" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Далее" })).toBeVisible();

  await page.goto(lessonPath("uz", 2));
  await expect(page.locator("html")).toHaveAttribute("lang", "uz");
  await expect(page.getByTestId("fallback-notice")).toHaveText(
    "Bu dars hali tarjima qilinmagan; u ingliz tilida ko‘rsatilmoqda.",
  );
  await expect(page.getByRole("heading", { level: 1 })).toHaveAttribute("lang", "en");
  // The course title and the starter code in the editor are English too, and marked.
  await expect(
    page.getByRole("link", { name: "Python that runs unattended" }).locator("span"),
  ).toHaveAttribute("lang", "en");
  await expect(page.getByRole("textbox", { name: "Sizning kodingiz" })).toHaveAttribute(
    "lang",
    "en",
  );
  await expect(page.getByRole("heading", { level: 2, name: "Misol" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Keyingi" })).toBeVisible();
});

test("a lesson number that does not exist gives the localised not-found page", async ({
  page,
}, testInfo) => {
  await signedIn(page, `404-${testInfo.project.name}`);
  for (const path of [
    lessonPath("en", 0),
    lessonPath("en", 12),
    lessonPath("en", "abc"),
    lessonPath("en", "01"),
    // A course with no lessons: in e2e/course-locks.spec.ts, once it is open (plan item T1).
    "/en/courses/w99-no-such-course/lessons/1",
  ]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
  }
  await page.goto(lessonPath("ru", 12));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Страница не найдена");
});

test("a lesson opens no dialog on load", async ({ page }, testInfo) => {
  await signedIn(page, `dialog-${testInfo.project.name}`);
  let dialogs = 0;
  page.on("dialog", (dialog) => {
    dialogs += 1;
    void dialog.dismiss();
  });
  for (const path of [lessonPath("en", 3), lessonPath("uz", 1)]) {
    await page.goto(path);
    await expect(page.locator('[role="dialog"], dialog[open]')).toHaveCount(0);
  }
  expect(dialogs).toBe(0);
});

test("a learner who is not enrolled gets not-found for a lesson, exactly as for a lesson that does not exist", async ({
  page,
}, testInfo) => {
  await signedIn(page, `unenrolled-${testInfo.project.name}`, {});
  const seen: { status: number | undefined; text: string; title: string }[] = [];
  for (const address of [
    "/en/courses/w01-python-that-runs-unattended/lessons/2",
    "/en/courses/w99-no-such-course/lessons/2",
  ]) {
    const response = await page.goto(address);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
    // The title streams after the body: wait for it, so the read below never sees "" (#167).
    await expect(page).toHaveTitle(/Career Coach/);
    const html = await page.content();
    expect(html).not.toContain("Python that runs unattended");
    expect(html).not.toContain("countdown");
    seen.push({
      status: response?.status(),
      text: await page.locator("body").innerText(),
      title: await page.title(),
    });
  }
  expect(seen[0]?.status).toBe(404);
  expect(seen[0]).toEqual(seen[1]);
});
