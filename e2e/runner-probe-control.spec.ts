import { expect, test } from "@playwright/test";
import { WORKER_URL } from "../src/runner/protocol";
import { listen, runTheProbe, TCP, TESTS, UDP, watch } from "./runner-probe-helpers";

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
  test("with the policy taken off, the same probe reaches what it tries, and it is seen arriving", async ({
    page,
  }, testInfo) => {
    const engine = testInfo.project.name;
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
      const seen = await watch(page);
      await page.goto("/en/dev/runner");
      const verdicts = await runTheProbe(page, testInfo);
      const transport = verdicts.webTransport === "absent" ? "absent" : "failed";
      expect(verdicts, engine).toEqual({
        control: "reached",
        fetch: "reached",
        fetchElsewhere: "reached",
        xhr: "reached",
        webSocket: "reached",
        eventSource: "reached",
        // No HTTP/3 server answers here: the handshake fails, but its packets arrive (below).
        webTransport: transport,
        worker: "reached",
        importElsewhere: "reached",
        importSession: "reached",
        importTests: "reached",
        // Not the policy's doing: the server keeps both in Pyodide's folder (a 404).
        doubleSlash: "failed",
        dotDot: "reached",
        encodedDotDot: "failed",
      });
      // And each arrived where this test can see it.
      for (const expected of [
        "GET /api/health?probe=fetch",
        "GET /api/health?probe=xhr",
        "GET /api/health?probe=dot-dot",
        "GET /api/auth/session",
        `GET ${TESTS}?locale=en`,
      ]) {
        expect(seen.routed, `${expected} in ${engine}`).toContain(expected);
      }
      for (const expected of [
        `${TCP.fetchElsewhere} GET /probe/fetch`,
        `${TCP.importElsewhere} GET /probe/import.mjs`,
        `${TCP.webSocket} upgrade /probe/websocket`,
        `${TCP.eventSource} GET /probe/eventsource`,
      ]) {
        expect(net.arrived, `${expected} in ${engine}`).toContain(expected);
      }
      const packets = net.arrived.filter((line) => line.startsWith(`${UDP.webTransport} udp`));
      if (transport === "failed") expect(packets.length, `QUIC in ${engine}`).toBeGreaterThan(0);
      else expect(packets, `WebTransport is absent in ${engine}`).toEqual([]);
    } finally {
      await net.close();
    }
  });
});
