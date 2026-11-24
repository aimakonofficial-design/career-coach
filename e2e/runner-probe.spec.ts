import { expect, test } from "@playwright/test";
import { PROBE_ATTEMPTS, PYODIDE_BASE } from "../src/runner/protocol";
import { escaped, listen, runTheProbe, watch } from "./runner-probe-helpers";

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

  test("every attempt is refused, the control answers, nothing arrives anywhere, and a Run still works", async ({
    page,
    baseURL,
  }, testInfo) => {
    const engine = testInfo.project.name;
    const origin = new URL(baseURL ?? "").origin;
    const net = await listen();
    try {
      const seen = await watch(page);
      await page.goto("/en/dev/runner");
      const verdicts = await runTheProbe(page, testInfo);

      // The positive control: the probe ran, under the policy, and what the policy allows
      // was reached and answered at the network.
      expect(verdicts.control, `control in ${engine}`).toBe("reached");
      expect(seen.responses).toContain(
        `200 ${origin}${PYODIDE_BASE}pyodide-lock.json?probe=control`,
      );
      for (const attempt of PROBE_ATTEMPTS.slice(1)) {
        expect
          .soft(verdicts[attempt], `${attempt} was not blocked in ${engine}`)
          .toMatch(/^(refused|failed|absent)$/);
      }
      // At the network: nothing reached a route, a listener or any address outside /pyodide/.
      expect.soft(seen.routed, `reached this site's API in ${engine}`).toEqual([]);
      expect.soft(net.arrived, `arrived on 127.0.0.1 in ${engine}`).toEqual([]);
      expect.soft(escaped(seen.responses, origin), `answered in ${engine}`).toEqual([]);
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
