import http from "node:http";
import type { AddressInfo } from "node:net";
import { test as base } from "@playwright/test";

/**
 * A gate the journey holds between the browser and the site: an HTTP proxy in the test's own
 * process, set as the browser context's proxy, that forwards every request unchanged and,
 * while told to, answers a lesson's code saves itself with a 503, so they never reach the site.
 * It notes the code of every save it sees, refused or forwarded.
 *
 * Why not `context.setOffline` or `context.route`: the save a tab sends as it closes (a
 * `keepalive` fetch) is not held by either in Chromium. In CI run 49072545084 such a save, sent
 * while the context was offline, reached the site once the context was back online; locally,
 * with an aborting `context.route`, it reached the site every time and the route never saw it.
 * A proxy is the browser's own network path, so the closing save goes through the gate like any
 * other request. Chromium sends loopback through a context's proxy because Playwright adds
 * `<-loopback>` to the bypass list. Only the Chromium projects use it (desktop and mobile).
 */
export type SiteGate = {
  /** The proxy's address. */
  readonly url: string;
  /** From now on, the lesson's code saves are answered by the gate and never reach the site. */
  refuseSaves(): void;
  /** From now on, every request reaches the site again. */
  open(): void;
  /** The code of each save the gate refused, in order. */
  readonly refused: string[];
  /** The code of each save the gate let through to the site, in order. */
  readonly forwarded: string[];
};

const isCodeSave = (method: string | undefined, pathname: string) =>
  method === "POST" && /^\/api\/courses\/[^/]+\/lessons\/\d+\/code$/.test(pathname);

/** The code a save sent, or the raw body when it is not the page's JSON. */
function codeOf(body: string): string {
  try {
    const value: unknown = JSON.parse(body);
    if (typeof value === "object" && value !== null && "code" in value) {
      const { code } = value as { code: unknown };
      if (typeof code === "string") return code;
    }
  } catch {
    // Not JSON: noted as it came.
  }
  return body;
}

export const test = base.extend<{ gate: SiteGate }>({
  gate: async ({}, provide) => {
    let refusing = false;
    const refused: string[] = [];
    const forwarded: string[] = [];
    const server = http.createServer((request, response) => {
      // A proxy is asked for the whole address: http://localhost:<port>/path.
      const target = new URL(request.url ?? "/");
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const body = Buffer.concat(chunks);
        if (isCodeSave(request.method, target.pathname)) {
          (refusing ? refused : forwarded).push(codeOf(body.toString("utf8")));
          if (refusing) {
            response.writeHead(503, { "content-type": "text/plain" }).end("refused by the test");
            return;
          }
        }
        const onward = http.request(
          {
            host: target.hostname,
            port: target.port,
            path: target.pathname + target.search,
            method: request.method,
            headers: request.headers,
          },
          (answer) => {
            response.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(response);
          },
        );
        onward.on("error", () => response.destroy());
        onward.end(body);
      });
    });
    await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
    const { port } = server.address() as AddressInfo;
    await provide({
      url: `http://127.0.0.1:${port}`,
      refuseSaves: () => void (refusing = true),
      open: () => void (refusing = false),
      refused,
      forwarded,
    });
    server.closeAllConnections();
    await new Promise((closed) => server.close(closed));
  },
  // The context the journey's page lives in goes through the gate.
  proxy: async ({ gate }, provide) => provide({ server: gate.url }),
});
