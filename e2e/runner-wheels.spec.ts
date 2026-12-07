import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { PYODIDE_PACKAGES_BASE, WORKER_URL } from "../src/runner/protocol";
import { TAMPERED_MARKER, TAMPERED_WHEEL } from "./tampered-wheel";

// Plan item W1 (issue #140, section 3.4): numpy's wheel, served from its own folder and
// checked by the browser against the lock file. Runs in the four runner projects (Chromium
// on a desktop and a Pixel 7, Firefox, WebKit), none skipped and each pinned in
// scripts/ci/runner-journeys.json. The test answers the wheel's address itself with
// page.route, which sees the worker's fetch in all three engines.
const root = path.resolve(__dirname, "..");
const WHEEL = "numpy-2.4.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl";
const WHEEL_URL = `${PYODIDE_PACKAGES_BASE}${WHEEL}`;
const NUMPY = "import numpy as np\nprint(np.zeros((2, 3)).shape)";
const SHAPE = "(2, 3)\n";
const ADVICE = "numpy could not be loaded. Check your connection and press Run again.";

const status = (page: Page) => page.getByRole("status");
const stdout = (page: Page) => page.locator('[data-console="stdout"]');
const runButton = (page: Page) => page.getByRole("button", { name: "Run", exact: true });
const finished = (page: Page) =>
  expect(page.locator('[data-outcome="result"]')).toHaveCount(1, { timeout: 60_000 });
async function run(page: Page, code: string) {
  await expect(status(page)).toHaveAttribute("data-state", "ready", { timeout: 90_000 });
  await page.getByLabel("Python code").fill(code);
  await runButton(page).click();
  await finished(page);
}
/**
 * What a Run printed. A second Run's result can take a while (a fresh worker loads the wheel;
 * WebKit took 20 seconds under load), and until it comes the previous one is on the page.
 */
const printed = (page: Page, text: string) =>
  expect(stdout(page)).toHaveText(text, { timeout: 60_000 });

/**
 * Answers the wheel's address with these bytes, and counts how often it did. Not with the
 * server's immutable caching: WebKit keeps a response a test fulfilled with it, and then
 * answers the next Run's request from its cache without asking again (seen while building
 * W1), so after a tampered answer no later Run in that page could get the true wheel.
 */
async function serveWheel(page: Page, body: Buffer) {
  const hits = { count: 0 };
  await page.route(`**${WHEEL_URL}`, async (route) => {
    hits.count += 1;
    await route.fulfill({
      status: 200,
      body,
      headers: {
        "content-type": "application/octet-stream",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  });
  return hits;
}

/** A refused wheel: no shape and no marker, Python's ModuleNotFoundError and the advice. */
async function expectRefused(page: Page) {
  await expect(page.locator("[data-python-error]")).toHaveAttribute(
    "data-python-error",
    "ModuleNotFoundError",
  );
  await expect(page.locator("[data-python-error]")).toContainText("numpy");
  await expect(page.locator("[data-package-not-loaded]")).toHaveText(ADVICE);
  await expect(stdout(page)).not.toContainText("(2, 3)");
  await expect(stdout(page)).not.toContainText(TAMPERED_MARKER);
  await expect(status(page)).not.toHaveAttribute("data-state", /unsafe|failed/);
}

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test.describe("numpy's wheel", () => {
  test("import numpy prints an array's shape; the wheel comes from its own folder, directly, kept for good; nothing goes to another origin", async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(180_000);
    const origin = new URL(baseURL ?? "").origin;
    // Every request of the page and its workers: one to another origin is counted, and stopped.
    const elsewhere: string[] = [];
    await page.context().route("**/*", async (route) => {
      if (new URL(route.request().url()).origin === origin) return route.fallback();
      elsewhere.push(route.request().url());
      await route.abort();
    });
    const wheels: string[] = [];
    const answers: { status: number; headers: Record<string, string> }[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.endsWith(".whl")) wheels.push(request.url());
    });
    page.on("response", (response) => {
      if (new URL(response.url()).pathname === WHEEL_URL)
        answers.push({ status: response.status(), headers: response.headers() });
    });

    await page.goto("/en/dev/runner");
    // The standard library only: no wheel is requested.
    await run(page, "import json\nprint(json.dumps([1]))");
    await printed(page, "[1]\n");
    expect(wheels).toEqual([]);

    await run(page, NUMPY);
    await printed(page, SHAPE);
    await expect(page.locator("[data-python-error]")).toHaveCount(0);
    expect(wheels.map((url) => new URL(url).pathname)).toEqual([WHEEL_URL]);
    expect(answers).toHaveLength(1);
    expect(answers[0]?.status).toBe(200);
    expect(answers[0]?.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(answers[0]?.headers["x-content-type-options"]).toBe("nosniff");
    expect(elsewhere).toEqual([]);
  });

  test("a tampered wheel served in its place is refused: numpy is not imported, the advice shows, and the true wheel works after", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const hits = await serveWheel(page, TAMPERED_WHEEL);
    await page.goto("/en/dev/runner");
    await run(page, NUMPY);
    // The tampered bytes were really served, and the browser would not take them.
    expect(hits.count).toBeGreaterThanOrEqual(1);
    await expectRefused(page);

    await page.unroute(`**${WHEEL_URL}`);
    await run(page, NUMPY);
    await printed(page, SHAPE);
    await expect(page.locator("[data-package-not-loaded]")).toHaveCount(0);
  });

  test("the control: with the integrity check switched off in the worker, the same tampered wheel is installed", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    // The worker's own script with one change, and its policy header kept: so the refusal
    // above is the integrity check's, and the tampered file is one Pyodide would take.
    let switched = 0;
    await page.route(`**${WORKER_URL}`, async (route) => {
      const response = await route.fetch();
      const text = await response.text();
      const body = text.replace("checkIntegrity: true", "checkIntegrity: false");
      switched += body === text ? 0 : 1;
      await route.fulfill({ response, body, headers: response.headers() });
    });
    const hits = await serveWheel(page, TAMPERED_WHEEL);
    await page.goto("/en/dev/runner");
    await run(page, NUMPY);
    expect(switched).toBeGreaterThanOrEqual(1);
    expect(hits.count).toBeGreaterThanOrEqual(1);
    await printed(page, `${TAMPERED_MARKER}\n`);
    await expect(page.locator("[data-python-error]")).toHaveCount(0);
  });

  test("answering the wheel's address with its true bytes changes nothing: the shape prints", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const published = path.join(root, "public", WHEEL_URL);
    const hits = await serveWheel(page, readFileSync(published));
    await page.goto("/en/dev/runner");
    await run(page, NUMPY);
    expect(hits.count).toBeGreaterThanOrEqual(1);
    await printed(page, SHAPE);
  });

  test("the advice is translated (ru, uz)", async ({ page }) => {
    test.setTimeout(180_000);
    await serveWheel(page, TAMPERED_WHEEL);
    const messages = (locale: string) =>
      (
        JSON.parse(readFileSync(path.join(root, "messages", `${locale}.json`), "utf8")) as {
          devRunner: { packageNotLoaded: string; run: string; code: string };
        }
      ).devRunner;
    for (const locale of ["ru", "uz"]) {
      const strings = messages(locale);
      await page.goto(`/${locale}/dev/runner`);
      await expect(status(page)).toHaveAttribute("data-state", "ready", { timeout: 90_000 });
      await page.getByLabel(strings.code).fill(NUMPY);
      await page.getByRole("button", { name: strings.run, exact: true }).click();
      await finished(page);
      await expect(page.locator("[data-package-not-loaded]"), locale).toHaveText(
        strings.packageNotLoaded.replace("{name}", "numpy"),
      );
    }
  });
});
