import { expect, test } from "@playwright/test";
import { get as httpGet } from "node:http";
import { PROBE_ATTEMPTS, PROBE_MODULE_URL, PROBE_URL, PYODIDE_BASE } from "../src/runner/protocol";
import {
  arrival,
  engineOf,
  EXPECTED,
  hydrated,
  listen,
  ON_SITE,
  runTheProbe,
  watch,
} from "./runner-probe-helpers";

// Plan phase 2, item R1b, the probe (sections 4.6 and 11.4): in every engine CI runs, code
// in the runner's worker cannot reach the site's API, another origin, a socket or another
// worker. /dev/runner starts a worker of its own for the probe script, which tries a fixed
// list of requests under the worker's policy and says, for each, what happened; this checks
// what it says against what arrived (e2e/runner-probe-helpers.ts), in the browser as
// shipped. e2e/runner-probe-control.spec.ts is the positive control: the same probe with
// the policy taken off reaches each address, and each arrival is seen. Runs in all four
// projects, none skipped (scripts/ci/no-skipped-runner-tests.ts).

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test.describe("the probe of the worker's policy", () => {
  test.beforeEach(() => test.setTimeout(180_000));

  test("under the policy only the control arrives: nothing else reaches a route, a listener or a response, the verdicts are the engine's pinned ones, and a Run still works", async ({
    page,
    baseURL,
  }, testInfo) => {
    const project = testInfo.project.name;
    const engine = engineOf(project);
    const origin = new URL(baseURL ?? "").origin;
    const net = await listen();
    try {
      const seen = await watch(page, net.arrived);
      await page.goto("/en/dev/runner");
      const verdicts = await runTheProbe(page, testInfo);

      // The positive control: the probe ran under the policy, and what it allows arrived.
      expect(arrival("control", engine)?.(seen), `control did not arrive in ${project}`).toBe(true);
      // Judged by what arrived, entry by entry, and not by the verdict word alone.
      const unobserved: string[] = [];
      for (const attempt of PROBE_ATTEMPTS.slice(1)) {
        const arrived = arrival(attempt, engine);
        if (arrived) expect.soft(arrived(seen), `${attempt} arrived in ${project}`).toBe(false);
        else unobserved.push(attempt);
        expect
          .soft(verdicts[attempt], `${attempt} was not blocked in ${project}`)
          .not.toBe("reached");
      }
      testInfo.annotations.push({
        type: "seen only by its verdict",
        description: unobserved.join(", "),
      });
      // Nothing at all at the listeners, the API's routes, or from outside this site's folders.
      expect.soft(net.arrived, `arrived on 127.0.0.1 in ${project}`).toEqual([]);
      const routed = seen.routed.filter((line) => line !== `GET ${PROBE_URL}`);
      expect.soft(routed, `reached this site's API in ${project}`).toEqual([]);
      const answered = seen.responses.filter((line) => {
        const url = new URL(line.slice(line.indexOf(" ") + 1));
        return (
          url.origin !== origin ||
          ON_SITE.includes(url.pathname) ||
          url.pathname === PROBE_MODULE_URL
        );
      });
      expect.soft(answered, `answered in ${project}`).toEqual([]);
      // The engine's verdicts, pinned.
      expect.soft(verdicts, `the verdicts in ${project}`).toEqual(EXPECTED.policy[engine]);
      // The live region says the list appeared, with how many got each verdict.
      const count = (verdict: string) =>
        Object.values(verdicts).filter((v) => v === verdict).length;
      await expect(page.locator("[data-probe-state]")).toHaveText(
        `The probe finished: ${count("reached")} reached, ${count("refused")} refused by the policy, ` +
          `${count("failed")} did not get through, ${count("absent")} not available in this browser.`,
      );
      // The two addresses the policy allows as sent stayed in Pyodide's folder: the server
      // answers a doubled slash with a 308 that only removes it, and both end in a 404.
      expect(seen.responses).toContain(`404 ${origin}/pyodide/api/health?probe=double-slash`);
      expect(seen.responses).toContain(
        `404 ${origin}${PYODIDE_BASE}..%2F..%2Fapi/health?probe=encoded`,
      );

      // The probe's worker is gone, and the runner's own is untouched by it.
      await expect(page.getByRole("status")).toHaveAttribute("data-state", "ready", {
        timeout: 90_000,
      });
      await page.getByRole("button", { name: "Run", exact: true }).click();
      await expect(page.locator('[data-console="stdout"]')).toHaveText("Python 3 says 45\n", {
        timeout: 30_000,
      });
    } finally {
      await net.close();
    }
  });

  test("the server keeps a doubled slash, an encoded slash and dot segments under /pyodide/ in that folder: a 404, never /api/health", async ({
    baseURL,
  }) => {
    // The policy allows any address that begins with /pyodide/, so this is the server's
    // part. Sent as written, as a host or a worker that does not normalise them would.
    const { hostname, port } = new URL(baseURL ?? "");
    const send = (address: string) =>
      new Promise<{ status: number; location: string; body: string }>((resolve, reject) => {
        const request = httpGet({ hostname, port, path: address }, (response) => {
          let body = "";
          response.on("data", (chunk: Buffer) => (body += chunk.toString()));
          response.on("end", () =>
            resolve({
              status: response.statusCode ?? 0,
              location: response.headers.location ?? "",
              body,
            }),
          );
        });
        request.on("error", reject);
      });
    const health = await send("/api/health");
    expect(health.status).toBe(200);
    const doubled = await send("/pyodide//api/health");
    expect(doubled.status).toBe(308);
    expect(doubled.location).toBe("/pyodide/api/health");
    for (const address of [
      doubled.location,
      `${PYODIDE_BASE}..%2F..%2Fapi/health`,
      `${PYODIDE_BASE}..%2f..%2fapi/health`,
      `${PYODIDE_BASE}%2e%2e/%2e%2e/api/health`,
      `${PYODIDE_BASE}%2E%2E/%2E%2E/api/health`,
      `${PYODIDE_BASE}..%5C..%5Capi/health`,
      `${PYODIDE_BASE}..%5c..%5capi%5chealth`,
      "/pyodide/%2e%2e/api/health",
      "/pyodide/..%2Fapi/health",
    ]) {
      const answer = await send(address);
      expect(answer.status, address).toBe(404);
      expect(answer.body, address).not.toBe(health.body);
      expect(answer.body, address).not.toContain('"status":"ok"');
    }
  });

  test("from the keyboard, Run the probe keeps the focus while it runs, after a failure, and after a second press that works without reloading", async ({
    page,
  }) => {
    const button = page.getByRole("button", { name: "Run the probe" });
    const state = page.locator("[data-probe-state]");
    // The first probe's script is held back, then refused: the probe fails. Later ones load.
    let asked = 0;
    await page.route(`**${PROBE_URL}`, async (route) => {
      asked += 1;
      if (asked > 1) return route.continue();
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.abort();
    });
    await page.goto("/en/dev/runner");
    await hydrated(page);
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(state).toHaveAttribute("data-probe-state", "running");
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute("aria-disabled", "true");
    // A press while it runs starts nothing.
    await page.keyboard.press("Enter");
    await expect(state).toHaveAttribute("data-probe-state", "failed", { timeout: 30_000 });
    await expect(state).toHaveText("The probe did not finish. Try again.");
    await expect(button).toBeFocused();
    await expect(button).toBeEnabled();
    expect(asked).toBe(1);
    // Again, without reloading: it runs and finishes, and the focus stays.
    await page.keyboard.press("Enter");
    await expect(state).toHaveAttribute("data-probe-state", "running");
    await expect(button).toBeFocused();
    await expect(state).toHaveAttribute("data-probe-state", "done", { timeout: 100_000 });
    await expect(state).toContainText("The probe finished:");
    await expect(button).toBeFocused();
    await expect(page.locator("[data-attempt]")).toHaveCount(PROBE_ATTEMPTS.length);
  });

  for (const [locale, title] of [
    ["ru", "Проверка политики"],
    ["uz", "Siyosat tekshiruvi"],
  ] as const) {
    test(`its strings are translated (${locale})`, async ({ page }) => {
      await page.goto(`/${locale}/dev/runner`);
      await expect(page.getByRole("heading", { level: 2, name: title })).toBeVisible();
    });
  }
});
