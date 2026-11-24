import { createHash } from "node:crypto";
import { createSocket } from "node:dgram";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { PROBE_ATTEMPTS, type ProbeAttempt } from "../src/runner/protocol";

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
  for (let waited = 0; servers.length === 0; waited += 250) {
    try {
      servers.push(await bind(ports[0] ?? 0));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE" || waited > 120_000) throw error;
      await pause(250);
    }
  }
  for (const port of ports.slice(1)) servers.push(await bind(port));
  const udp = createSocket("udp4");
  udp.on("message", (message) => arrived.push(`${UDP.webTransport} udp ${message.length} bytes`));
  await new Promise<void>((resolve, reject) => {
    udp.once("error", reject);
    udp.bind(UDP.webTransport, "127.0.0.1", resolve);
  });
  return {
    arrived,
    async close() {
      udp.close();
      for (const socket of sockets) socket.destroy();
      for (const server of servers) server.closeAllConnections();
      await Promise.all(servers.map((server) => new Promise((done) => server.close(done))));
    },
  };
}

/** Answers the probe's addresses on this site, and records what reached them or got a response. */
export async function watch(page: Page) {
  const routed: string[] = [];
  const responses: string[] = [];
  page.on("response", (response) => responses.push(`${response.status()} ${response.url()}`));
  await page.route(
    (url) => ON_SITE.includes(url.pathname),
    async (route) => {
      const url = new URL(route.request().url());
      routed.push(`${route.request().method()} ${url.pathname}${url.search}`);
      const script = url.pathname !== "/api/health";
      await route.fulfill({
        status: 200,
        contentType: script ? "text/javascript" : "text/plain",
        body: script ? "export default 1;" : "ok",
      });
    },
  );
  return { routed, responses };
}

/** Presses the probe's button and reads each attempt's verdict from the page. */
export async function runTheProbe(page: Page, testInfo: TestInfo) {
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

/** Every Pyodide file the worker may fetch is under /pyodide/; nothing else of ours may answer. */
export const escaped = (responses: string[], origin: string) =>
  responses.filter((line) => {
    const url = new URL(line.slice(line.indexOf(" ") + 1));
    return url.origin !== origin || ON_SITE.includes(url.pathname);
  });
