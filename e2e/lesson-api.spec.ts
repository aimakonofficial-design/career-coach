import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { grant, signIn, testEmail, userTagOf } from "./helpers";

// Plan item A1, journey 6 of the Phase 2 plan (section 11.6); its locked case is on the
// fixture server, in e2e/course-locks.fixture.spec.ts: the tests route and the code route, asked by a real
// browser, which is what sends the Origin and fetch-metadata headers the server decides
// on. No screen calls them yet (the lesson workspace is item L1), so the page only lends
// its session and its origin.
const course = "w01-python-that-runs-unattended";
const lessonPath = (n: number) => `/en/courses/${course}/lessons/${n}`;
const testsUrl = (n: number | string, id = course, query = "?locale=en") =>
  `/api/courses/${id}/lessons/${n}/tests${query}`;
const codeUrl = (n: number | string, id = course) => `/api/courses/${id}/lessons/${n}/code`;

type SourceScreen = { exercise: { solution: string; tests: string; checks: string } | null };
const source = JSON.parse(
  readFileSync(path.resolve(__dirname, `../content/courses/${course}/screens.en.json`), "utf8"),
) as SourceScreen[];
/** The fingerprints the build wrote: no answer may hold one (plan section 5.1). */
const fingerprints = () =>
  (
    JSON.parse(
      readFileSync(
        path.resolve(__dirname, `../.content/en/courses/${course}/screens.json`),
        "utf8",
      ),
    ) as { screens: { contentHash: string | null }[] }
  ).screens.flatMap((screen) => (screen.contentHash ? [screen.contentHash] : []));

type Answer = { status: number; body: string; cache: string | null; cors: string | null };

/** A fetch() made by the page itself: same origin, with the browser's own headers. */
function ask(page: Page, url: string, post?: unknown): Promise<Answer> {
  return page.evaluate(
    async ([address, body]) => {
      const response = await fetch(address as string, {
        ...(body !== undefined && {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      });
      return {
        status: response.status,
        body: await response.text(),
        cache: response.headers.get("cache-control"),
        cors: response.headers.get("access-control-allow-origin"),
      };
    },
    [url, post] as const,
  );
}

/** A signed-in learner, enrolled in the Frontier track unless told otherwise, on a page of the site. */
async function learner(page: Page, name: string, enrolled = true) {
  const email = testEmail(`api-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  if (enrolled) await grant(email, { track: "frontier" });
  return email;
}

const NOT_FOUND: Answer = {
  status: 404,
  body: '{"error":"not_found"}',
  cache: "private, no-store",
  cors: null,
};

test("an enrolled learner's browser gets a lesson's tests, never cached, with no fingerprint and no solution", async ({
  page,
}) => {
  await learner(page, "tests");
  await page.goto(lessonPath(2));
  const answer = await ask(page, testsUrl(2));
  expect(answer).toMatchObject({ status: 200, cache: "private, no-store", cors: null });
  const body = JSON.parse(answer.body) as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(["testMessages", "tests"]);
  expect(body.tests).toBe(source[1]!.exercise!.tests);

  // The same tests in every locale; Uzbek falls back to English and still answers.
  for (const locale of ["ru", "uz"]) {
    const other = await ask(page, testsUrl(2, course, `?locale=${locale}`));
    expect(other.status, locale).toBe(200);
    expect((JSON.parse(other.body) as { tests: string }).tests).toBe(body.tests);
  }

  // The leak check, extended to this route: no field name, no fingerprint value, and
  // nothing of the solution or the grader's notes, for any lesson that has tests.
  const hashes = fingerprints();
  expect(hashes.length).toBeGreaterThan(5);
  for (let n = 2; n <= 10; n += 1) {
    const { status, body: text } = await ask(page, testsUrl(n));
    expect(status, `lesson ${n}`).toBe(200);
    expect(text).not.toMatch(/contentHash|content_hash|itemHash/);
    for (const hash of hashes) expect(text).not.toContain(hash);
    const { solution, checks } = source[n - 1]!.exercise!;
    expect(JSON.parse(text)).not.toHaveProperty("solution");
    expect(text).not.toContain(JSON.stringify(solution).slice(1, -1));
    expect(text).not.toContain(JSON.stringify(checks).slice(1, -1));
  }
});

test("a lesson's hidden tests reach the browser by the tests route only: not in the lesson page's HTML, not in its RSC payload, in any locale", async ({
  page,
}) => {
  await learner(page, "no-tests-in-page");
  const lines = (text: string) =>
    text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length >= 20);
  let checked = 0;
  for (let n = 2; n <= 10; n += 1) {
    const shown = JSON.stringify(source[n - 1]);
    const { tests } = source[n - 1]!.exercise!;
    // A line the lesson itself shows (in its starter, example or text) is not a leak.
    const hidden = lines(tests).filter((line) => shown.split(line).length === 2);
    expect(hidden.length, `lesson ${n} has test lines to look for`).toBeGreaterThan(0);
    const served = (await ask(page, testsUrl(n))).body;
    for (const locale of ["en", "ru", "uz"]) {
      for (const headers of [{}, { RSC: "1" }] as Record<string, string>[]) {
        const response = await page.request.get(`/${locale}/courses/${course}/lessons/${n}`, {
          headers,
        });
        expect(response.status()).toBe(200);
        const body = (await response.text())
          .replaceAll("&gt;", ">")
          .replaceAll("&lt;", "<")
          .replaceAll("&amp;", "&")
          .replaceAll("&#x27;", "'")
          .replaceAll("&quot;", '"')
          .replaceAll("\\u003e", ">")
          .replaceAll("\\u003c", "<")
          .replaceAll("\\u0026", "&")
          .replaceAll('\\"', '"');
        expect(body).not.toMatch(/testMessages|"tests"/);
        for (const line of hidden) {
          expect(body.includes(line), `lesson ${n} (${locale}) sends: ${line}`).toBe(false);
          // The control: the same line is what the tests route serves.
          expect(JSON.parse(served).tests).toContain(line);
          checked += 1;
        }
      }
    }
  }
  expect(checked).toBeGreaterThan(100);
});

test("every other visitor gets the same 404: signed out, not enrolled, a lesson without an exercise, an unknown course or lesson, a bad locale", async ({
  page,
  browser,
}) => {
  // Signed out: a page of the site that needs no session.
  await page.goto("/en/sign-in");
  expect(await ask(page, testsUrl(2))).toEqual(NOT_FOUND);
  expect(await ask(page, testsUrl(2, "w99-none"))).toEqual(NOT_FOUND);

  // Signed in, enrolled in nothing.
  await learner(page, "outsider", false);
  expect(await ask(page, testsUrl(2))).toEqual(NOT_FOUND);

  // Enrolled.
  const context = await browser.newContext();
  const enrolled = await context.newPage();
  await learner(enrolled, "enrolled");
  await enrolled.goto(lessonPath(1));
  for (const url of [
    testsUrl(1),
    testsUrl(11),
    testsUrl(12),
    testsUrl(0),
    testsUrl("2abc"),
    testsUrl(2, "w99-none"),
    testsUrl(2, course, ""),
    testsUrl(2, course, "?locale=de"),
  ]) {
    expect(await ask(enrolled, url), url).toEqual(NOT_FOUND);
  }
  expect((await ask(enrolled, testsUrl(2))).status).toBe(200);

  // Opened as a page (a navigation), the address answers the same 404 and shows no tests.
  const opened = await enrolled.goto(testsUrl(2));
  expect(opened?.status()).toBe(404);
  expect(await opened?.text()).toBe(NOT_FOUND.body);
  await context.close();
});

test("a client that sends no fetch metadata is refused with its own code, the same for any course and with or without a session; one that names another site gets the plain 404", async ({
  page,
  request,
}) => {
  const old = { status: 403, body: '{"error":"no_fetch_metadata"}', cache: "private, no-store" };
  const plain = async (context: typeof request, url: string, headers?: Record<string, string>) => {
    const response = await context.get(url, { headers });
    return {
      status: response.status(),
      body: await response.text(),
      cache: response.headers()["cache-control"],
    };
  };
  // No session at all.
  for (const url of [testsUrl(2), testsUrl(2, "w99-none"), testsUrl("x", "not an id", "")]) {
    expect(await plain(request, url), url).toEqual(old);
  }
  // The learner's own session, from a client that is not a supported browser.
  await learner(page, "old-browser");
  for (const url of [testsUrl(2), testsUrl(1), testsUrl(2, "w99-none")]) {
    expect(await plain(page.request, url), url).toEqual(old);
  }
  // With the session, and headers that name another site or a navigation: the plain 404.
  const elsewhere: Record<string, string>[] = [
    { "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors" },
    { "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors" },
    { "sec-fetch-site": "none", "sec-fetch-mode": "navigate" },
    { "sec-fetch-site": "same-origin", "sec-fetch-mode": "navigate" },
  ];
  for (const headers of elsewhere) {
    expect(await plain(page.request, testsUrl(2), headers), JSON.stringify(headers)).toEqual({
      status: 404,
      body: NOT_FOUND.body,
      cache: "private, no-store",
    });
  }
  await page.goto(lessonPath(2));
  expect((await ask(page, testsUrl(2))).status).toBe(200);
});

test("the 121st request for tests in a minute is refused, with the instant to try again", async ({
  page,
}) => {
  await learner(page, "flood");
  // Lesson 1 has no exercise, so the page itself asks for no tests (lesson 2's editor asks
  // once when it starts, plan item L1): every request counted here is the test's own.
  await page.goto(lessonPath(1));
  // 241 requests: the limit is 120 a minute and the clock is real, so a minute may turn
  // over while they are sent; of two minutes, one must then hold at least 121.
  const statuses = await page.evaluate(async (url) => {
    const all: { status: number; body: string; cache: string | null }[] = [];
    for (let batch = 0; batch < 241; batch += 20) {
      const size = Math.min(20, 241 - batch);
      const answers = await Promise.all(Array.from({ length: size }, () => fetch(url)));
      for (const answer of answers) {
        all.push({
          status: answer.status,
          body: await answer.text(),
          cache: answer.headers.get("cache-control"),
        });
      }
    }
    return all;
  }, testsUrl(2));
  const served = statuses.filter(({ status }) => status === 200);
  const limited = statuses.filter(({ status }) => status === 429);
  expect(served.length + limited.length).toBe(241);
  expect(served.length).toBeGreaterThanOrEqual(120);
  expect(served.length).toBeLessThanOrEqual(240);
  expect(limited.length).toBeGreaterThanOrEqual(1);
  // The first 120 are always served, whichever minute they fall in.
  expect(statuses.slice(0, 120).every(({ status }) => status === 200)).toBe(true);
  const refusal = JSON.parse(limited[0]!.body) as { error: string; retryAt: string };
  expect(refusal.error).toBe("rate_limited");
  expect(new Date(refusal.retryAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
  expect(limited[0]!.cache).toBe("private, no-store");
  expect(limited[0]!.body).not.toContain("assert");
});

test("the code route saves what the learner's browser sends, refuses a stale save with the newer code, and refuses a request that is not the site's own", async ({
  page,
}) => {
  // Every write carries the page's user tag (issue #166).
  const user = await userTagOf(await learner(page, "code"));
  const save = (url: string, body: object) => ask(page, url, { user, ...body });
  await page.goto(lessonPath(2));
  const stored = '</textarea><script>alert("x")</script>\nprint("привет \u{1F600}")\n';
  expect(await save(codeUrl(2), { code: stored, baseVersion: 0 })).toEqual({
    status: 200,
    body: '{"version":1}',
    cache: "private, no-store",
    cors: null,
  });
  expect((await save(codeUrl(2), { code: "x = 2", baseVersion: 1 })).body).toBe('{"version":2}');
  const stale = await save(codeUrl(2), { code: "x = old", baseVersion: 1 });
  expect(stale.status).toBe(409);
  expect(JSON.parse(stale.body)).toEqual({ error: "conflict", version: 2, code: "x = 2" });

  const refused: [string, unknown, number, string][] = [
    [codeUrl(2), { code: "x", baseVersion: 2, contentHash: "0123456789abcdef" }, 400, "invalid"],
    [codeUrl(2), { baseVersion: 2 }, 400, "invalid"],
    [codeUrl(2), { code: "x".repeat(50_001), baseVersion: 2 }, 413, "too_large"],
    [codeUrl(2), { code: "a\u0000b", baseVersion: 2 }, 400, "bad_characters"],
    [codeUrl(2), { code: "x".repeat(300_000), baseVersion: 2 }, 413, "too_large"],
    [codeUrl(1), { code: "x", baseVersion: 0 }, 400, "invalid"],
    [codeUrl(12), { code: "x", baseVersion: 0 }, 404, "not_found"],
    [codeUrl(2, "w99-none"), { code: "x", baseVersion: 0 }, 404, "not_found"],
  ];
  for (const [url, body, status, error] of refused) {
    const answer = await save(url, body as object);
    expect([answer.status, answer.body], `${url} ${error}`).toEqual([
      status,
      `{"error":"${error}"}`,
    ]);
    expect(answer.cache).toBe("private, no-store");
  }

  // The learner's session without the browser's Origin, and with another site's.
  const foreign: Record<string, string>[] = [{}, { origin: "https://evil.example.test" }];
  for (const headers of foreign) {
    const response = await page.request.post(codeUrl(2), {
      data: { code: "forged", baseVersion: 2 },
      headers,
    });
    expect(response.status()).toBe(403);
    expect(await response.text()).toBe('{"error":"forbidden_origin"}');
  }
  // A form post, as another site's page could send without a preflight.
  const form = await page.request.post(codeUrl(2), {
    form: { code: "forged", baseVersion: "2" },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(form.status()).toBe(415);
  // Nothing of that was stored: the next save from the browser still follows version 2.
  expect((await save(codeUrl(2), { code: "x = 3", baseVersion: 2 })).body).toBe('{"version":3}');
});
