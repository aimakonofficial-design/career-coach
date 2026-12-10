import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// scripts/ci/lighthouse-lesson-cookie.cjs, run by Lighthouse CI before each address of
// lighthouserc.lesson.json: it gives the browser the session and, before the address is
// measured, has the server answer it once (issue #175; the architect's ruling of 2026-12-09):
// one fetch of the address with the session, which must be a 200, and for a lesson its tests
// route, any answer. Loaded here afresh with a fake browser and a fake fetch.
const script = path.resolve(import.meta.dirname, "../scripts/ci/lighthouse-lesson-cookie.cjs");
const require = createRequire(import.meta.url);
const TOKEN = "a".repeat(64);
const LESSON = "http://localhost:3000/ru/courses/w01-python-that-runs-unattended/lessons/2";
const PATH = "http://localhost:3000/en/path";

type Hook = (
  browser: { setCookie: (cookie: object) => Promise<void> },
  opts: { url: string },
) => Promise<void>;
function load(token: string | undefined): Hook {
  if (token === undefined) delete process.env.LIGHTHOUSE_SESSION_TOKEN;
  else process.env.LIGHTHOUSE_SESSION_TOKEN = token;
  delete require.cache[script];
  return require(script) as Hook;
}

/** Runs the hook for `url` with fetch answering `status` (or throwing), and records the order. */
async function warm(url: string, status: number | Error, hook = load(TOKEN)) {
  const order: string[] = [];
  const calls: [string, RequestInit][] = [];
  vi.stubGlobal("fetch", (address: URL | string, init: RequestInit) => {
    order.push(`fetch ${String(address)}`);
    calls.push([String(address), init]);
    if (status instanceof Error) return Promise.reject(status);
    return Promise.resolve(new Response("body", { status }));
  });
  const browser = {
    setCookie: (cookie: object) => {
      order.push(`cookie ${JSON.stringify(cookie)}`);
      return Promise.resolve();
    },
  };
  const result = await hook(browser, { url }).then(
    () => null,
    (error: unknown) => error as Error,
  );
  return { order, calls, error: result };
}

describe("scripts/ci/lighthouse-lesson-cookie.cjs", () => {
  // No test may reach a real server: one that calls the hook without its own fake fails here.
  beforeEach(() => {
    vi.stubGlobal("fetch", () => {
      throw new Error("a test sent a request without its own fake fetch");
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.LIGHTHOUSE_SESSION_TOKEN;
  });

  it("takes the token from the environment once, and removes it there", () => {
    load(TOKEN);
    expect(process.env.LIGHTHOUSE_SESSION_TOKEN).toBeUndefined();
  });

  it("sets the cookie, then fetches a lesson address with the session, then its tests route", async () => {
    const { order, calls, error } = await warm(LESSON, 200);
    expect(error).toBeNull();
    expect(order[0]).toMatch(/^cookie /);
    expect(order.slice(1)).toEqual([
      `fetch ${LESSON}`,
      "fetch http://localhost:3000/api/courses/w01-python-that-runs-unattended/lessons/2/tests?locale=ru",
    ]);
    for (const [, init] of calls) {
      expect(init.redirect).toBe("manual");
      expect(init.headers).toEqual({ cookie: `authjs.session-token=${TOKEN}` });
    }
  });

  it("fetches a path address once, and asks no tests route", async () => {
    const { order, error } = await warm(PATH, 200);
    expect(error).toBeNull();
    expect(order.slice(1)).toEqual([`fetch ${PATH}`]);
  });

  it.each([302, 307, 404, 500])(
    "fails when the address answers %i, naming no token",
    async (status) => {
      const { error, order } = await warm(LESSON, status);
      expect(error?.message).toBe(
        `Warm-up: /ru/courses/w01-python-that-runs-unattended/lessons/2 answered ${status}, not 200`,
      );
      expect(error?.message).not.toContain(TOKEN);
      // The tests route is not asked after a failed warm-up.
      expect(order.filter((line) => line.startsWith("fetch"))).toHaveLength(1);
    },
  );

  it("accepts any answer of the tests route, but not a network error", async () => {
    let n = 0;
    vi.stubGlobal("fetch", () =>
      Promise.resolve(new Response("", { status: n++ === 0 ? 200 : 403 })),
    );
    const browser = { setCookie: () => Promise.resolve() };
    await expect(load(TOKEN)(browser, { url: LESSON })).resolves.toBeUndefined();
    const failed = await warm(PATH, new TypeError("fetch failed"));
    expect(failed.error?.message).toBe("fetch failed");
  });

  it("bounds each request with a timeout signal", async () => {
    const { calls } = await warm(LESSON, 200);
    expect(calls).toHaveLength(2);
    for (const [, init] of calls) expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ["the address", LESSON, 0, "/ru/courses/w01-python-that-runs-unattended/lessons/2"],
    ["the tests route", LESSON, 1, "/api/courses/w01-python-that-runs-unattended/lessons/2/tests"],
    ["a path address", PATH, 0, "/en/path"],
  ])("fails by name when %s times out, naming no token", async (_, url, which, named) => {
    let n = 0;
    vi.stubGlobal("fetch", () =>
      n++ === which
        ? Promise.reject(
            new DOMException("The operation was aborted due to timeout", "TimeoutError"),
          )
        : Promise.resolve(new Response("", { status: 200 })),
    );
    const browser = { setCookie: () => Promise.resolve() };
    const error = await load(TOKEN)(browser, { url }).then(
      () => null,
      (thrown: unknown) => thrown as Error,
    );
    expect(error?.message).toBe(`Warm-up: ${named} timed out after 30 s`);
    expect(error?.message).not.toContain(TOKEN);
  });

  it("fails by name when the answer's headers come but its body never does", async () => {
    const stalled = {
      status: 200,
      arrayBuffer: () =>
        Promise.reject(
          new DOMException("The operation was aborted due to timeout", "TimeoutError"),
        ),
    };
    vi.stubGlobal("fetch", () => Promise.resolve(stalled));
    const browser = { setCookie: () => Promise.resolve() };
    await expect(load(TOKEN)(browser, { url: PATH })).rejects.toThrow(
      "Warm-up: /en/path timed out after 30 s",
    );
  });

  it("a hook called without its own fake fails instead of sending a request", async () => {
    const browser = { setCookie: () => Promise.resolve() };
    await expect(load(TOKEN)(browser, { url: PATH })).rejects.toThrow(
      "a test sent a request without its own fake fetch",
    );
  });

  it("fails without a session, before any request", async () => {
    const { error, order } = await warm(LESSON, 200, load(undefined));
    expect(error?.message).toMatch(/^No session/);
    expect(order).toEqual([]);
  });
});
