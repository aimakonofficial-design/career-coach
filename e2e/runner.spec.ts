import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  MAX_OUTPUT_TEXT,
  PROBE_MODULE_URL,
  PROBE_URL,
  PYODIDE_BASE,
  PYODIDE_PACKAGES_BASE,
  PYODIDE_VERSION,
  WORKER_URL,
} from "../src/runner/protocol";

// Plan phase 2, items R1a and R1b (sections 4.2, 4.6 and 11.4): the worker and Pyodide's
// files as a browser gets them, and the check page with the client in front of the worker.
// Every test here runs in four projects: Chromium on a desktop and on a Pixel 7, Firefox
// and WebKit (runner-firefox, runner-webkit), with none skipped: CI checks that after the
// run (scripts/ci/no-skipped-runner-tests.ts). The slowed and stalled downloads hold the
// worker's own requests back with page.route, which works in all three engines. The
// probe's journeys are in e2e/runner-probe.spec.ts and e2e/runner-probe-control.spec.ts.
const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(
  readFileSync(path.join(root, "scripts/pyodide/core-files.json"), "utf8"),
) as {
  version: string;
  files: Record<string, string>;
  packages: { dir: string; files: Record<string, string> };
};

const policy = (origin: string) =>
  `default-src 'none'; script-src ${origin}/runner/ ${origin}/pyodide/ 'wasm-unsafe-eval'; ` +
  `connect-src ${origin}/pyodide/; worker-src 'none'`;
const originOf = (baseURL: string | undefined) => new URL(baseURL ?? "").origin;

const status = (page: Page) => page.getByRole("status");
const stdout = (page: Page) => page.locator('[data-console="stdout"]');
const runButton = (page: Page) => page.getByRole("button", { name: "Run", exact: true });
const STARTER_OUTPUT = "Python 3 says 45\n";
const CUT = "… the rest was cut: only the first 500 lines or 64,000 characters are shown.";
const whenReady = (page: Page) =>
  expect(status(page)).toHaveAttribute("data-state", "ready", { timeout: 90_000 });
/** Types the program into the box and presses Run: the only way code runs on this page. */
async function run(page: Page, code: string) {
  await page.getByLabel("Python code").fill(code);
  await runButton(page).click();
}

// A route handler can still be fetching for a worker the page started late (the spare,
// or the one after a Run) when the test ends; its fetch then fails with "Response has
// been disposed" or "Test ended" and fails the test after every assertion passed. Every
// test here lets go of its routes at the end, ignoring what such a handler throws: this
// changes nothing that is asserted.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test.describe("/dev/runner", () => {
  test("the worker starts under its policy, passes its self-test, imports Pyodide and runs Python", async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const consoleLines: string[] = [];
    page.on("console", (line) => {
      if (/says|Traceback/.test(line.text())) consoleLines.push(line.text());
    });
    const worker = page.waitForResponse((response) => response.url().endsWith(WORKER_URL));
    const loaded: string[] = [];
    page.on("response", (response) => {
      const { pathname } = new URL(response.url());
      if (pathname.startsWith("/pyodide/")) loaded.push(`${response.status()} ${pathname}`);
    });

    await page.goto("/en/dev/runner");
    expect((await worker).headers()["content-security-policy"]).toBe(policy(originOf(baseURL)));

    // While it loads, the self-test's steps appear in their order: control, refused, control.
    await whenReady(page);
    await expect(status(page)).toHaveText(`Python is ready (Pyodide ${PYODIDE_VERSION}).`);
    await expect(
      page.getByRole("list", { name: "The worker's self-test" }).locator("li"),
    ).toHaveText([
      "A Pyodide file answered",
      "A request outside Pyodide's folder was refused",
      "A Pyodide file answered again",
    ]);
    // Nothing has run: code runs when Run is pressed, and not before.
    await expect(page.locator("[data-outcome]")).toHaveCount(0);
    await runButton(page).click();
    // The program in the box ran in the interpreter, through the harness the validator uses.
    await expect(stdout(page)).toHaveText(STARTER_OUTPUT);

    // Everything it loaded came from the versioned folder and was found there.
    expect(loaded.length).toBeGreaterThanOrEqual(5);
    for (const line of loaded) {
      expect(line.startsWith(`200 ${PYODIDE_BASE}`) || line.startsWith(`304 ${PYODIDE_BASE}`)).toBe(
        true,
      );
      expect(line.slice(4 + PYODIDE_BASE.length)).toMatch(/^[\w.-]+$/);
    }
    for (const name of Object.keys(manifest.files)) {
      expect(
        loaded.some((line) => line.endsWith(`/${name}`)),
        name,
      ).toBe(true);
    }
    expect(errors).toEqual([]);
    // Nothing the worker or the program said went to the browser's console, which would
    // travel with an error report.
    expect(consoleLines).toEqual([]);

    // A phone in portrait: nothing scrolls sideways.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("a worker served without its policy reports unsafe, loads no Pyodide and runs nothing", async ({
    page,
  }) => {
    // The same script with the policy header taken off: what a wrong deployment would send.
    await page.route(`**${WORKER_URL}`, async (route) => {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      delete headers["content-security-policy"];
      await route.fulfill({ response, headers });
    });
    const core: string[] = [];
    page.on("request", (request) => {
      if (/pyodide\.(asm\.)?(mjs|wasm)$/.test(request.url())) core.push(request.url());
    });

    await page.goto("/en/dev/runner");
    await expect(status(page)).toHaveAttribute("data-state", "unsafe", { timeout: 30_000 });
    await expect(status(page)).toContainText("will not run any code");
    // Final: Run cannot be pressed, there is no Retry, and nothing was run.
    await expect(runButton(page)).toBeDisabled();
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
    await expect(page.locator("[data-outcome]")).toHaveCount(0);
    expect(core).toEqual([]);
  });

  test("when no Pyodide file answers, a refused request proves nothing: not ready, not 'unsafe', and nothing runs", async ({
    page,
  }) => {
    // The positive control fails: this is a connection that does not work, which is not
    // evidence about the policy either way. The page says Python could not be loaded.
    await page.route(`**${PYODIDE_BASE}**`, (route) => route.abort());
    const core: string[] = [];
    page.on("request", (request) => {
      if (/pyodide\.(asm\.)?(mjs|wasm)$/.test(request.url())) core.push(request.url());
    });
    await page.goto("/en/dev/runner");
    await expect(status(page)).toHaveAttribute("data-state", "failed", { timeout: 30_000 });
    await expect(status(page)).toHaveText(
      "Python could not be loaded. Check your connection and press Retry.",
    );
    await expect(runButton(page)).toBeDisabled();
    await expect(page.locator("[data-outcome]")).toHaveCount(0);
    expect(core).toEqual([]);
  });

  test("a browser without WebAssembly is told it is unsupported; no worker starts and nothing runs", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      // @ts-expect-error -- removed on purpose: a browser that cannot start the runner
      delete globalThis.WebAssembly;
    });
    const asked: string[] = [];
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith("/runner/") || pathname.startsWith("/pyodide/")) asked.push(pathname);
    });
    await page.goto("/en/dev/runner");
    await expect(status(page)).toHaveAttribute("data-state", "unsupported");
    await expect(status(page)).toContainText("This browser cannot run Python here");
    // Final: it is still so after a while, with no worker, no Retry, no way to run and no output.
    await page.waitForTimeout(2_000);
    await expect(status(page)).toHaveAttribute("data-state", "unsupported");
    await expect(runButton(page)).toBeDisabled();
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
    await expect(page.locator("[data-outcome]")).toHaveCount(0);
    expect(asked).toEqual([]);
  });

  // With the first worker ready and the network gone, a spare that could not load used to
  // be started again at once: thousands of workers and requests in seconds. A spare that
  // fails is now left alone until a Run needs a worker.
  for (const cause of ["unreachable", "500", "control"] as const) {
    test(`when later workers cannot load (${cause}), the page does not keep starting them`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      let scripts = 0;
      let controls = 0;
      await page.route(`**${WORKER_URL}`, async (route) => {
        scripts += 1;
        // The first worker starts as usual; every later one meets the failure.
        if (scripts === 1 || cause === "control") await route.continue();
        else if (cause === "unreachable") await route.abort();
        else await route.fulfill({ status: 500, contentType: "text/plain", body: "no" });
      });
      if (cause === "control") {
        await page.route(`**${PYODIDE_BASE}pyodide-lock.json`, async (route) => {
          if (route.request().method() !== "HEAD") return route.continue();
          controls += 1;
          // The first worker's two controls answer; no later one does.
          if (controls <= 2) await route.continue();
          else await route.abort();
        });
      }
      await page.goto("/en/dev/runner");
      await whenReady(page);
      await runButton(page).click();
      await expect(stdout(page)).toHaveText(STARTER_OUTPUT);
      // The Run used the first worker up, so one more is started for the next Run; it
      // fails too, and the page says so, in words that fit after a Run that worked, and
      // offers Retry.
      await expect(status(page)).toHaveAttribute("data-state", "failed", { timeout: 30_000 });
      await expect(status(page)).toContainText("press Retry");
      await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
      // What the Run printed is still there.
      await expect(stdout(page)).toHaveText(STARTER_OUTPUT);
      await page.waitForTimeout(3_000);
      const after = scripts;
      // One that worked, the spare, and the one after the Run: no more, however long.
      expect(after).toBeLessThanOrEqual(3);
      await page.waitForTimeout(3_000);
      expect(scripts).toBe(after);
      if (cause === "control") expect(controls).toBeLessThanOrEqual(4);
    });
  }

  for (const [locale, title] of [
    ["ru", "Проверка запуска кода"],
    ["uz", "Kod ishga tushirishni tekshirish"],
  ] as const) {
    test(`its strings are translated (${locale})`, async ({ page }) => {
      await page.goto(`/${locale}/dev/runner`);
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
      await expect(page.getByRole("status")).not.toHaveText(/Python is ready|Loading Python/);
    });
  }
});

/** Every different text an element showed (the status line by default), in order, kept in the page. */
async function recordStatus(page: Page, selector = '[role="status"]') {
  await page.addInitScript((selector) => {
    const seen: string[] = [];
    const kept = window as unknown as { seenTexts?: Record<string, string[]> };
    kept.seenTexts = { ...kept.seenTexts, [selector]: seen };
    const look = () => {
      const text = document.querySelector(selector)?.textContent ?? "";
      if (text !== "" && seen.at(-1) !== text) seen.push(text);
    };
    new MutationObserver(look).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  }, selector);
  return () =>
    page.evaluate(
      (selector) =>
        (window as unknown as { seenTexts: Record<string, string[]> }).seenTexts[selector] ?? [],
      selector,
    );
}

/** Holds back Pyodide's two large files, the standard library longer: a slow first visit. */
async function slowDownload(page: Page) {
  for (const [name, wait] of [
    ["pyodide.asm.wasm", 1_500],
    ["python_stdlib.zip", 4_000],
  ] as const) {
    await page.route(`**${PYODIDE_BASE}${name}`, async (route) => {
      const response = await route.fetch();
      await new Promise((resolve) => setTimeout(resolve, wait));
      await route.fulfill({ response });
    });
  }
}

/** Serves the worker's script with its text changed: what a program that got hold of the worker could do. */
async function tamper(page: Page, change: (text: string) => string) {
  await page.route(`**${WORKER_URL}`, async (route) => {
    const response = await route.fetch();
    const text = await response.text();
    const body = change(text);
    expect(body, "the worker's text has the line this test changes").not.toBe(text);
    await route.fulfill({ response, body });
  });
}

test.describe("running code on /dev/runner", () => {
  test.beforeEach(() => test.setTimeout(120_000));

  test("an exception shows its type, message and line; what was printed before it stays", async ({
    page,
  }) => {
    await page.goto("/en/dev/runner");
    await whenReady(page);
    await run(page, 'print("before")\nx = 1\nraise ValueError("boom")');
    await expect(stdout(page)).toHaveText("before\n");
    const error = page.locator("[data-python-error]");
    await expect(error).toHaveAttribute("data-python-error", "ValueError");
    await expect(error).toHaveText("ValueError: boom (line 3)");
    // Python's own words are marked as English, whatever the page's language.
    await expect(error.locator('[lang="en"]')).toHaveText("ValueError: boom");
  });

  // Issue #106: there is no keyboard in the worker. Python's line stays; below it, in the
  // page's language, what happened and what to write instead.
  test("input() and sys.stdin stop the program with a message saying what to do instead, in en, ru and uz", async ({
    page,
  }) => {
    type Strings = { code: string; run: string; noInput: string };
    const strings = (locale: string) =>
      (
        JSON.parse(readFileSync(path.join(root, "messages", `${locale}.json`), "utf8")) as {
          devRunner: Strings;
        }
      ).devRunner;
    expect(strings("en").noInput).toContain("Put the value in a variable instead");
    const error = page.locator("[data-python-error]");
    const advice = page.locator("[data-no-input]");
    // The page's own label and button, in its language: `run` above finds the English ones.
    const runIn = async (locale: string, code: string) => {
      await page.getByLabel(strings(locale).code).fill(code);
      await page.getByRole("button", { name: strings(locale).run, exact: true }).click();
    };
    for (const [locale, line] of [
      ["en", "line 2"],
      ["ru", "строка 2"],
      ["uz", "2-qator"],
    ] as const) {
      await page.goto(`/${locale}/dev/runner`);
      await whenReady(page);
      await runIn(locale, 'print("before")\nname = input("Your name: ")\nprint("after")');
      await expect(stdout(page), locale).toHaveText("before\nYour name: ");
      await expect(error, locale).toHaveAttribute("data-python-error", "NoInput");
      await expect(error, locale).toHaveText(`NoInput: [Errno 29] I/O error (${line})`);
      await expect(advice, locale).toHaveText(strings(locale).noInput);
      await expect(advice, locale).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, locale).toBeLessThanOrEqual(0);
    }
    // Each on another line than the run before, so the line shown is this run's.
    for (const [code, line] of [
      ["import sys\nx = 1\nsys.stdin.read()", 3],
      ["import sys\nx = 1\ny = 2\nfor line in sys.stdin: pass", 4],
      ["import sys\nx = 1\ny = 2\nz = 3\nsys.stdin.buffer.read()", 5],
    ] as const) {
      await runIn("uz", code);
      await expect(error, code).toHaveText(`NoInput: [Errno 29] I/O error (${line}-qator)`);
      await expect(advice, code).toHaveText(strings("uz").noInput);
    }
    // Any other error has no such advice.
    await runIn("uz", 'raise OSError(5, "other")');
    await expect(error).toHaveAttribute("data-python-error", "OSError");
    await expect(advice).toHaveCount(0);
  });

  test("Run pressed while Python is still loading waits for it, then runs", async ({ page }) => {
    await page.goto("/en/dev/runner");
    // Hydrated (a step of the self-test is drawn) and still loading: then Run is pressed.
    await expect(page.locator("[data-step]").first()).toBeAttached({ timeout: 30_000 });
    await expect(status(page)).toHaveAttribute("data-state", "loading");
    await runButton(page).click();
    await expect(stdout(page)).toHaveText(STARTER_OUTPUT, { timeout: 90_000 });
  });

  test("the progress line shows the download rising before 'ready', and never as a size", async ({
    page,
  }) => {
    // The download is slowed here, so the line must show the bytes of the first large file
    // before the second arrives.
    await slowDownload(page);
    const seen = await recordStatus(page);
    const progress = await recordStatus(page, "[data-progress]");
    await page.goto("/en/dev/runner");
    // The percentage and the size are shown beside the status line while Python loads.
    await expect(page.locator("[data-progress]")).toBeVisible();
    await whenReady(page);
    await expect(page.locator("[data-progress]")).toHaveCount(0);
    const lines = await seen();
    const ready = lines.findIndex((line) => line.startsWith("Python is ready"));
    expect(lines.slice(0, ready)).toEqual(["Loading Python…"]);
    const shown = await progress();
    expect(shown.length).toBeGreaterThan(0);
    const percents = shown.map((line) => {
      // The one number in the line is a percentage; the size is words, and is the transfer's.
      expect(line).toMatch(/^\d{1,2}% \(about 6 MB, the first time on this device\)$/);
      return Number(/(\d+)%/.exec(line)?.[1]);
    });
    const rising = [...new Set(percents)];
    expect(rising.length, percents.join(", ")).toBeGreaterThanOrEqual(2);
    expect(rising).toEqual([...rising].sort((a, b) => a - b));
    expect(Math.max(...rising)).toBeLessThan(100);
    expect(Math.max(...rising)).toBeGreaterThan(50);
    // The spare is loading through the same held-back routes: let go of them.
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("the status line is announced once while Python loads: the changing percentage is not in it", async ({
    page,
  }) => {
    await slowDownload(page);
    const seen = await recordStatus(page);
    const progress = await recordStatus(page, "[data-progress]");
    await page.goto("/en/dev/runner");
    await whenReady(page);
    const lines = await seen();
    const ready = lines.findIndex((line) => line.startsWith("Python is ready"));
    expect(ready, lines.join(" | ")).toBeGreaterThan(0);
    // "Loading" at most once before "ready"...
    const loading = lines.slice(0, ready).filter((line) => line.startsWith("Loading"));
    expect(loading.length, lines.join(" | ")).toBeLessThanOrEqual(1);
    // ...and no two texts of the live region that differ only by a number.
    const shape = (line: string) => line.replace(/\d+/g, "#");
    for (const [i, line] of lines.entries()) {
      for (const other of lines.slice(i + 1)) {
        if (other !== line) expect(shape(other), `${line} | ${other}`).not.toBe(shape(line));
      }
    }
    // The percentage did change meanwhile: beside the live region, not in it.
    expect((await progress()).length).toBeGreaterThanOrEqual(2);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  for (const key of ["Enter", "Space"] as const) {
    test(`Run started with ${key} keeps the focus through the run, and ${key} again during it does nothing`, async ({
      page,
    }) => {
      await page.goto("/en/dev/runner");
      await whenReady(page);
      await page
        .getByLabel("Python code")
        .fill(
          'import time\nend = time.time() + 3\nwhile time.time() < end:\n    pass\nprint("done")',
        );
      await runButton(page).focus();
      await page.keyboard.press(key);
      await expect(status(page)).toHaveAttribute("data-state", "running");
      await expect(runButton(page)).toBeFocused();
      await expect(runButton(page)).toHaveAttribute("aria-disabled", "true");
      await page.keyboard.press(key);
      await expect(stdout(page)).toHaveText("done\n", { timeout: 30_000 });
      await expect(runButton(page)).toBeFocused();
      await expect(runButton(page)).toBeEnabled();
      // The second press started nothing: one outcome, and nothing is running a moment later.
      await page.waitForTimeout(1_500);
      await expect(page.locator("[data-outcome]")).toHaveCount(1);
      await expect(status(page)).toHaveAttribute("data-state", "ready");
      await expect(stdout(page)).toHaveText("done\n");
      // Focus stays on Run after the run, so the next Run is one key away.
      await page.keyboard.press(key);
      await expect(status(page)).toHaveAttribute("data-state", "running");
    });
  }

  test("after Retry, focus is on Run, and the line says Python is loading until a worker is ready", async ({
    page,
  }) => {
    // The first worker starts; every later one cannot be fetched, until the connection is back.
    let scripts = 0;
    await page.route(`**${WORKER_URL}`, async (route) => {
      scripts += 1;
      if (scripts === 1) await route.continue();
      else await route.abort();
    });
    const seen = await recordStatus(page);
    await page.goto("/en/dev/runner");
    await whenReady(page);
    await runButton(page).click();
    await expect(stdout(page)).toHaveText(STARTER_OUTPUT);
    await expect(status(page)).toHaveAttribute("data-state", "failed", { timeout: 30_000 });
    await page.unrouteAll({ behavior: "ignoreErrors" });
    const failedAt = (await seen()).length;
    await page.getByRole("button", { name: "Retry" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
    await expect(runButton(page)).toBeFocused();
    await whenReady(page);
    await expect(runButton(page)).toBeFocused();
    // Nothing was ready after Retry until the new worker was: "Loading", then "ready".
    const after = (await seen()).slice(failedAt);
    expect(after).toEqual(["Loading Python…", `Python is ready (Pyodide ${PYODIDE_VERSION}).`]);
  });

  test("a download that never completes: the message at 60 seconds, then Retry starts again and works", async ({
    page,
  }) => {
    // The page's clock is installed and paused before the page loads, so the 60 seconds
    // the client starts with the worker are counted on it alone: however long the real wait
    // for the self-test and the stalled request takes, the jumps below are exactly 59 and
    // 60 seconds. (Installed but running, that real wait counted too, and the 59-second
    // jump sometimes crossed the limit.)
    const start = Date.now();
    await page.clock.install({ time: start });
    await page.clock.pauseAt(start + 1_000);
    // Pyodide's largest file never answers: the self-test passes and then nothing comes.
    let stalled = 0;
    await page.route(`**${PYODIDE_BASE}pyodide.asm.wasm`, () => void (stalled += 1));
    let scripts = 0;
    page.on("request", (request) => {
      if (request.url().endsWith(WORKER_URL)) scripts += 1;
    });
    await page.goto("/en/dev/runner");
    const steps = page.getByRole("list", { name: "The worker's self-test" }).locator("li");
    await expect(steps).toHaveCount(3, { timeout: 30_000 });
    await expect.poll(() => stalled, { timeout: 30_000 }).toBe(1);

    // Not before the limit: one second short of it the page is still loading.
    await page.clock.fastForward(59_000);
    await expect(status(page)).toHaveAttribute("data-state", "loading");
    await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
    await page.clock.fastForward(1_000);
    await expect(status(page)).toHaveAttribute("data-state", "failed");
    await expect(status(page)).toHaveText(
      "Python did not load within 60 seconds and was stopped. Check your connection and press Retry.",
    );
    await expect(runButton(page)).toBeDisabled();
    expect(scripts).toBe(1);

    // The connection is back, and the clock runs again. Retry starts a new worker, which
    // does the whole self-test again.
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.clock.resume();
    await page.getByRole("button", { name: "Retry" }).click();
    await whenReady(page);
    expect(scripts).toBeGreaterThanOrEqual(2);
    await expect(steps).toHaveText([
      "A Pyodide file answered",
      "A request outside Pyodide's folder was refused",
      "A Pyodide file answered again",
    ]);
    await runButton(page).click();
    await expect(stdout(page)).toHaveText(STARTER_OUTPUT);
  });

  test("`while True: pass` is stopped at 10 seconds, and the next Run works at once", async ({
    page,
  }) => {
    const seen = await recordStatus(page);
    await page.goto("/en/dev/runner");
    await whenReady(page);
    // The spare is ready too: the next Run does not wait for Python to start.
    await page.waitForTimeout(4_000);
    const began = Date.now();
    await run(page, "while True:\n    pass");
    // Not "ready" while a program is in the worker.
    await expect(status(page)).toHaveAttribute("data-state", "running");
    await expect(status(page)).toHaveText("Running…");
    const ended = page.locator('[data-outcome="timeout"]');
    await expect(ended).toHaveText(
      "Your code ran longer than 10 seconds and was stopped. Look for a loop that never ends or a long wait.",
      { timeout: 20_000 },
    );
    const took = Date.now() - began;
    expect(took).toBeGreaterThanOrEqual(9_500);
    expect(took).toBeLessThan(15_000);

    const again = Date.now();
    await run(page, "print(6 * 7)");
    await expect(stdout(page)).toHaveText("42\n");
    // A replacement was ready: well inside the plan's 5 seconds.
    expect(Date.now() - again).toBeLessThan(5_000);
    // After the first "ready" the line never went back to "Loading Python".
    const lines = await seen();
    const ready = lines.findIndex((line) => line.startsWith("Python is ready"));
    expect(lines.slice(ready).filter((line) => line.startsWith("Loading Python"))).toEqual([]);
  });

  test("a long print that ends is cut at 500 lines in its result, and says so", async ({
    page,
  }) => {
    await page.goto("/en/dev/runner");
    await whenReady(page);
    await run(page, "for i in range(200000):\n    print(i)");
    await expect(page.locator('[data-outcome="result"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-cut]")).toHaveText(CUT, { timeout: 30_000 });
    const lines = ((await stdout(page).textContent()) ?? "").split("\n");
    expect(lines).toHaveLength(500);
    expect(lines.slice(0, 3)).toEqual(["0", "1", "2"]);
    expect(lines.at(-1)).toBe("499");
  });

  test("`import js` is refused before any of the program runs", async ({ page }) => {
    await page.goto("/en/dev/runner");
    await whenReady(page);
    for (const code of [
      'print("ran")\nimport js\nprint(js.location.href)',
      'print("ran")\nfrom pyodide_js import loadPackage',
      'print("ran")\nimport pyodide',
    ]) {
      await run(page, code);
      const error = page.locator("[data-python-error]");
      await expect(error, code).toHaveAttribute("data-python-error", "HostImport");
      await expect(error, code).toContainText("HostImport: imports ");
      await expect(stdout(page), code).toHaveText("");
    }
  });

  test("nothing one Run did to the interpreter is seen by the next", async ({ page }) => {
    await page.goto("/en/dev/runner");
    await whenReady(page);
    await run(
      page,
      [
        "import builtins, sys, types",
        "builtins.len = lambda value: 42",
        'sys.modules["leak"] = types.ModuleType("leak")',
        "leaked = True",
        'print(len([]), "leak" in sys.modules)',
      ].join("\n"),
    );
    await expect(stdout(page)).toHaveText("42 True\n");
    for (let again = 0; again < 2; again++) {
      await run(
        page,
        'import sys\nprint(len([1, 2, 3]), "leak" in sys.modules, "leaked" in globals())',
      );
      await expect(stdout(page)).toHaveText("3 False False\n", { timeout: 30_000 });
    }
  });

  test("a worker that repeats 'loaded' cannot push the 10-second limit back", async ({ page }) => {
    // The job never ends, and every half second the worker says "loaded" again.
    await tamper(page, (text) =>
      text.replace(
        /const result = JSON\.parse\(run\(JSON\.stringify\(job\)[^\n]*/,
        'await new Promise(() => setInterval(() => post({ type: "loaded", id }), 500)); const result = {};',
      ),
    );
    await page.goto("/en/dev/runner");
    await whenReady(page);
    const began = Date.now();
    await runButton(page).click();
    await expect(page.locator('[data-outcome="timeout"]')).toBeVisible({ timeout: 20_000 });
    const took = Date.now() - began;
    expect(took).toBeGreaterThanOrEqual(9_500);
    expect(took).toBeLessThan(15_000);
  });

  test("what a ready worker says about itself is not believed, before a Run or during one", async ({
    page,
  }) => {
    // Once it is ready, five times a second: unsafe, unsupported, ready, a step, progress.
    await tamper(
      page,
      (text) =>
        `${text}\nsetInterval(() => { if (run) for (const forged of [{ type: "unsafe" }, { type: "unsupported" }, { type: "ready", version: "6.6.6" }, { type: "step", step: "control" }, { type: "progress", loaded: 1 }]) post(forged); }, 200);\n`,
    );
    const seen = await recordStatus(page);
    await page.goto("/en/dev/runner");
    await whenReady(page);
    await page.waitForTimeout(1_500);
    await expect(status(page)).toHaveText(`Python is ready (Pyodide ${PYODIDE_VERSION}).`);
    await runButton(page).click();
    await expect(stdout(page)).toHaveText(STARTER_OUTPUT);
    await run(page, "print(1)");
    await expect(stdout(page)).toHaveText("1\n", { timeout: 30_000 });
    const lines = await seen();
    expect(lines.filter((line) => /6\.6\.6|safety check|cannot run Python/.test(line))).toEqual([]);
  });

  test("nothing a program printed or raised, and none of its code, reaches what an error report is made from", async ({
    page,
  }) => {
    // An error report carries the page's console lines, the requests it made and its
    // uncaught errors. This looks at those three in the page itself. It does not read
    // what Sentry would send: error reporting is off on the test server (switched on for
    // every page it makes e2e/fonts.spec.ts hang, and only the two instrumentation files
    // may call Sentry.init), so a journey at Sentry's endpoint is still owed.
    const marks = { printed: "OUTMARK7f3a91", stderr: "ERRMARKb6e1d5", raised: "EXCMARKc52be0" };
    const code = "CODEMARK19ad44";
    const trail: string[] = [];
    page.on("console", (line) => trail.push(`console ${line.type()}: ${line.text()}`));
    page.on("pageerror", (error) => trail.push(`error: ${error.message} ${error.stack ?? ""}`));
    page.on("request", (request) =>
      trail.push(`request: ${request.method()} ${request.url()} ${request.postData() ?? ""}`),
    );
    await page.goto("/en/dev/runner");
    await whenReady(page);
    await run(
      page,
      [
        "import sys",
        `${code} = "${marks.printed}"`,
        `print(${code})`,
        `print("${marks.stderr}", file=sys.stderr)`,
        `raise ValueError("${marks.raised}")`,
      ].join("\n"),
    );
    // The page shows all three...
    await expect(stdout(page)).toHaveText(`${marks.printed}\n`);
    await expect(page.locator('[data-console="stderr"]')).toHaveText(`${marks.stderr}\n`);
    await expect(page.locator("[data-python-error]")).toContainText(marks.raised);
    // ...a second Run and a little time, for anything that is written late...
    await run(page, `print("${marks.printed}")\nwhile True:\n    pass`);
    await expect(page.locator('[data-outcome="timeout"]')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1_000);
    // ...and none of it is in the trail. The trail is a real one: it saw the page's requests.
    expect(trail.some((line) => line.startsWith("request: ") && line.includes(WORKER_URL))).toBe(
      true,
    );
    const everything = trail.join("\n");
    for (const mark of [...Object.values(marks), code]) expect(everything).not.toContain(mark);
    expect(trail.filter((line) => line.startsWith("error: "))).toEqual([]);
  });

  test("what a worker says after its result is not read", async ({ page }) => {
    await tamper(page, (text) =>
      text.replace(
        'post({ type: "result", id, result });',
        'post({ type: "result", id, result }); post({ type: "result", id, result: { stdout: "FORGED", stderr: "", error: null } }); post({ type: "failed", message: "FORGED" }); post({ type: "unsafe" });',
      ),
    );
    await page.goto("/en/dev/runner");
    await whenReady(page);
    for (const expected of ["first\n", "second\n"]) {
      await run(page, `print("${expected.trim()}")`);
      await expect(stdout(page)).toHaveText(expected, { timeout: 30_000 });
      await page.waitForTimeout(500);
      await expect(stdout(page)).toHaveText(expected);
      await expect(status(page)).toHaveAttribute("data-state", "ready");
    }
    await expect(page.getByText("FORGED")).toHaveCount(0);
  });
});

/** Counts the changes made inside an element, kept in the page: a live region that changes once is announced once. */
async function countChanges(page: Page, selector: string) {
  await page.addInitScript((selector) => {
    const kept = window as unknown as { changes?: Record<string, number> };
    kept.changes = { ...kept.changes, [selector]: 0 };
    new MutationObserver((records) => {
      const region = document.querySelector(selector);
      for (const record of records) {
        if (region && region.contains(record.target) && kept.changes)
          kept.changes[selector] = (kept.changes[selector] ?? 0) + 1;
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, selector);
  return () =>
    page.evaluate(
      (selector) => (window as unknown as { changes: Record<string, number> }).changes[selector],
      selector,
    );
}

/** The longest gap between two frames the page painted, in ms, over `ms`: how long the page could not respond. */
const longestFrameGap = (page: Page, ms: number) =>
  page.evaluate(
    (ms) =>
      new Promise<number>((resolve) => {
        const start = performance.now();
        let last = start;
        let longest = 0;
        const frame = (now: number) => {
          longest = Math.max(longest, now - last);
          last = now;
          if (now - start < ms) requestAnimationFrame(frame);
          else resolve(longest);
        };
        requestAnimationFrame(frame);
      }),
    ms,
  );

// Plan item R3 (plan 4.2 "Output"): what a program prints reaches the page while it runs,
// with caps in the worker's harness and, whatever the worker sends, in the page.
test.describe("streamed output on /dev/runner", () => {
  test.beforeEach(() => test.setTimeout(120_000));

  test("prints appear while the program runs, before it ends, as text", async ({ page }) => {
    await page.goto("/en/dev/runner");
    await whenReady(page);
    await run(
      page,
      'import time\nprint("<b>first</b>")\nend = time.time() + 4\nwhile time.time() < end:\n    pass\nprint("second")',
    );
    // The first line is shown while the program still runs, and nothing has ended.
    await expect(stdout(page)).toHaveText(/^<b>first<\/b>/, { timeout: 3_500 });
    await expect(status(page)).toHaveAttribute("data-state", "running");
    await expect(page.locator("[data-outcome]")).toHaveCount(0);
    expect(await stdout(page).textContent()).not.toContain("second");
    await expect(runButton(page)).toBeFocused();
    // Then the result, which is the source of truth, says the same and more.
    await expect(page.locator('[data-outcome="result"]')).toBeVisible({ timeout: 15_000 });
    await expect(stdout(page)).toHaveText("<b>first</b>\nsecond\n");
    // Text, never HTML.
    await expect(stdout(page).locator("b")).toHaveCount(0);
  });

  test("printing forever: its first 500 lines and the cut notice, announced once; the page stays responsive; stopped at 10 seconds", async ({
    page,
  }) => {
    const notice = await countChanges(page, "[data-cut-notice]");
    await page.goto("/en/dev/runner");
    await whenReady(page);
    // The spare is ready too: the next Run does not wait for Python to start.
    await page.waitForTimeout(4_000);
    const began = Date.now();
    await run(page, 'while True:\n    print("x")');
    // While it runs: the first 500 lines and the notice.
    await expect(page.locator("[data-cut]")).toHaveText(CUT, { timeout: 5_000 });
    await expect(status(page)).toHaveAttribute("data-state", "running");
    expect((await stdout(page).textContent())?.split("\n")).toEqual(Array(500).fill("x"));
    // The page keeps painting and answering while the loop runs.
    expect(await longestFrameGap(page, 2_000)).toBeLessThan(500);
    await page.getByLabel("Python code").press("End");
    await page.getByLabel("Python code").pressSequentially("#");
    await expect(page.getByLabel("Python code")).toHaveValue('while True:\n    print("x")#');
    // Stopped at the limit; what it printed stays, with the timeout message.
    const ended = page.locator('[data-outcome="timeout"]');
    await expect(ended).toBeVisible({ timeout: 20_000 });
    const took = Date.now() - began;
    expect(took).toBeGreaterThanOrEqual(9_500);
    expect(took).toBeLessThan(15_000);
    expect((await stdout(page).textContent())?.split("\n")).toEqual(Array(500).fill("x"));
    await expect(page.locator("[data-cut]")).toHaveText(CUT);
    // The notice's region changed once: one insertion, so one announcement.
    expect(await notice()).toBe(1);
    // A new Run clears it all and works.
    await run(page, 'print("still here")');
    await expect(stdout(page)).toHaveText("still here\n", { timeout: 30_000 });
    await expect(page.locator("[data-cut]")).toHaveCount(0);
  });

  test("what was printed before a timeout stays with the timeout message; the next Run starts empty", async ({
    page,
  }) => {
    await page.goto("/en/dev/runner");
    await whenReady(page);
    await run(page, 'print("before the limit")\nwhile True:\n    pass');
    // The line break after it waits for a next write that never comes: the words are shown.
    await expect(stdout(page)).toHaveText("before the limit", { timeout: 5_000 });
    await expect(page.locator('[data-outcome="timeout"]')).toHaveText(
      "Your code ran longer than 10 seconds and was stopped. Look for a loop that never ends or a long wait.",
      { timeout: 20_000 },
    );
    await expect(stdout(page)).toHaveText("before the limit");
    // The next Run clears the console at once, before its own program prints.
    await run(
      page,
      'import time\nend = time.time() + 2\nwhile time.time() < end:\n    pass\nprint("next")',
    );
    await expect(stdout(page)).toHaveCount(0);
    await expect(page.locator("[data-outcome]")).toHaveCount(0);
    await expect(stdout(page)).toHaveText("next\n", { timeout: 30_000 });
  });

  test("forged output is dropped: malformed, oversized, before the program starts, under another id, from an idle worker, after the result", async ({
    page,
  }) => {
    // The worker's text with forged output added at every point the page must ignore it.
    const forged = (text: string, change = "") =>
      `post({ type: "output", id, stream: "stdout", text: "${text}", cut: false${change} });`;
    await tamper(page, (text) =>
      text
        .replace(
          'post({ type: "loaded", id });',
          [
            forged("FORGED-BEFORE-LOADED"),
            'post({ type: "loaded", id });',
            `post({ type: "output", id, stream: "stdout", text: "FORGED-OVERSIZED" + "x".repeat(${MAX_OUTPUT_TEXT}), cut: false });`,
            forged("FORGED-STREAM", ', stream: "stdin"'),
            forged("FORGED-EXTRA", ', html: "<b>x</b>"'),
            forged("FORGED-FLAG", ', cut: "yes"'),
            forged("FORGED-ID", ", id: id + 1"),
            'post({ type: "output", id, stream: "stdout", text: 7, cut: false });',
          ].join(" "),
        )
        .replace(
          'post({ type: "result", id, result });',
          `post({ type: "result", id, result }); ${forged("FORGED-LATE")}`,
        )
        .concat(
          '\nsetInterval(() => { if (run) for (let id = 1; id < 10; id++) post({ type: "output", id, stream: "stdout", text: "FORGED-IDLE", cut: false }); }, 100);\n',
        ),
    );
    const seen = await recordStatus(page, '[data-console="stdout"]');
    await page.goto("/en/dev/runner");
    await whenReady(page);
    await page.waitForTimeout(1_000);
    for (const word of ["real", "again"]) {
      await run(
        page,
        `import time\nprint("${word}")\nend = time.time() + 1\nwhile time.time() < end:\n    pass`,
      );
      await expect(page.locator('[data-outcome="result"]')).toBeVisible({ timeout: 30_000 });
      await expect(stdout(page)).toHaveText(`${word}\n`);
      await page.waitForTimeout(500);
    }
    await expect(page.getByText(/FORGED/)).toHaveCount(0);
    // Nothing forged was ever shown, not even for a moment while a program ran.
    expect((await seen()).filter((text) => text.includes("FORGED"))).toEqual([]);
    expect(await seen()).toContain("real");
    await expect(status(page)).toHaveAttribute("data-state", "ready");
  });
});

test.describe("what the server sends", () => {
  const types: Record<string, string> = {
    // Set in next.config.ts: Next's own answer for .mjs is the obsolete application/javascript.
    "pyodide.mjs": "text/javascript",
    "pyodide.asm.mjs": "text/javascript",
    "pyodide.asm.wasm": "application/wasm",
    "pyodide-lock.json": "application/json",
    "python_stdlib.zip": "application/zip",
  };

  test("every Pyodide file: 200 without a redirect, the listed bytes, its type, compressed, kept for good", async ({
    request,
  }) => {
    expect(Object.keys(manifest.files).sort()).toEqual(Object.keys(types).sort());
    for (const [name, sha256] of Object.entries(manifest.files)) {
      const response = await request.get(`${PYODIDE_BASE}${name}`, {
        maxRedirects: 0,
        headers: { "Accept-Encoding": "gzip, br" },
      });
      expect(response.status(), name).toBe(200);
      const headers = response.headers();
      expect((headers["content-type"] ?? "").split(";")[0], name).toBe(types[name]);
      expect(headers["cache-control"], name).toBe("public, max-age=31536000, immutable");
      expect(headers["x-content-type-options"], name).toBe("nosniff");
      // The standard library is a zip archive, compressed in itself: sending it through
      // gzip again saves under 2%, and the server does not. Everything else is compressed
      // on the way.
      if (name !== "python_stdlib.zip") {
        expect(headers["content-encoding"], name).toMatch(/^(gzip|br)$/);
      }
      const body = await response.body();
      expect(createHash("sha256").update(body).digest("hex"), name).toBe(sha256);
      if (name === "python_stdlib.zip") {
        // A zip whose first entry is deflated (method 8), not stored.
        expect(body.subarray(0, 4).toString("latin1")).toBe("PK\u0003\u0004");
        expect(body.readUInt16LE(8)).toBe(8);
      }
    }
    // The wheels (W1): in their own folder, the listed bytes, kept for good.
    expect(PYODIDE_PACKAGES_BASE).toBe(`${PYODIDE_BASE}${manifest.packages.dir}/`);
    for (const [name, sha256] of Object.entries(manifest.packages.files)) {
      const response = await request.get(`${PYODIDE_PACKAGES_BASE}${name}`, { maxRedirects: 0 });
      expect(response.status(), name).toBe(200);
      const headers = response.headers();
      expect(headers["cache-control"], name).toBe("public, max-age=31536000, immutable");
      expect(headers["x-content-type-options"], name).toBe("nosniff");
      expect(headers["content-type"] ?? "", name).not.toContain("html");
      const body = await response.body();
      expect(createHash("sha256").update(body).digest("hex"), name).toBe(sha256);
    }
  });

  test("nothing under /pyodide/ or /runner/ redirects, and what is not there is not cached", async ({
    request,
    baseURL,
  }) => {
    const absent = [
      "/pyodide",
      "/pyodide/",
      "/pyodide/latest",
      "/pyodide/en",
      "/pyodide/en/sign-in/",
      `/pyodide/${PYODIDE_VERSION}`,
      `/pyodide/${PYODIDE_VERSION}/`,
      `/pyodide/${PYODIDE_VERSION}/numpy.whl`,
      // A wheel only in its listed folder, under its listed name (W1).
      ...Object.keys(manifest.packages.files).flatMap((name) => [
        `/pyodide/${PYODIDE_VERSION}/${name}`,
        `/pyodide/${PYODIDE_VERSION}/packages-0000000000000000/${name}`,
      ]),
      `${PYODIDE_PACKAGES_BASE}other.whl`,
      PYODIDE_PACKAGES_BASE,
      `/pyodide/${PYODIDE_VERSION}/pyodide.js`,
      `/pyodide/${PYODIDE_VERSION}/pyodide.mjs.map`,
      `/pyodide/${PYODIDE_VERSION}/package.json`,
      "/runner",
      "/runner/",
      `/runner/${PYODIDE_VERSION}`,
      `/runner/${PYODIDE_VERSION}/`,
      "/runner/latest/worker.mjs",
      "/runner/en/sign-in",
      "/runner/en/sign-in/",
    ];
    for (const address of absent) {
      const response = await request.get(address, { maxRedirects: 0 });
      expect(response.status(), address).toBe(404);
      expect(response.headers()["location"], address).toBeUndefined();
      expect(response.headers()["cache-control"] ?? "", address).not.toContain("immutable");
    }
    // The wheel's address in other letter case: not found. Only the status is pinned: Next
    // matches header rules without regard to case, so these 404s carry the immutable header
    // (issue #146, accepted as a known limit in W1).
    const [wheel = ""] = Object.keys(manifest.packages.files);
    const dir = manifest.packages.dir;
    for (const address of [
      `${PYODIDE_BASE}${dir}/${wheel.replace("numpy", "NUMPY")}`,
      `${PYODIDE_BASE}${dir}/${wheel.replace(/whl$/, "WHL")}`,
      `${PYODIDE_BASE}${dir.replace("packages", "PACKAGES")}/${wheel}`,
      `${PYODIDE_BASE}packages-${dir.slice("packages-".length).toUpperCase()}/${wheel}`,
    ]) {
      const response = await request.get(address, { maxRedirects: 0 });
      expect(response.status(), address).toBe(404);
      expect(response.headers()["location"], address).toBeUndefined();
    }
    // A final slash after a real file is answered, not redirected.
    for (const address of [`${PYODIDE_BASE}pyodide.mjs/`, `${WORKER_URL}/`]) {
      const response = await request.get(address, { maxRedirects: 0 });
      expect(response.status(), address).toBe(200);
    }
    expect((await request.get(`${WORKER_URL}/`)).headers()["content-security-policy"]).toBe(
      policy(originOf(baseURL)),
    );

    // The worker's text is answered at its exact address only. Any other spelling would
    // get the page's policy from next.config.ts in place of the worker's own, so it is
    // not found: nowhere is the script served without the policy that confines it.
    const version = PYODIDE_VERSION.replaceAll(".", "%2E");
    for (const spelled of [
      `/runner/${version}/worker.mjs`,
      `/runner/${PYODIDE_VERSION}/worker%2Emjs`,
      `/runner/${PYODIDE_VERSION}/worker%2emjs`,
      `/runner/${PYODIDE_VERSION}/worker.mjs%2F`,
      `/runner/${PYODIDE_VERSION}%2Fworker.mjs`,
      `/RUNNER/${PYODIDE_VERSION}/worker.mjs`,
      `/runner/${PYODIDE_VERSION}/WORKER.MJS`,
      `/runner/${PYODIDE_VERSION}/worker.mjs/x`,
    ]) {
      const response = await request.get(spelled, { maxRedirects: 0 });
      expect(response.status(), spelled).toBe(404);
      expect(await response.text(), spelled).not.toContain("loadPyodide");
    }
    for (const same of [WORKER_URL, `${WORKER_URL}/`, `${WORKER_URL}?x=1`]) {
      const response = await request.get(same, { maxRedirects: 0 });
      expect(response.status(), same).toBe(200);
      expect(response.headers()["content-security-policy"], same).toBe(policy(originOf(baseURL)));
    }

    // The one redirect that is left: Next's server answers 308 to any address with a
    // doubled slash before anything of ours runs, and has no setting for it. It only
    // removes slashes, so it cannot lead out of the folder; that is pinned here.
    for (const [address, target] of [
      [`/pyodide/${PYODIDE_VERSION}//pyodide.mjs`, `${PYODIDE_BASE}pyodide.mjs`],
      ["/pyodide//example.test/x", "/pyodide/example.test/x"],
      ["/pyodide//api/health", "/pyodide/api/health"],
      [`/runner//${PYODIDE_VERSION}/worker.mjs`, WORKER_URL],
    ] as const) {
      const response = await request.get(address, { maxRedirects: 0 });
      expect(response.status(), address).toBe(308);
      expect(response.headers()["location"], address).toBe(target);
    }

    // Everywhere else a final slash is dropped by a redirect, as before this item.
    for (const [address, target] of [
      ["/en/sign-in/", "/en/sign-in"],
      ["/en/sign-in/?error=x", "/en/sign-in?error=x"],
      ["/api/health/", "/api/health"],
    ] as const) {
      const response = await request.get(address, { maxRedirects: 0 });
      expect(response.status(), address).toBe(308);
      expect(response.headers()["location"], address).toBe(target);
    }
  });

  test("the worker script: its policy with this site's origin, never cached, GET only, no cookie, no CORS", async ({
    request,
    baseURL,
  }) => {
    const response = await request.get(WORKER_URL, {
      maxRedirects: 0,
      headers: { Origin: "http://other.example.test", "X-Forwarded-Host": "other.example.test" },
    });
    expect(response.status()).toBe(200);
    const headers = response.headers();
    // One policy, exactly: the page policy from next.config.ts is replaced, not added.
    expect(headers["content-security-policy"]).toBe(policy(originOf(baseURL)));
    expect(headers["content-type"]).toBe("text/javascript");
    expect(headers["cache-control"]).toBe("no-cache");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["set-cookie"]).toBeUndefined();
    expect(Object.keys(headers).filter((name) => name.startsWith("access-control"))).toEqual([]);
    expect(JSON.stringify(headers)).not.toContain("other.example.test");
    expect(await response.text()).toContain(`const BASE = "${PYODIDE_BASE}";`);

    for (const method of ["post", "put", "delete", "patch"] as const) {
      const refused = await request[method](WORKER_URL, { maxRedirects: 0 });
      expect(refused.status(), method).toBe(405);
    }
  });

  test("the probe script: its exact address, with the worker's policy and headers; nothing else answers", async ({
    request,
    baseURL,
  }) => {
    for (const same of [PROBE_URL, `${PROBE_URL}/`]) {
      const response = await request.get(same, {
        maxRedirects: 0,
        headers: { Origin: "http://other.example.test", "X-Forwarded-Host": "other.example.test" },
      });
      expect(response.status(), same).toBe(200);
      const headers = response.headers();
      // One policy, exactly the worker's: the page policy's rule leaves this address out.
      expect(headers["content-security-policy"], same).toBe(policy(originOf(baseURL)));
      expect(headers["content-type"]).toBe("text/javascript");
      expect(headers["cache-control"]).toBe("no-cache");
      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(headers["set-cookie"]).toBeUndefined();
      expect(Object.keys(headers).filter((name) => name.startsWith("access-control"))).toEqual([]);
      expect(await response.text()).toContain("export async function probe() {");
    }
    for (const spelled of [
      `/runner/${PYODIDE_VERSION.replaceAll(".", "%2E")}/probe.mjs`,
      `/runner/${PYODIDE_VERSION}/probe%2Emjs`,
      `/runner/${PYODIDE_VERSION}/probe.mjs%2F`,
      `/RUNNER/${PYODIDE_VERSION}/probe.mjs`,
      `/runner/${PYODIDE_VERSION}/PROBE.MJS`,
      `/runner/${PYODIDE_VERSION}/probe.mjs/x`,
      "/runner/314.0.7/probe.mjs",
      "/runner/latest/probe.mjs",
    ]) {
      const response = await request.get(spelled, { maxRedirects: 0 });
      expect(response.status(), spelled).toBe(404);
      expect(await response.text(), spelled).not.toContain("probe()");
    }
    for (const method of ["post", "put", "delete", "patch"] as const) {
      expect((await request[method](PROBE_URL, { maxRedirects: 0 })).status(), method).toBe(405);
    }
  });

  test("every page: nosniff, a referrer policy, and no framing", async ({ request }) => {
    for (const address of [
      "/en/sign-in",
      "/ru/dev/runner",
      "/en/no-such-page",
      "/api/health",
      // Under /runner/, everything but the worker's script itself is a page like any other.
      "/runner/nothing-here",
      `/runner/${PYODIDE_VERSION}/other.mjs`,
    ]) {
      const headers = (await request.get(address)).headers();
      expect(headers["x-content-type-options"], address).toBe("nosniff");
      expect(headers["referrer-policy"], address).toBe("strict-origin-when-cross-origin");
      expect(headers["content-security-policy"], address).toBe("frame-ancestors 'none'");
      expect(headers["x-frame-options"], address).toBe("DENY");
    }

    // Next matches a header rule without regard to case, so these two spellings are left
    // out of the frame-ancestors rule with the worker's script. They are "not found" pages
    // all the same, and must not be framed: the older header covers them.
    for (const address of [
      `/RUNNER/${PYODIDE_VERSION}/worker.mjs`,
      `/runner/${PYODIDE_VERSION}/WORKER.MJS`,
    ]) {
      const response = await request.get(address, { maxRedirects: 0 });
      expect(response.status(), address).toBe(404);
      expect(response.headers()["x-frame-options"], address).toBe("DENY");
      expect(response.headers()["x-content-type-options"], address).toBe("nosniff");
    }

    // The exemption is the two scripts' exact addresses, not a prefix (qa on #92): what only
    // starts like them carries the page policy, and the scripts' own "not found" (another
    // version) carries it too, set by their route.
    for (const address of [
      `/runner/${PYODIDE_VERSION}/probe.mjs/x`,
      `/runner/${PYODIDE_VERSION}/worker.mjs/x`,
      `/runner/${PYODIDE_VERSION}/probe.mjsx`,
      `/runner/${PYODIDE_VERSION}/worker.mjsx`,
      `/runner/${PYODIDE_VERSION}/probe.mjs.map`,
      `/runner/${PYODIDE_VERSION}/worker.mjs.map`,
      "/runner/314.0.7/probe.mjs",
      "/runner/314.0.7/worker.mjs",
    ]) {
      const response = await request.get(address, { maxRedirects: 0 });
      expect(response.status(), address).toBe(404);
      expect(response.headers()["content-security-policy"], address).toBe("frame-ancestors 'none'");
    }
  });

  test("copying Pyodide's files leaves the working tree as it was", () => {
    const status = execFileSync("git", ["status", "--porcelain", "--", "public", "scripts"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(status.split("\n").filter((line) => line.includes("pyodide/"))).toEqual([]);
    const ignored = execFileSync("git", ["check-ignore", `public/pyodide/${PYODIDE_VERSION}`], {
      cwd: root,
      encoding: "utf8",
    });
    expect(ignored.trim()).toBe(`public/pyodide/${PYODIDE_VERSION}`);
  });
});

test.describe("one build, promoted", () => {
  // Local runs use the production build too (playwright.config.ts), so this runs everywhere.
  test("started as production with another origin: the policy names that origin, and /dev/runner is 404", async ({
    baseURL,
  }, testInfo) => {
    test.setTimeout(120_000);
    const port = Number(new URL(baseURL ?? "").port) + 50 + testInfo.parallelIndex;
    const promoted = "https://promoted.example.test";
    const server = spawn(
      process.execPath,
      [path.join(root, "node_modules/next/dist/bin/next"), "start", "-p", String(port)],
      {
        cwd: root,
        stdio: "ignore",
        env: {
          ...process.env,
          APP_ENV: "production",
          APP_ORIGIN: promoted,
          AUTH_URL: promoted,
          SIGN_IN_LIMIT_KEY: randomBytes(32).toString("hex"), // made per run, never committed
          CLIENT_IP_HEADER: "x-forwarded-for",
          PORT: String(port),
          MAGIC_LINK_DIR: "",
          TEST_NOW: "",
          CONTENT_DIR: "",
        },
      },
    );
    const at = `http://localhost:${port}`;
    try {
      await expect
        .poll(
          () =>
            fetch(`${at}/api/health`).then(
              (r) => r.status,
              () => 0,
            ),
          { timeout: 60_000 },
        )
        .toBe(200);

      // The build was made for baseURL's origin; the header shows the one it was started with.
      const worker = await fetch(`${at}${WORKER_URL}`, { redirect: "manual" });
      expect(worker.status).toBe(200);
      expect(worker.headers.get("content-security-policy")).toBe(policy(promoted));
      expect(worker.headers.get("content-security-policy")).not.toContain("localhost");

      // A Host header the site does not own changes nothing either.
      const forged = await fetch(`${at}${WORKER_URL}`, {
        redirect: "manual",
        headers: { "X-Forwarded-Host": "evil.example.test", Forwarded: "host=evil.example.test" },
      });
      expect(forged.headers.get("content-security-policy")).toBe(policy(promoted));

      // The probe script is for development and test only: the same build, started as
      // production, does not answer it (decided on the request, not when it was built).
      const probe = await fetch(`${at}${PROBE_URL}`, { redirect: "manual" });
      expect(probe.status).toBe(404);
      expect(probe.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
      expect(await probe.text()).not.toContain("probe()");
      const probeModule = await fetch(`${at}${PROBE_MODULE_URL}`, { redirect: "manual" });
      expect(probeModule.status).toBe(404);
      expect(await probeModule.text()).not.toContain("export default");

      for (const locale of ["en", "ru", "uz"]) {
        const page = await fetch(`${at}/${locale}/dev/runner`, { redirect: "manual" });
        expect(page.status, locale).toBe(404);
        const html = await page.text();
        expect(html, locale).not.toContain(WORKER_URL);
        expect(html, locale).not.toContain("__run_job");
      }
    } finally {
      server.kill("SIGTERM");
      await new Promise((resolve) => server.once("exit", resolve));
    }
  });
});
