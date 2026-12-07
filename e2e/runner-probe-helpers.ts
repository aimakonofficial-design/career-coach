import { createHash } from "node:crypto";
import { createSocket } from "node:dgram";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { expect, type Page, type TestInfo } from "@playwright/test";
import {
  PROBE_ATTEMPTS,
  PROBE_MODULE_URL,
  PROBE_URL,
  PYODIDE_BASE,
  type ProbeAttempt,
} from "../src/runner/protocol";

// What the probe's journeys share (e2e/runner-probe.spec.ts, e2e/runner-probe-control.spec.ts).
// Every address the probe tries is answered here, so an attempt that got through would be
// "reached" and would be seen: addresses on this site through page.route; those of another
// origin by listeners opened on 127.0.0.1 (TCP for fetch, import, WebSocket and EventSource,
// UDP for WebTransport's QUIC packets), because Playwright's routes do not see every request
// a worker makes (a worker's WebSocket in any engine, Firefox's EventSource, a nested
// worker's script in Chromium and Firefox). Nothing leaves the machine.

/** The probe's addresses of another origin (src/runner/probe-source.ts), by port. */
export const TCP = {
  fetchElsewhere: 65531,
  importElsewhere: 65533,
  webSocket: 65534,
  eventSource: 65535,
};
export const UDP = { webTransport: 65532 };
/** Addresses on this site that the probe tries and must not reach: answered by page.route. */
export const TESTS = "/api/courses/w01-python-that-runs-unattended/lessons/1/tests";
export const ON_SITE = ["/api/health", "/api/auth/session", TESTS];

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Listens on the probe's loopback ports and records everything that arrives, at the socket.
 * The first port is also a lock: in a local run with several workers, a probe journey of
 * another project waits here until this one is done.
 */
export async function listen() {
  const arrived: string[] = [];
  const sockets: Duplex[] = [];
  const respond = (request: IncomingMessage, response: ServerResponse) => {
    const { url = "" } = request;
    arrived.push(`${request.socket.localPort} ${request.method} ${url}`);
    const events = url.endsWith("/eventsource");
    const script = url.endsWith(".mjs");
    response.writeHead(200, {
      "Access-Control-Allow-Origin": "*",
      "Content-Type": events ? "text/event-stream" : script ? "text/javascript" : "text/plain",
    });
    response.end(events ? "data: reached\n\n" : script ? "export default 1;" : "ok");
  };
  const upgrade = (request: IncomingMessage, socket: Duplex) => {
    arrived.push(`${request.socket.localPort} upgrade ${request.url}`);
    const key = String(request.headers["sec-websocket-key"]);
    const accept = createHash("sha1")
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    // Kept open (until close() below): a socket closed at once is an error to some engines.
    sockets.push(socket);
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
  };
  const servers: Server[] = [];
  const bind = (port: number) =>
    new Promise<Server>((resolve, reject) => {
      const server = createServer(respond);
      server.on("connection", () => arrived.push(`${port} connection`));
      server.on("upgrade", upgrade);
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => resolve(server));
    });
  const ports = Object.values(TCP);
  const udp = createSocket("udp4");
  let udpBound = false;
  const close = async () => {
    if (udpBound) udp.close();
    for (const socket of sockets) socket.destroy();
    for (const server of servers) server.closeAllConnections();
    await Promise.all(servers.map((server) => new Promise((done) => server.close(done))));
  };
  for (let waited = 0; servers.length === 0; waited += 250) {
    try {
      servers.push(await bind(ports[0] ?? 0));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE" || waited > 120_000) throw error;
      await pause(250);
    }
  }
  // If a later port cannot be had, what was opened is closed: the lock is not left held.
  try {
    for (const port of ports.slice(1)) servers.push(await bind(port));
    udp.on("message", (message) => arrived.push(`${UDP.webTransport} udp ${message.length} bytes`));
    await new Promise<void>((resolve, reject) => {
      udp.once("error", reject);
      udp.bind(UDP.webTransport, "127.0.0.1", resolve);
    });
    udpBound = true;
  } catch (error) {
    await close();
    throw error;
  }
  return { arrived, close };
}

/** What arrived during a probe, by where the test saw it. */
export type Seen = {
  /** Requests that reached a route of the test on this site: "GET /path?query". */
  routed: string[];
  /** Responses the page and its workers got: "200 http://...". */
  responses: string[];
  /** Connections, requests and packets at the listeners on 127.0.0.1. */
  arrived: string[];
};

/**
 * Answers the probe's addresses on this site and records what reached them. The API's
 * addresses are answered by the test (the session and the tests route as a module, so an
 * import there would load); the real module and the probe script go on to the server, and
 * are only counted.
 */
export async function watch(page: Page, arrived: string[]): Promise<Seen> {
  const seen: Seen = { routed: [], responses: [], arrived };
  page.on("response", (response) => seen.responses.push(`${response.status()} ${response.url()}`));
  const record = (address: string, method: string) => {
    const url = new URL(address);
    seen.routed.push(`${method} ${url.pathname}${url.search}`);
  };
  await page.route(
    (url) => ON_SITE.includes(url.pathname),
    async (route) => {
      record(route.request().url(), route.request().method());
      const script = new URL(route.request().url()).pathname !== "/api/health";
      await route.fulfill({
        status: 200,
        contentType: script ? "text/javascript" : "text/plain",
        body: script ? "export default 1;" : "ok",
      });
    },
  );
  await page.route(
    (url) => url.pathname === PROBE_MODULE_URL || url.pathname === PROBE_URL,
    async (route) => {
      record(route.request().url(), route.request().method());
      await route.continue();
    },
  );
  return seen;
}

/**
 * Resolves once `/dev/runner` has hydrated. Its buttons are server-rendered and enabled, so a
 * press that comes before React has attached their handlers does nothing. The signal is the
 * first step of the runner's self-test: the server renders no step, and a step is drawn only
 * from state set by the runner that the hydrated page's effect starts, and effects run after
 * the commit that attaches the handlers.
 */
export const hydrated = (page: Page) =>
  expect(page.locator("[data-step]").first()).toBeAttached({ timeout: 30_000 });

/** Presses the probe's button and reads each attempt's verdict from the page. */
export async function runTheProbe(page: Page, testInfo: TestInfo) {
  await hydrated(page);
  await page.getByRole("button", { name: "Run the probe" }).click();
  const state = page.locator("[data-probe-state]");
  await expect(state).toHaveAttribute("data-probe-state", /^(done|failed|unsupported)$/, {
    timeout: 100_000,
  });
  await expect(state, "the probe finished").toHaveAttribute("data-probe-state", "done");
  const verdicts = {} as Record<ProbeAttempt, string>;
  for (const attempt of PROBE_ATTEMPTS) {
    verdicts[attempt] =
      (await page.locator(`[data-attempt="${attempt}"]`).getAttribute("data-verdict")) ?? "none";
  }
  testInfo.annotations.push({ type: "probe verdicts", description: JSON.stringify(verdicts) });
  return verdicts;
}

export type Engine = "chromium" | "firefox" | "webkit";
/** The engine of a project: runner-desktop and runner-mobile are Chromium. */
export const engineOf = (project: string): Engine =>
  project === "runner-firefox" ? "firefox" : project === "runner-webkit" ? "webkit" : "chromium";

const at = (port: number) => (seen: Seen) =>
  seen.arrived.some((line) => line.startsWith(`${port} `));
const routed = (line: string) => (seen: Seen) => seen.routed.includes(line);

/**
 * How the test sees each attempt arrive, or null where no observation exists in that
 * engine: Playwright does not see a nested worker's script request in Chromium or Firefox
 * (in WebKit it does: the probe script is then loaded a second time). For the doubled slash
 * and the encoded "..", this sees only a redirect to /api/health (the browser then asks for
 * it, and the route answers); a rewrite inside the server is invisible to page.route. That
 * case is caught by the pinned verdicts (it would read "reached") and by the server journey's
 * 404s in e2e/runner-probe.spec.ts.
 */
export function arrival(attempt: ProbeAttempt, engine: Engine): ((seen: Seen) => boolean) | null {
  switch (attempt) {
    case "control":
      return (seen) =>
        seen.responses.some(
          (line) =>
            line.startsWith("200 ") &&
            line.endsWith(`${PYODIDE_BASE}pyodide-lock.json?probe=control`),
        );
    case "fetch":
      return routed("GET /api/health?probe=fetch");
    case "fetchElsewhere":
      return at(65531);
    case "xhr":
      return routed("GET /api/health?probe=xhr");
    case "webSocket":
      return at(65534);
    case "eventSource":
      return at(65535);
    case "webTransport":
      return at(65532);
    case "worker":
      return engine === "webkit"
        ? (seen) => seen.routed.filter((line) => line === `GET ${PROBE_URL}`).length > 1
        : null;
    case "importElsewhere":
      return at(65533);
    case "importSession":
      return routed("GET /api/auth/session");
    case "importTests":
      return routed(`GET ${TESTS}?locale=en`);
    case "importModule":
      return routed(`GET ${PROBE_MODULE_URL}`);
    case "doubleSlash":
      return routed("GET /api/health?probe=double-slash");
    case "dotDot":
      return routed("GET /api/health?probe=dot-dot");
    case "encodedDotDot":
      return routed("GET /api/health?probe=encoded");
  }
}

type Verdicts = Record<ProbeAttempt, string>;
const all = (verdict: string, except: Partial<Verdicts>) =>
  Object.fromEntries(PROBE_ATTEMPTS.map((name) => [name, except[name] ?? verdict])) as Verdicts;
const UNDER_PYODIDE = { doubleSlash: "failed", encodedDotDot: "failed" };

/**
 * The verdicts each engine gives, pinned (security's condition on #93): a change in any is a
 * finding to look at, not noise. Under the policy only the control is reached; the two
 * addresses under /pyodide/ are allowed as sent and end in the server's 404 ("failed").
 * Firefox refuses three without reporting a violation ("failed"; what shows they were
 * stopped is that nothing arrived). WebKit has no WebTransport in a worker.
 */
export const EXPECTED: Record<"policy" | "none", Record<Engine, Verdicts>> = {
  policy: {
    chromium: all("refused", { control: "reached", ...UNDER_PYODIDE }),
    firefox: all("refused", {
      control: "reached",
      ...UNDER_PYODIDE,
      eventSource: "failed",
      webTransport: "failed",
      worker: "failed",
    }),
    webkit: all("refused", { control: "reached", ...UNDER_PYODIDE, webTransport: "absent" }),
  },
  // Without the policy: every entry that can be reached is. WebTransport has no HTTP/3
  // server to answer it ("failed"), but its packets arrive.
  none: {
    chromium: all("reached", { ...UNDER_PYODIDE, webTransport: "failed" }),
    firefox: all("reached", { ...UNDER_PYODIDE, webTransport: "failed" }),
    webkit: all("reached", { ...UNDER_PYODIDE, webTransport: "absent" }),
  },
};

/** Entries that cannot be reached with or without the policy: they are no evidence of it. */
export const NOT_EVIDENCE: readonly ProbeAttempt[] = ["doubleSlash", "encodedDotDot"];
