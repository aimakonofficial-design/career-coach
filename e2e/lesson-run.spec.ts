import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { WAIT_MS } from "../src/runner/lesson-sync";
import { withTestDatabase } from "./database";
import { grant, signIn, testEmail, userTagOf } from "./helpers";

// Plan for Phase 2, item L1 (sections 7.1, 7.2 and 8): the lesson's editor, Run, console,
// verdict and completion, on Course 1 as it is, on a desktop and on a phone.
const course = "w01-python-that-runs-unattended";
const lessonPath = (n: number, locale = "en") => `/${locale}/courses/${course}/lessons/${n}`;

/** Course 1's lessons as written, for a lesson's starter. */
const screens = JSON.parse(
  readFileSync(path.resolve(__dirname, `../content/courses/${course}/screens.en.json`), "utf8"),
) as { exercise: { starter: string } | null }[];

const editor = (page: Page) => page.getByRole("textbox", { name: "Your code" });
const runButton = (page: Page) => page.getByRole("button", { name: "Run", exact: true });
const verdict = (page: Page) => page.locator("[data-verdict]");
const consoleBox = (page: Page) => page.getByTestId("console");

async function signedIn(page: Page, name: string) {
  const email = testEmail(`run-${name}`);
  await signIn(page, email);
  await expect(page.getByTestId("signed-in-as")).toBeVisible();
  await grant(email, { track: "frontier" });
  return email;
}

/** Types the code and presses Run, then waits until that run has ended. */
async function run(page: Page, code: string | null) {
  // Hydrated first: a fill during hydration can land in front of the code (CI run 48456535879).
  await expect(runButton(page)).toBeEnabled();
  if (code !== null) await editor(page).fill(code);
  const before = Number(await consoleBox(page).getAttribute("data-runs"));
  await runButton(page).click();
  await expect(consoleBox(page)).toHaveAttribute("data-runs", String(before + 1), {
    timeout: 90_000,
  });
  // Nothing is hovered when buttons are compared by their colour.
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

/** A report to the run route: a POST to the lesson's `/run` (not the code route's save). */
const isReport = (request: { method(): string; url(): string }) =>
  request.method() === "POST" && new URL(request.url()).pathname.endsWith("/run");

async function progressRow(email: string, n: number) {
  return withTestDatabase(async (client) => {
    const { rows } = await client.query<{
      status: string;
      attempts: number;
      last_code: string | null;
      last_run: { passed: boolean; total: number | null; failedCheck: number | null } | null;
      first_run_at: Date | null;
      completed_at: Date | null;
    }>(
      `SELECT p.status, p.attempts, p.last_code, p.last_run, p.first_run_at, p.completed_at
       FROM lesson_progress p JOIN users u ON u.id = p.user_id
       WHERE u.email = $1 AND p.course_id = $2 AND p.screen_index = $3`,
      [email, course, n],
    );
    return rows[0] ?? null;
  });
}

const UNANSWERED =
  "Your result is not saved: the site did not answer. Wait a moment, then press Run again.";
const CODE_UNSAVED =
  "Your code is not saved yet: the site did not answer. Keep this page open and press Run again to save it.";
const CODE_UNREACHED =
  "Your code is not saved yet: the site could not be reached. Keep this page open and press Run again to save it.";
const WRONG = "def countdown(n):\n    while n >= 0:\n        yield n\n        n -= 1\n";
const RIGHT = "def countdown(n):\n    while n > 0:\n        yield n\n        n -= 1\n";

test("lesson 2: Run is the one filled button; a wrong submission names its check, a pass completes the lesson and Next becomes the filled button", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const email = await signedIn(page, `pass-${testInfo.project.name}`);
  await page.goto(lessonPath(2));
  await expect(verdict(page)).toHaveText("Nothing has run yet. Press Run to check your code.");
  await expect.poll(() => filled(page)).toEqual(["Run"]);

  await run(page, WRONG);
  await expect(verdict(page)).toHaveText("✗ Check 1 of 5 failed");
  const box = consoleBox(page);
  await expect(box).toContainText("assert list(countdown(5)) == [5, 4, 3, 2, 1]");
  await expect(box).toContainText("expected[5, 4, 3, 2, 1]");
  await expect(box).toContainText("got[5, 4, 3, 2, 1, 0]");
  await expect(box).toContainText("Stopped at the first failing check; 4 not run");
  // No hint, "Explain" or "Review" control (section 7.6), and still one filled button: Run.
  await expect(page.getByRole("button", { name: /explain|review|hint/i })).toHaveCount(0);
  await expect.poll(() => filled(page)).toEqual(["Run"]);

  // The retry is an edit of the wrong line.
  await run(page, RIGHT);
  await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed");
  // A passing run shows no test source.
  await expect(box).not.toContainText("assert");
  await expect(
    page.getByText("✓ Lesson 2 done. That is 1 of 11 lessons in this course."),
  ).toBeVisible();
  await expect.poll(() => filled(page)).toEqual(["Next"]);
  await expect.poll(async () => (await progressRow(email, 2))?.attempts).toBe(2);
  expect(await progressRow(email, 2)).toMatchObject({ status: "completed" });

  // Reopened, the lesson is done: Next is the filled button and Run the outline.
  await page.reload();
  await expect.poll(() => filled(page)).toEqual(["Next"]);
  // A lesson without an exercise: Next from the start.
  for (const n of [1, 11]) {
    await page.goto(lessonPath(n));
    await expect(runButton(page)).toHaveCount(0);
    await expect.poll(() => filled(page)).toEqual([n === 1 ? "Next" : "Back to course"]);
  }
});

test("each of the nine untouched starters shows a line naming what failed and why", async ({
  page,
}, testInfo) => {
  test.setTimeout(300_000);
  await signedIn(page, `starters-${testInfo.project.name}`);
  const seen: Record<number, string[]> = {};
  for (let n = 2; n <= 10; n += 1) {
    await page.goto(lessonPath(n));
    await run(page, null);
    await expect(verdict(page)).toHaveText(/^✗ /);
    seen[n] = (await consoleBox(page).locator("p").allInnerTexts()).filter(Boolean);
    // The verdict, then at least the statement or the error: what failed, and why.
    expect(seen[n]!.length, `lesson ${n}: ${seen[n]!.join(" | ")}`).toBeGreaterThanOrEqual(2);
  }
  // Each starter's lines, pinned (qa and the reviewer on #131): what failed, and why.
  expect(seen).toEqual({
    2: [
      "✗ Check 1 of 5 stopped with an error",
      "assert list(countdown(5)) == [5, 4, 3, 2, 1]",
      "TypeError: 'NoneType' object is not iterable",
    ],
    3: [
      "✗ Check 1 of 5 stopped with an error",
      "assert list(evens(countdown(10))) == [10, 8, 6, 4, 2]",
      "TypeError: 'NoneType' object is not iterable",
    ],
    4: [
      "✗ Check 1 of 4 stopped with an error",
      "assert list(nonempty(['  a ', '', '  ', 'b\\n'])) == ['a', 'b']",
      "TypeError: 'NoneType' object is not iterable",
    ],
    5: [
      "✗ Check 1 of 5 failed",
      "assert first_k_evens(3) == [2, 4, 6]",
      "expected\n[2, 4, 6]",
      "got\nNone",
      "Stopped at the first failing check; 4 not run",
    ],
    6: [
      "✗ Check 1 of 5 failed",
      "assert 'token_lists' in hints and 'min_len' in hints and 'return' in hints, 'annotate both parameters and the return type'",
      "annotate both parameters and the return type",
      "Stopped at the first failing check; 4 not run",
    ],
    7: [
      "✗ Check 2 of 6 failed",
      "assert 'assert' in src1 and 'assert' in src2, 'each test needs an assert'",
      "each test needs an assert",
      "Stopped at the first failing check; 4 not run",
    ],
    8: [
      "✗ The checks could not start",
      "a = build_parser().parse_args(['--db', 'x.db'])",
      "SystemExit: 2",
      "0 of 3 checks ran",
    ],
    9: [
      "✗ Check 1 of 7 failed",
      "assert with_retries(lambda: 7) == 7",
      "expected\n7",
      "got\nNone",
      "Stopped at the first failing check; 6 not run",
    ],
    10: [
      "✗ Check 1 of 4 failed",
      "assert todo_items([(1,'a'),(2,'b'),(4,'d')], {1,2}) == [(4,'d')]",
      "expected\n[(4, 'd')]",
      "got\nNone",
      "Stopped at the first failing check; 3 not run",
    ],
  });

  // Lesson 7, the learner's own test function failing: stopped with an error, in their code.
  await page.goto(lessonPath(7));
  const own = [
    "def evens(numbers):\n    return [x for x in numbers if x % 2 == 0]\n",
    "def test_evens_keeps_even_drops_odd():\n    assert list(evens([1, 2])) == [1]\n",
    "def test_evens_empty():\n    assert list(evens([])) == []\n",
  ].join("\n");
  await run(page, own);
  const lines = (await consoleBox(page).locator("p").allInnerTexts()).filter(Boolean);
  expect(lines.slice(0, 3)).toEqual([
    "✗ Check 4 of 6 stopped with an error",
    "test_evens_keeps_even_drops_odd()",
    "AssertionError",
  ]);
  expect(lines[3]).toBe("Line 5 of your code");
});

test("reading the keyboard stops the program with advice, both when the code is loaded and in a check (issue #106)", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await signedIn(page, `input-${testInfo.project.name}`);
  await page.goto(lessonPath(2));
  const advice = /Put the value in a variable instead/;
  await run(page, 'name = input("Name? ")\n');
  await expect(verdict(page)).toHaveText("✗ Your code has an error on line 1");
  await expect(consoleBox(page)).toContainText("NoInput: [Errno 29] I/O error");
  await expect(consoleBox(page)).toContainText(advice);
  await expect(consoleBox(page)).toContainText("No checks ran");

  await run(page, "def countdown(n):\n    input()\n    yield n\n");
  await expect(verdict(page)).toHaveText("✗ Check 1 of 5 stopped with an error");
  await expect(consoleBox(page)).toContainText("NoInput: [Errno 29] I/O error");
  await expect(consoleBox(page)).toContainText(advice);
});

test("what a run says is text: printed output, an exception's message and an assertion's message holding markup and an ICU pattern are shown as written (journey 7, its run-output half)", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await signedIn(page, `xss-${testInfo.project.name}`);
  await page.goto(lessonPath(3));
  // Printed output, an exception's message when the code is loaded and an assertion's
  // message from the learner's code in a check, each holding markup and an ICU pattern,
  // are shown as written, and neither is parsed. (Stored code, its half, comes with saving.)
  const evil = '<img src=x onerror="window.__l1 = 3"> {x, plural, one {a} other {b}}';
  const literal = `EVIL = '${evil}'\n`;
  await run(page, `${literal}print(EVIL)\nraise ValueError(EVIL)\n`);
  await expect(verdict(page)).toHaveText("✗ Your code has an error on line 3");
  await expect(consoleBox(page).locator('[role="log"]')).toHaveText(evil);
  await expect(consoleBox(page)).toContainText(`ValueError: ${evil}`);
  await page.goto(lessonPath(2));
  await run(page, `${literal}def countdown(n):\n    assert False, EVIL\n    yield n\n`);
  await expect(verdict(page)).toHaveText("✗ Check 1 of 5 stopped with an error");
  await expect(consoleBox(page)).toContainText(`AssertionError: ${evil}`);
  await expect(consoleBox(page).locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => (window as { __l1?: number }).__l1)).toBeUndefined();
});

test.describe("an unsupported browser gets the notice and no Run", () => {
  const notice =
    "This browser is too old for the exercises. Update it, or open the site in a current Chrome, Edge, Firefox or Safari.";

  test("without WebAssembly", async ({ page }, testInfo) => {
    await signedIn(page, `nowasm-${testInfo.project.name}`);
    await page.addInitScript(() => {
      delete (window as { WebAssembly?: unknown }).WebAssembly;
    });
    await page.goto(lessonPath(2));
    await expect(page.getByText(notice)).toBeVisible();
    await expect(runButton(page)).toHaveCount(0);
    await expect(editor(page)).toBeVisible();
    // With Run withdrawn, Next is the one filled button (plan 8).
    await expect.poll(() => filled(page)).toEqual(["Next"]);
    // Esc still leaves the editor, with no Run to move to (plan item L2a).
    await editor(page).click();
    await page.keyboard.press("Escape");
    await expect(editor(page)).not.toBeFocused();
  });

  test("when the tests route answers that the browser sent no fetch metadata", async ({
    page,
  }, testInfo) => {
    await signedIn(page, `nometa-${testInfo.project.name}`);
    const refused: number[] = [];
    // The real route's answer to the request without its Sec-Fetch headers, as an older
    // browser sends it.
    await page.route("**/lessons/2/tests?*", async (route) => {
      const headers = await route.request().allHeaders();
      for (const name of Object.keys(headers))
        if (name.startsWith("sec-fetch-")) delete headers[name];
      const response = await route.fetch({ headers });
      refused.push(response.status());
      await route.fulfill({ response });
    });
    await page.goto(lessonPath(2));
    await expect(page.getByText(notice)).toBeVisible();
    await expect(runButton(page)).toHaveCount(0);
    expect(refused).toEqual([403]);
    await expect.poll(() => filled(page)).toEqual(["Next"]);
  });
});

test("a run stopped at 10 seconds keeps what it printed with the sentence, and Run works again (plan 7.2)", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await signedIn(page, `stopped-${testInfo.project.name}`);
  await page.goto(lessonPath(2));
  await run(page, 'print("a")\nwhile True:\n    pass\n');
  await expect(verdict(page)).toHaveText(
    "Your code ran longer than 10 seconds and was stopped. Look for a loop that never ends or a long wait.",
  );
  await expect(consoleBox(page).locator('[role="log"]')).toHaveText("a");
  await run(page, RIGHT);
  await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed");
});

test.describe("a pass whose report does not reach the server is not shown as recorded (qa on #131)", () => {
  const unreached =
    "Your result was not saved because the site could not be reached. Check your connection, then press Run again.";
  // "offline" queues the pass now (plan 4.4, L3b-2b-2): its own journey below. The body is
  // kept as it was for "report-aborted", which must pass unchanged.
  for (const how of ["report-aborted"] as ("offline" | "report-aborted")[]) {
    test(`${how}: the ✓ stays the browser's, Run is free again and says what to do; back online, Run records the pass`, async ({
      page,
      context,
    }, testInfo) => {
      test.setTimeout(180_000);
      const email = await signedIn(page, `unreached-${how}-${testInfo.project.name}`);
      await page.goto(lessonPath(2));
      // A first Run loads Python and the tests; the spare worker loads before going offline.
      await run(page, WRONG);
      await expect(verdict(page)).toHaveText("✗ Check 1 of 5 failed");
      await page.waitForLoadState("networkidle");
      if (how === "offline") await context.setOffline(true);
      else
        await page.route("**/*", (route) =>
          isReport(route.request()) ? route.abort() : route.fallback(),
        );
      await run(page, RIGHT);
      await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed");
      // Offline the code's save fails too, and says so; with only the report aborted, the
      // code is saved and only the result's sentence shows.
      await expect(page.locator("[data-notes] p")).toHaveText(
        how === "offline" ? [CODE_UNREACHED, unreached] : [unreached],
      );
      await expect(runButton(page)).not.toHaveAttribute("aria-disabled", "true");
      await expect(runButton(page)).toBeEnabled();
      await expect.poll(() => filled(page)).toEqual(["Run"]);
      await expect(page.getByText(/Lesson 2 done/)).toHaveCount(0);
      expect((await progressRow(email, 2))?.status).not.toBe("completed");

      if (how === "offline") await context.setOffline(false);
      else await page.unrouteAll();
      await run(page, null);
      await expect(
        page.getByText("✓ Lesson 2 done. That is 1 of 11 lessons in this course."),
      ).toBeVisible();
      await expect.poll(() => filled(page)).toEqual(["Next"]);
      await expect.poll(async () => (await progressRow(email, 2))?.status).toBe("completed");
    });
  }
});

test("offline (L3b-2b-2): a pass is kept on this device with its card, Run stays filled and nothing is recorded; back online, without a Run, it is recorded once and Next fills", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(180_000);
  const email = await signedIn(page, `queued-offline-${testInfo.project.name}`);
  await page.goto(lessonPath(2));
  // A first Run loads Python and the tests; the spare worker loads before going offline.
  await run(page, WRONG);
  await expect(verdict(page)).toHaveText("✗ Check 1 of 5 failed");
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await run(page, RIGHT);
  // 1. The browser's verdict, and Run free again.
  await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed");
  await expect(runButton(page)).toBeEnabled();
  // 2. The card in its device wording, not the ordinary one, no "could not be reached" note,
  // and the offline line under the editor.
  await expect(
    page.getByText(
      "✓ Lesson 2 done. It is recorded on this device and will be added to your progress once the site can be reached.",
    ),
  ).toBeVisible();
  await expect(page.getByText(/That is \d+ of \d+ lessons/)).toHaveCount(0);
  await expect(page.locator("[data-notes]")).not.toContainText("could not be reached");
  await expect(
    page.getByText(
      "You are offline. Your code is kept on this device and will be saved to your account when you are back online.",
    ),
  ).toBeVisible();
  // 3. Run stays the filled button: Next waits for the server (#131).
  await expect.poll(() => filled(page)).toEqual(["Run"]);
  // 4. Nothing recorded.
  expect((await progressRow(email, 2))?.status).not.toBe("completed");
  // 5. One status region.
  await expect(page.locator('[role="status"]')).toHaveCount(1);
  // 6. Back online, with no Run: recorded once, the ordinary card, Next filled.
  await context.setOffline(false);
  await expect(
    page.getByText("✓ Lesson 2 done. That is 1 of 11 lessons in this course."),
  ).toBeVisible();
  await expect.poll(() => filled(page)).toEqual(["Next"]);
  await expect.poll(async () => (await progressRow(email, 2))?.status).toBe("completed");
  await expect.poll(async () => (await progressRow(email, 2))?.last_code).toBe(RIGHT);
  expect((await progressRow(email, 2))?.attempts).toBe(2);
});

test("one status region: a Run that passes is announced once, with no idle sentence while it runs (plan 9)", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await signedIn(page, `status-${testInfo.project.name}`);
  await page.goto(lessonPath(2));
  await expect(page.locator('[role="status"]')).toHaveCount(1);
  // Every text the status region takes, in order, from before the press to the end.
  await page.evaluate(() => {
    const region = document.querySelector('[role="status"]')!;
    const seen: string[] = [];
    (window as { __seen?: string[] }).__seen = seen;
    new MutationObserver(() => {
      const text = region.textContent ?? "";
      if (seen.at(-1) !== text) seen.push(text);
    }).observe(region, { subtree: true, childList: true, characterData: true });
  });
  await run(page, RIGHT);
  await expect(
    page.getByText("✓ Lesson 2 done. That is 1 of 11 lessons in this course."),
  ).toBeVisible();
  const seen = await page.evaluate(() => (window as { __seen?: string[] }).__seen ?? []);
  expect(seen.length).toBeGreaterThan(1);
  expect(seen.at(-1)).toBe("✓ 5 of 5 checks passed");
  // Before the verdict only "Running…" or the loading line, never "Nothing has run yet".
  for (const text of seen.slice(0, -1)) expect(text).toMatch(/^(Running…|Loading Python)/);
  expect(seen.filter((text) => /^[✓✗]/.test(text))).toHaveLength(1);
  // The done card is not a second status region.
  await expect(page.locator('[role="status"]')).toHaveCount(1);
});

test.describe("the verdict is the browser's and immediate; Next and the done card wait for the server (review of #131)", () => {
  /** Holds every report for `ms` before letting it through. */
  const slowActions = (page: Page, ms: number) =>
    page.route("**/*", async (route) => {
      if (!isReport(route.request())) return route.fallback();
      await new Promise((resolve) => setTimeout(resolve, ms));
      await route.fallback();
    });

  test("a report whose answer is held past 8 seconds after the server has it: aborted, the not-saved sentence, counted once; the next Run is recorded too (the architect's ruling of 2026-12-02)", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = await signedIn(page, `held-${testInfo.project.name}`);
    await page.goto(lessonPath(3));
    await run(page, "x = 1\n"); // Python and the tests are loaded; attempts 1
    await expect.poll(async () => (await progressRow(email, 3))?.attempts).toBe(1);
    let held = 0;
    await page.route("**/*", async (route) => {
      if (!isReport(route.request())) return route.fallback();
      held += 1;
      // The server gets the report and answers; the browser gets nothing for 10 seconds.
      const response = await route.fetch();
      await new Promise((resolve) => setTimeout(resolve, 10_000));
      await route.fulfill({ response }).catch(() => undefined);
    });
    const pressed = Date.now();
    await run(page, "x = 1\n");
    await expect(verdict(page)).toHaveText(/^✗ /);
    await expect(runButton(page)).toBeEnabled();
    expect(Date.now() - pressed).toBeLessThan(8_000);
    await expect(page.locator("[data-notes]")).toHaveText(UNANSWERED, { timeout: 12_000 });
    expect(held).toBe(1);
    // The server had it: counted once, and never resent.
    expect((await progressRow(email, 3))?.attempts).toBe(2);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await run(page, null);
    await expect(page.locator("[data-notes]")).toHaveText("");
    await expect.poll(async () => (await progressRow(email, 3))?.attempts).toBe(3);
  });

  test("a second Run after a hung report is sent within 1 second and recorded (the architect's ruling of 2026-12-02)", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = await signedIn(page, `hung-${testInfo.project.name}`);
    await page.goto(lessonPath(2));
    await run(page, WRONG); // Python and the tests are loaded; attempts 1
    await expect.poll(async () => (await progressRow(email, 2))?.attempts).toBe(1);
    // The next report hangs: never let through, never answered.
    let hung = 0;
    await page.route("**/*", (route) => {
      if (!isReport(route.request()) || hung > 0) return route.fallback();
      hung += 1;
      return undefined;
    });
    await run(page, RIGHT);
    await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed");
    await expect(page.locator("[data-notes]")).toHaveText(UNANSWERED, { timeout: 12_000 });
    await expect.poll(() => filled(page)).toEqual(["Run"]);
    // A second Run: its report leaves at once, and is recorded.
    const sent = page.waitForRequest(isReport);
    const pressed = Date.now();
    await runButton(page).click();
    await sent;
    expect(Date.now() - pressed).toBeLessThan(1_000);
    await expect(
      page.getByText("✓ Lesson 2 done. That is 1 of 11 lessons in this course."),
    ).toBeVisible();
    await expect.poll(() => filled(page)).toEqual(["Next"]);
    expect(await progressRow(email, 2)).toMatchObject({ status: "completed", attempts: 2 });
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("two reports in flight: a recorded pass keeps Next filled after a later fail, and only the latest Run's done card and notes are shown (qa on #131)", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = await signedIn(page, `race-${testInfo.project.name}`);
    await page.goto(lessonPath(2));
    await run(page, WRONG); // Python and the tests are loaded; attempts 1
    /** Reports in order: `plan(k)` says what happens to the k-th (from 1). */
    const actions = async (plan: (k: number) => { wait: number; abort?: boolean }) => {
      let k = 0;
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await page.route("**/*", async (route) => {
        if (!isReport(route.request())) return route.fallback();
        const { wait, abort } = plan(++k);
        await new Promise((resolve) => setTimeout(resolve, wait));
        return abort ? route.abort() : route.fallback();
      });
    };
    // A pass whose report is held 5 seconds, then a fail straight after.
    await actions((k) => ({ wait: k === 1 ? 5_000 : 0 }));
    await run(page, RIGHT);
    await run(page, WRONG);
    await expect(verdict(page)).toHaveText("✗ Check 1 of 5 failed");
    await expect
      .poll(async () => (await progressRow(email, 2))?.attempts, { timeout: 20_000 })
      .toBe(3);
    // The pass was recorded: Next is filled, and the later fail does not undo it; the done
    // card belongs to the pass's Run, not to the ✗ on screen.
    await expect.poll(() => filled(page)).toEqual(["Next"]);
    await expect(page.getByText(/Lesson 2 done/)).toHaveCount(0);
    await expect(verdict(page)).toHaveText("✗ Check 1 of 5 failed");

    // A report that fails after the next Run has started: its note is not shown under the
    // next Run's verdict (every text the notes region takes is recorded).
    await page.evaluate(() => {
      const region = document.querySelector("[data-notes]")!;
      const seen: string[] = [];
      (window as { __notes?: string[] }).__notes = seen;
      new MutationObserver(() => seen.push(region.textContent ?? "")).observe(region, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    });
    await actions((k) => (k === 1 ? { wait: 3_000, abort: true } : { wait: 3_000 }));
    await run(page, RIGHT);
    await run(page, WRONG);
    await expect
      .poll(async () => (await progressRow(email, 2))?.attempts, { timeout: 20_000 })
      .toBe(4);
    await expect(verdict(page)).toHaveText("✗ Check 1 of 5 failed");
    const notes = await page.evaluate(() => (window as { __notes?: string[] }).__notes ?? []);
    expect(notes.filter((text) => text !== "")).toEqual([]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("a failed check: its lines at once, while the report is still on its way", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = await signedIn(page, `slow-fail-${testInfo.project.name}`);
    await page.goto(lessonPath(2));
    await run(page, RIGHT.replace("n > 0", "n > 1")); // loads Python; check 1 fails
    await slowActions(page, 6_000);
    const pressed = Date.now();
    await run(page, WRONG);
    await expect(verdict(page)).toHaveText("✗ Check 1 of 5 failed");
    await expect(consoleBox(page)).toContainText("got[5, 4, 3, 2, 1, 0]");
    await expect(runButton(page)).toBeEnabled();
    expect(Date.now() - pressed).toBeLessThan(6_000);
    // Both Runs are counted once the delayed report arrives.
    await expect
      .poll(async () => (await progressRow(email, 2))?.attempts, { timeout: 20_000 })
      .toBe(2);
    await expect(page.locator("[data-notes]")).toHaveText("");
  });
});

test.describe("part 3a of L1: what is reported, saving with every Run, and the smaller items", () => {
  test("a syntax error, a failing check, then the solution: three attempts, the first a fail with no total; no code or error text in any report (the architect's ruling of 2026-12-02)", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = await signedIn(page, `null-total-${testInfo.project.name}`);
    await page.goto(lessonPath(2));
    const reports: string[] = [];
    page.on("request", (request) => {
      if (isReport(request)) reports.push(request.postData() ?? "");
    });
    await run(page, "def countdown(n)\n    yield n\n");
    await expect(verdict(page)).toHaveText("✗ Your code has an error on line 1");
    await expect.poll(async () => (await progressRow(email, 2))?.attempts).toBe(1);
    expect(await progressRow(email, 2)).toMatchObject({
      status: "started",
      last_run: { passed: false, total: null, failedCheck: null },
    });
    // With the page's user tag (issue #166), and nothing else.
    const user = await userTagOf(email);
    expect(JSON.parse(reports[0]!)).toEqual({
      passed: false,
      total: null,
      failedCheck: null,
      user,
    });
    await run(page, WRONG);
    await run(page, RIGHT);
    await expect.poll(async () => (await progressRow(email, 2))?.status).toBe("completed");
    const row = (await progressRow(email, 2))!;
    expect(row.attempts).toBe(3);
    expect(row.first_run_at!.getTime()).toBeLessThanOrEqual(row.completed_at!.getTime());
    expect(reports).toHaveLength(3);
    // Each report is exactly the three fields, of their types, and the page's user tag:
    // nothing of the code or errors.
    for (const sent of reports) {
      const body = JSON.parse(sent) as Record<string, unknown>;
      expect(Object.keys(body).sort()).toEqual(["failedCheck", "passed", "total", "user"]);
      expect(body.user).toBe(user);
      expect(typeof body.passed).toBe("boolean");
      expect(body.total === null || Number.isInteger(body.total)).toBe(true);
      expect(body.failedCheck === null || Number.isInteger(body.failedCheck)).toBe(true);
    }
  });

  test("stored code is text: a closing textarea tag and a script are saved with the Run and come back as typed, and the page is never cached (journey 7, its stored-code half)", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = await signedIn(page, `stored-${testInfo.project.name}`);
    const code =
      '</textarea><script>window.__l1 = 1</script><img src=x onerror="window.__l1 = 2">\n';
    await page.goto(lessonPath(3));
    const saved = page.waitForResponse(
      (response) => response.url().endsWith("/code") && response.request().method() === "POST",
    );
    await run(page, code);
    expect((await saved).status()).toBe(200);
    expect((await progressRow(email, 3))?.last_code).toBe(code);
    const lesson = await page.reload();
    await expect(editor(page)).toHaveValue(code);
    await expect(page.locator("textarea")).toHaveCount(1);
    expect(await page.evaluate(() => (window as { __l1?: number }).__l1)).toBeUndefined();
    expect(lesson!.headers()["cache-control"]).toMatch(/no-store/);
    expect(lesson!.headers()["cache-control"]).not.toMatch(/public|s-maxage/);
  });

  test("a save still on its way when the next Run starts: the next waits for it and is made from the version it answered, so neither is refused", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = await signedIn(page, `saves-${testInfo.project.name}`);
    await page.goto(lessonPath(2));
    await run(page, "x = 0\n"); // Python and the tests are loaded; saved as version 1
    await expect.poll(async () => (await progressRow(email, 2))?.last_code).toBe("x = 0\n");
    // The next save's answer is held until 4 seconds after it was sent, however long the
    // forward to the server took (issue #209), and must still reach the page inside its bound:
    // past it, the page re-sends, which is the journey below, not this one.
    const sent: { at: number; baseVersion: number }[] = [];
    let first = true;
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (request.method() !== "POST" || !request.url().endsWith("/code")) return route.fallback();
      const at = Date.now();
      sent.push({ at, ...(JSON.parse(request.postData() ?? "{}") as { baseVersion: number }) });
      const response = await route.fetch();
      if (first) {
        first = false;
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, at + 4_000 - Date.now())));
        // A second short of the bound: the page's clock started before the request got here.
        expect(
          Date.now() - at,
          `the held answer must reach the page inside its bound (${WAIT_MS} ms); the forward to the server was too slow`,
        ).toBeLessThan(WAIT_MS - 1_000);
      }
      await route.fulfill({ response });
    });
    const held = Date.now();
    await run(page, WRONG);
    await run(page, RIGHT); // while the first save's answer is still held
    await expect.poll(() => sent.length, { timeout: 20_000 }).toBe(2);
    expect(sent.map(({ baseVersion }) => baseVersion)).toEqual([1, 2]);
    expect(sent[1]!.at - held).toBeGreaterThanOrEqual(4_000);
    await expect.poll(async () => (await progressRow(email, 2))?.last_code).toBe(RIGHT);
    await expect(page.locator("[data-notes]")).not.toContainText("another device");
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("a save that hangs: after the bound the learner is told the code is not saved; the next Run's save goes out and is stored, and a reload shows the latest code", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = await signedIn(page, `save-hung-${testInfo.project.name}`);
    await page.goto(lessonPath(2));
    await run(page, "x = 0\n");
    await expect.poll(async () => (await progressRow(email, 2))?.last_code).toBe("x = 0\n");
    let hung = false;
    await page.route("**/*", (route) => {
      const request = route.request();
      if (request.method() !== "POST" || !request.url().endsWith("/code") || hung)
        return route.fallback();
      hung = true;
      return undefined; // never let through, never answered
    });
    await run(page, WRONG);
    await expect(page.locator("[data-notes]")).toContainText(CODE_UNSAVED, { timeout: 12_000 });
    const saved = page.waitForResponse(
      (response) => response.url().endsWith("/code") && response.request().method() === "POST",
    );
    await run(page, RIGHT);
    expect((await saved).status()).toBe(200);
    await expect.poll(async () => (await progressRow(email, 2))?.last_code).toBe(RIGHT);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.reload();
    await expect(editor(page)).toHaveValue(RIGHT);
  });

  test("a save the server stored but whose answer was withheld past the bound: three more edits, each Run's save is stored with no false conflict, and a reload shows the last (qa on #135)", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = await signedIn(page, `save-stored-${testInfo.project.name}`);
    await page.goto(lessonPath(2));
    await run(page, "x = 0\n"); // saved as version 1
    await expect.poll(async () => (await progressRow(email, 2))?.last_code).toBe("x = 0\n");
    const statuses: number[] = [];
    let first = true;
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (request.method() !== "POST" || !request.url().endsWith("/code")) return route.fallback();
      const response = await route.fetch();
      statuses.push(response.status());
      if (first) {
        // The server has stored it; the page hears nothing for 10 seconds.
        first = false;
        await new Promise((resolve) => setTimeout(resolve, 10_000));
      }
      await route.fulfill({ response }).catch(() => undefined);
    });
    await run(page, WRONG);
    await expect(page.locator("[data-notes]")).toContainText(CODE_UNSAVED, { timeout: 12_000 });
    await expect.poll(async () => (await progressRow(email, 2))?.last_code).toBe(WRONG);
    // qa's sequence: the learner edits and runs three more times. The first save from the old
    // version meets the code the page itself sent, takes its version and is sent once more;
    // the next two are plain saves. Each is stored, and nothing is called a conflict.
    const edits = ["x = 1\n", "x = 2\n", RIGHT];
    for (const code of edits) {
      await run(page, code);
      await expect.poll(async () => (await progressRow(email, 2))?.last_code).toBe(code);
      await expect(page.locator("[data-notes]")).not.toContainText("another device");
    }
    expect(statuses).toEqual([200, 409, 200, 200, 200]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.reload();
    await expect(editor(page)).toHaveValue(RIGHT);
  });

  test("two saves without an answer, the first never sent and the second stored: the third Run's save takes the second's version, and nothing is refused", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = await signedIn(page, `save-two-${testInfo.project.name}`);
    await page.goto(lessonPath(2));
    await run(page, "x = 0\n");
    await expect.poll(async () => (await progressRow(email, 2))?.last_code).toBe("x = 0\n");
    let k = 0;
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (request.method() !== "POST" || !request.url().endsWith("/code")) return route.fallback();
      k += 1;
      if (k === 1) return undefined; // never sent, never answered
      if (k > 2) return route.fallback();
      const response = await route.fetch(); // stored; its answer withheld past the bound
      await new Promise((resolve) => setTimeout(resolve, 10_000));
      await route.fulfill({ response }).catch(() => undefined);
    });
    await run(page, "x = 1\n");
    await run(page, "x = 2\n");
    await expect.poll(() => k, { timeout: 20_000 }).toBe(2);
    await expect
      .poll(async () => (await progressRow(email, 2))?.last_code, { timeout: 20_000 })
      .toBe("x = 2\n");
    await expect(page.locator("[data-notes]")).toContainText(CODE_UNSAVED, { timeout: 12_000 });
    await run(page, RIGHT);
    await expect.poll(async () => (await progressRow(email, 2))?.last_code).toBe(RIGHT);
    await expect(page.locator("[data-notes]")).not.toContainText("another device");
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.reload();
    await expect(editor(page)).toHaveValue(RIGHT);
  });

  test("a save that fails on the network: the learner is told the code is not saved, and the report's own outcome is still shown", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    await signedIn(page, `save-failed-${testInfo.project.name}`);
    await page.route("**/*", (route) => {
      const request = route.request();
      return request.method() === "POST" && request.url().endsWith("/code")
        ? route.abort()
        : route.fallback();
    });
    await page.goto(lessonPath(2));
    await run(page, RIGHT);
    await expect(page.locator("[data-notes]")).toContainText(CODE_UNREACHED);
    await expect(
      page.getByText("✓ Lesson 2 done. That is 1 of 11 lessons in this course."),
    ).toBeVisible();
    await expect.poll(() => filled(page)).toEqual(["Next"]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("from a passed lesson, Next leads to the next lesson", async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await signedIn(page, `next-${testInfo.project.name}`);
    await page.goto(lessonPath(2));
    await run(page, RIGHT);
    await expect.poll(() => filled(page)).toEqual(["Next"]);
    await page.getByRole("link", { name: "Next", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${lessonPath(3)}$`));
    await expect(page.getByRole("heading", { level: 1 })).not.toHaveText(
      "Generators: one item at a time",
    );
    // Nothing carried over: lesson 3 is not done, so Run is the filled button, and the editor
    // holds lesson 3's own starter.
    await expect(editor(page)).toHaveValue(screens[2]!.exercise!.starter);
    await expect.poll(() => filled(page)).toEqual(["Run"]);
  });

  test("Run is disabled in the server's HTML, so a press before hydration cannot be lost; so is /dev/runner's 'Run the probe'", async ({
    page,
  }, testInfo) => {
    await signedIn(page, `hydration-${testInfo.project.name}`);
    // Disabled natively, or (a button that keeps the focus) with aria-disabled.
    const DISABLED = /\s(disabled(=""|\s|>)|aria-disabled="true")/;
    const button = (html: string, name: string) =>
      html.match(new RegExp(`<button[^>]*>${name}</button>`))?.[0] ?? "";
    const lesson = await (await page.request.get(lessonPath(2))).text();
    expect(button(lesson, "Run")).toMatch(DISABLED);
    const runner = await (await page.request.get("/en/dev/runner")).text();
    expect(button(runner, "Run the probe")).toMatch(DISABLED);
    // Hydrated, both are enabled.
    await page.goto(lessonPath(2));
    await expect(runButton(page)).toBeEnabled();
    await page.goto("/en/dev/runner");
    await expect(page.getByRole("button", { name: "Run the probe" })).toBeEnabled();
  });

  test("tests that cannot be fetched get their own sentence, and output that was cut says so", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    await signedIn(page, `fetch-cut-${testInfo.project.name}`);
    await page.route("**/lessons/2/tests?*", (route) => route.abort());
    await page.goto(lessonPath(2));
    await run(page, RIGHT);
    await expect(verdict(page)).toHaveText(
      "The checks for this lesson could not be loaded. Check your connection, then press Run again.",
    );
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await run(page, "for i in range(600):\n    print(i)\n");
    await expect(consoleBox(page)).toContainText(
      "… the rest was cut: only the first 500 lines or 64,000 characters are shown.",
    );
  });
});

test.describe("part 3b of L1: the remaining journeys and the visible fixes", () => {
  const token = (page: Page, name: string) =>
    page.evaluate((variable) => {
      const probe = document.createElement("div");
      probe.style.color = `var(${variable})`;
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    }, name);

  test("Python that cannot be loaded says so; once the network is back, Run loads it and runs", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    await signedIn(page, `blocked-${testInfo.project.name}`);
    await page.route("**/pyodide/**", (route) => route.abort());
    await page.goto(lessonPath(2));
    await run(page, RIGHT);
    await expect(verdict(page)).toHaveText(
      "Python could not be loaded. Check your connection and press Run again.",
    );
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await run(page, null);
    await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed");
  });

  test("the loading line is shown while Python loads for the first Run, and a later Run says only 'Running…'", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    await signedIn(page, `loading-${testInfo.project.name}`);
    // The interpreter's file arrives 4 seconds late, so the line can be seen.
    await page.route("**/pyodide/**/pyodide.asm.wasm", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 4_000));
      await route.fallback();
    });
    await page.goto(lessonPath(2));
    await expect(runButton(page)).toBeEnabled();
    await editor(page).fill(RIGHT);
    await runButton(page).click();
    await expect(verdict(page)).toContainText(
      "Loading Python… (the first time, about 6 MB is downloaded)",
    );
    await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed", { timeout: 90_000 });
    await page.unrouteAll({ behavior: "ignoreErrors" });
    // Every text the status takes during the next Run.
    await page.evaluate(() => {
      const region = document.querySelector('[role="status"]')!;
      const seen: string[] = [];
      (window as { __seen?: string[] }).__seen = seen;
      new MutationObserver(() => seen.push(region.textContent ?? "")).observe(region, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    });
    await run(page, null);
    const seen = await page.evaluate(() => (window as { __seen?: string[] }).__seen ?? []);
    expect(seen.filter((text) => text.startsWith("Loading Python"))).toEqual([]);
    expect(seen).toContain("Running…");
  });

  test("a report the server refuses shows the refusal's sentence, and the lesson is not shown as done", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    await signedIn(page, `refused-${testInfo.project.name}`);
    await page.route("**/*", (route) =>
      isReport(route.request())
        ? route.fulfill({
            status: 429,
            contentType: "application/json",
            body: JSON.stringify({ error: "rate_limited", retryAt: "2026-12-07T10:00:00.000Z" }),
          })
        : route.fallback(),
    );
    await page.goto(lessonPath(2));
    await run(page, RIGHT);
    await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed");
    await expect(page.locator("[data-notes]")).toHaveText(
      "Too many requests in a short time. Wait a minute, then try again.",
    );
    await expect(page.getByText(/Lesson 2 done/)).toHaveCount(0);
    await expect.poll(() => filled(page)).toEqual(["Run"]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("first save stored, second refused, both answers lost: the third Run's save takes the stored one's version and nothing is refused", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const email = await signedIn(page, `save-first-stored-${testInfo.project.name}`);
    await page.goto(lessonPath(2));
    await run(page, "x = 0\n");
    await expect.poll(async () => (await progressRow(email, 2))?.last_code).toBe("x = 0\n");
    const statuses: number[] = [];
    let k = 0;
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (request.method() !== "POST" || !request.url().endsWith("/code")) return route.fallback();
      k += 1;
      if (k > 2) return route.fallback();
      // Both reach the server (the first is stored, the second refused); neither answer
      // reaches the page before its bound.
      const response = await route.fetch();
      statuses.push(response.status());
      await new Promise((resolve) => setTimeout(resolve, 10_000));
      await route.fulfill({ response }).catch(() => undefined);
    });
    await run(page, "x = 1\n");
    await run(page, "x = 2\n");
    await expect.poll(() => statuses, { timeout: 30_000 }).toEqual([200, 409]);
    await expect(page.locator("[data-notes]")).toContainText(CODE_UNSAVED, { timeout: 12_000 });
    await run(page, RIGHT);
    await expect.poll(async () => (await progressRow(email, 2))?.last_code).toBe(RIGHT);
    await expect(page.locator("[data-notes]")).not.toContainText("another device");
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.reload();
    await expect(editor(page)).toHaveValue(RIGHT);
  });

  // qa's reproductions on #137: every unanswered save goes out from the same version, so
  // the one the server stores can be any of them, the oldest included.
  const unanswered = [
    { name: "the first of six", plan: ["stored", ...Array<string>(5).fill("offline")] },
    {
      name: "the second of seven",
      plan: ["offline", "stored", ...Array<string>(5).fill("offline")],
    },
  ];
  for (const { name, plan } of unanswered) {
    test(`saves without an answer, ${name} stored by the server: the next answered Runs are stored with no conflict (review of #137)`, async ({
      page,
    }, testInfo) => {
      test.setTimeout(180_000);
      const email = await signedIn(page, `save-unanswered-${plan.length}-${testInfo.project.name}`);
      await page.goto(lessonPath(2));
      await run(page, "# a\n");
      await expect.poll(async () => (await progressRow(email, 2))?.last_code).toBe("# a\n");
      let k = 0;
      await page.route("**/*", async (route) => {
        const request = route.request();
        if (request.method() !== "POST" || !request.url().endsWith("/code"))
          return route.fallback();
        k += 1;
        const what = plan[k - 1];
        if (what === undefined) return route.fallback();
        if (what === "offline") return route.abort();
        // Stored by the server; its answer never reaches the page.
        await route.fetch();
        await new Promise((resolve) => setTimeout(resolve, 10_000));
        await route.abort().catch(() => undefined);
      });
      const codes = plan.map((_, index) => `# p${index + 1}\n`);
      for (const code of codes) await run(page, code);
      const stored = codes[plan.indexOf("stored")];
      await expect.poll(async () => (await progressRow(email, 2))?.last_code).toBe(stored);
      await expect.poll(() => k, { timeout: 30_000 }).toBe(plan.length);
      await expect(page.locator("[data-notes]")).toContainText(CODE_UNREACHED, { timeout: 12_000 });
      await run(page, "# fin1\n");
      await run(page, "# fin2\n");
      await expect.poll(async () => (await progressRow(email, 2))?.last_code).toBe("# fin2\n");
      await expect(page.locator("[data-notes]")).not.toContainText("another device");
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await page.reload();
      await expect(editor(page)).toHaveValue("# fin2\n");
    });
  }

  test("error output is labelled, not told apart by colour alone; the tests-fetch sentence is in the console's colour for errors", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    await signedIn(page, `stderr-${testInfo.project.name}`);
    await page.goto(lessonPath(2));
    await run(page, 'import sys\nsys.stderr.write("oops\\n")\nprint("fine")\n');
    const log = consoleBox(page).locator('[role="log"]');
    await expect(log).toContainText("fine");
    await expect(log).toContainText("Error output:oops");
    await page.route("**/lessons/3/tests?*", (route) => route.abort());
    await page.goto(lessonPath(3));
    await run(page, null);
    const line = verdict(page).locator("p");
    await expect(line).toHaveText(
      "The checks for this lesson could not be loaded. Check your connection, then press Run again.",
    );
    expect(await line.evaluate((element) => getComputedStyle(element).color)).toBe(
      await token(page, "--console-bad"),
    );
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("Run's focus outline is 2px in --foreground, at full strength also while it is disabled", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    await signedIn(page, `focus-${testInfo.project.name}`);
    await page.goto(lessonPath(2));
    await expect(runButton(page)).toBeEnabled();
    await editor(page).click();
    // Tab indents in the editor; Esc leaves it for Run (plan item L2a, section 4.3).
    await page.keyboard.press("Escape");
    await expect(runButton(page)).toBeFocused();
    const outline = () =>
      runButton(page).evaluate((element) => {
        const style = getComputedStyle(element);
        return { style: style.outlineStyle, width: style.outlineWidth, opacity: style.opacity };
      });
    expect(await outline()).toEqual({ style: "solid", width: "2px", opacity: "1" });
    // At once, not animated in from the base outline (qa on #137): read in the same task as
    // the focus, so a transition of any length would still show its first frame.
    const foreground = await token(page, "--foreground");
    await editor(page).focus();
    const first = await runButton(page).evaluate((element) => {
      (element as HTMLElement).focus({ focusVisible: true } as FocusOptions);
      const style = getComputedStyle(element);
      return {
        color: style.outlineColor,
        width: style.outlineWidth,
        focused: element.matches(":focus-visible"),
      };
    });
    expect(first).toEqual({ color: foreground, width: "2px", focused: true });
    // While a Run is in flight Run keeps the focus, disabled, and its outline is not faded.
    await editor(page).fill("import time\ntime.sleep(3)\n");
    await runButton(page).focus();
    await page.keyboard.press("Enter");
    await expect(runButton(page)).toHaveAttribute("aria-disabled", "true");
    expect(await outline()).toEqual({ style: "solid", width: "2px", opacity: "1" });
    // Disabled, it is a white button with a visible edge on the grey pane (review of #137),
    // and a pointer over it does not take the filled button's hover colour.
    const box = () =>
      runButton(page).evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          background: style.backgroundColor,
          border: style.borderTopColor,
          width: style.borderTopWidth,
        };
      });
    const background = await token(page, "--background");
    const strong = await token(page, "--border-strong");
    await expect.poll(box).toEqual({ background, border: strong, width: "1px" });
    await runButton(page).hover();
    await expect.poll(box).toEqual({ background, border: strong, width: "1px" });
    await expect(runButton(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 60_000 });
    // After a pass Run's 2px --foreground border wins, also while it is disabled.
    await editor(page).fill(RIGHT);
    await runButton(page).click();
    await expect(verdict(page)).toHaveText("✓ 5 of 5 checks passed", { timeout: 90_000 });
    await editor(page).fill(`import time\ntime.sleep(3)\n${RIGHT}`);
    await runButton(page).click();
    await expect(runButton(page)).toHaveAttribute("aria-disabled", "true");
    await expect.poll(box).toEqual({ background, border: foreground, width: "2px" });
  });

  test("in Russian, five passed checks read 'Пройдено 5 проверок из 5' (W2)", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    await signedIn(page, `ru-plural-${testInfo.project.name}`);
    await page.goto(lessonPath(2, "ru"));
    await expect(page.getByRole("button", { name: "Запустить", exact: true })).toBeEnabled();
    await page.getByRole("textbox", { name: "Ваш код" }).fill(RIGHT);
    await page.getByRole("button", { name: "Запустить", exact: true }).click();
    await expect(verdict(page)).toHaveText("✓ Пройдено 5 проверок из 5", { timeout: 90_000 });
  });

  test("with JavaScript off, the lesson says why Run does nothing", async ({
    page,
    browser,
  }, testInfo) => {
    await signedIn(page, `noscript-${testInfo.project.name}`);
    const context = await browser.newContext({
      javaScriptEnabled: false,
      storageState: await page.context().storageState(),
    });
    try {
      const offline = await context.newPage();
      await offline.goto(lessonPath(2));
      // Playwright's text selectors skip <noscript>, so the line is found by its place.
      const line = offline.locator("noscript > p");
      await expect(line).toBeVisible();
      await expect(line).toHaveText(
        "Run needs JavaScript, which is off in this browser: turn it on to check your code here.",
      );
    } finally {
      await context.close();
    }
  });
});
