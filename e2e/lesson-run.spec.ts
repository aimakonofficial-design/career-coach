import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { grant, signIn, testDatabaseUrl, testEmail } from "./helpers";

// Plan for Phase 2, item L1 (sections 7.1, 7.2 and 8): the lesson's editor, Run, console,
// verdict and completion, on Course 1 as it is, on a desktop and on a phone.
const course = "w01-python-that-runs-unattended";
const lessonPath = (n: number, locale = "en") => `/${locale}/courses/${course}/lessons/${n}`;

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

async function progressRow(email: string, n: number) {
  const client = new Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    const { rows } = await client.query<{ status: string; attempts: number; last_code: string }>(
      `SELECT p.status, p.attempts, p.last_code FROM lesson_progress p JOIN users u ON u.id = p.user_id
       WHERE u.email = $1 AND p.course_id = $2 AND p.screen_index = $3`,
      [email, course, n],
    );
    return rows[0] ?? null;
  } finally {
    await client.end();
  }
}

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
  const row = await progressRow(email, 2);
  expect(row).toMatchObject({ status: "completed", last_code: RIGHT });

  // Reopened, the lesson is done: Next is the filled button and the editor has the code.
  await page.reload();
  await expect(editor(page)).toHaveValue(RIGHT);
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
  // The three cases of section 7.2 that come from Course 1's starters.
  expect(seen[2]!.slice(0, 3)).toEqual([
    "✗ Check 1 of 5 stopped with an error",
    "assert list(countdown(5)) == [5, 4, 3, 2, 1]",
    "TypeError: 'NoneType' object is not iterable",
  ]);
  expect(seen[7]!.slice(0, 1)).toEqual(["✗ Check 2 of 6 failed"]);
  expect(seen[7]).toContain("each test needs an assert");
  expect(seen[8]![0]).toBe("✗ The checks could not start");
  expect(seen[8]).toContain("SystemExit: 2");
  expect(seen[8]).toContain("0 of 3 checks ran");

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

test("stored code is text: a closing textarea tag and a script are saved and come back as typed, and what a run says is text (journey 7)", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const email = await signedIn(page, `xss-${testInfo.project.name}`);
  const code = '</textarea><script>window.__l1 = 1</script><img src=x onerror="window.__l1 = 2">\n';
  await page.goto(lessonPath(3));
  const saved = page.waitForResponse(
    (response) => response.url().endsWith("/code") && response.request().method() === "POST",
  );
  await run(page, code);
  expect((await saved).status()).toBe(200);
  expect((await progressRow(email, 3))?.last_code).toBe(code);
  await page.reload();
  await expect(editor(page)).toHaveValue(code);
  await expect(page.locator("textarea")).toHaveCount(1);
  expect(await page.evaluate(() => (window as { __l1?: number }).__l1)).toBeUndefined();
  // The page is the learner's own and never cached.
  const lesson = await page.goto(lessonPath(3));
  expect(lesson!.headers()["cache-control"]).toMatch(/no-store/);
  expect(lesson!.headers()["cache-control"]).not.toMatch(/public|s-maxage/);

  // What a run says is text too: printed output, an exception's message when the code is
  // loaded and an assertion's message from the learner's code in a check, each holding
  // markup and an ICU pattern, are shown as written, and neither is parsed.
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
  });
});
