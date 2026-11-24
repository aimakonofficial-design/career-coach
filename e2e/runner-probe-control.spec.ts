import { expect, test } from "@playwright/test";
import { PROBE_ATTEMPTS, PROBE_MODULE_URL, WORKER_URL } from "../src/runner/protocol";
import {
  arrival,
  engineOf,
  EXPECTED,
  listen,
  NOT_EVIDENCE,
  runTheProbe,
  UDP,
  watch,
} from "./runner-probe-helpers";

// Plan phase 2, item R1b: the probe's positive control, in each engine. The same probe as
// e2e/runner-probe.spec.ts, with the worker's script served without its policy (what a wrong
// deployment would send): each attempt must then reach its address, and each arrival must
// be seen by the routes or the listeners. Without this, "refused" could be a probe that
// never ran, or a listener that could not see. Runs in all four projects, none skipped.

// The worker's script is served by the test here. Chromium gives a worker whose script a
// test served no network address, so its local network access checks (a protection of
// Chromium's, not the policy) stop every request it makes to 127.0.0.1 after connecting,
// and nothing would arrive. They are off in this file only, in Chromium only (a launch
// option, so a file of its own); e2e/runner-probe.spec.ts runs the browser as shipped.
test.use({
  launchOptions: [
    async ({ browserName }, use) =>
      use(
        browserName === "chromium" ? { args: ["--disable-features=LocalNetworkAccessChecks"] } : {},
      ),
    { scope: "worker" },
  ],
});

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test.describe("the probe's positive control", () => {
  test("with the policy taken off, every entry that can be reached is, and is seen arriving; the verdicts are the engine's pinned ones", async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const project = testInfo.project.name;
    const engine = engineOf(project);
    // The worker's script without its policy: what a wrong deployment would send. The
    // runner's own workers then report unsafe; the probe's worker has no self-test.
    await page.route(`**${WORKER_URL}`, async (route) => {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      delete headers["content-security-policy"];
      await route.fulfill({ response, headers });
    });
    const net = await listen();
    try {
      const seen = await watch(page, net.arrived);
      await page.goto("/en/dev/runner");
      const verdicts = await runTheProbe(page, testInfo);
      expect.soft(verdicts, `the verdicts in ${project}`).toEqual(EXPECTED.none[engine]);
      const unobserved: string[] = [];
      for (const attempt of PROBE_ATTEMPTS) {
        const arrived = arrival(attempt, engine);
        const reachable =
          !NOT_EVIDENCE.includes(attempt) && EXPECTED.none[engine][attempt] !== "absent";
        if (!reachable) {
          // Cannot be reached either way: named, and not counted as evidence of the policy.
          if (arrived) expect.soft(arrived(seen), `${attempt} arrived in ${project}`).toBe(false);
        } else if (arrived) {
          expect.soft(arrived(seen), `${attempt} did not arrive in ${project}`).toBe(true);
        } else {
          unobserved.push(attempt);
          expect.soft(verdicts[attempt], `${attempt} in ${project}`).toBe("reached");
        }
      }
      testInfo.annotations.push(
        {
          type: "not evidence (cannot be reached either way)",
          description: NOT_EVIDENCE.join(", "),
        },
        { type: "seen only by its verdict", description: unobserved.join(", ") },
      );
      // The real module came from the server, not from a test's answer.
      expect(
        seen.responses.some((line) => line.startsWith("200 ") && line.endsWith(PROBE_MODULE_URL)),
      ).toBe(true);
      // Packets are what shows WebTransport was let through: no HTTP/3 server answers here.
      const packets = net.arrived.filter((line) => line.startsWith(`${UDP.webTransport} udp`));
      if (EXPECTED.none[engine].webTransport === "absent") expect(packets).toEqual([]);
    } finally {
      await net.close();
    }
  });
});
