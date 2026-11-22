import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// What leaves the process, not what the options say. The real SDK is initialised by the
// real src/instrumentation.ts; only its transport is replaced, by one that keeps every
// envelope instead of sending it. tests/sentry-privacy.test.ts checks the options; it could
// not see that a server trace span carried the path with its query string (found by qa on
// 9808a2b, in the attributes `http.target` and `next.span_name`).

const M = {
  query: "QMARKq7f3a91",
  signInCode: "not-a-real-token-marker-abc",
  address: "linkmark4a7d",
  cookie: "CMARKc52be07",
  session: "SMARKs0be4a1",
  header: "HMARKh19ad44",
  referer: "RMARKr77c2d0",
  body: "BMARKb6e1d55",
  fragment: "FMARKf3e9a12",
};
const QUERY = `callbackUrl=http%3A%2F%2Flocalhost%3A3200%2Fen&token=${M.signInCode}&email=e2e-${M.address}%40example.test&q=${M.query}`;
const PATH = "/api/auth/callback/resend";

type Item = [{ type?: string }, unknown];
const envelopes: [unknown, Item[]][] = [];
const items = () => envelopes.flatMap(([, list]) => list);
const kinds = () => items().map(([header]) => header.type ?? "?");
/** Everything captured, as one text: envelope headers, item headers and payloads. */
const everything = () =>
  JSON.stringify(envelopes, (_key, value: unknown) =>
    value instanceof Uint8Array ? new TextDecoder().decode(value) : value,
  );
const found = () =>
  Object.fromEntries(
    Object.entries(M).map(([name, marker]) => [name, everything().split(marker).length - 1]),
  );
const none = Object.fromEntries(Object.keys(M).map((name) => [name, 0]));

let Sentry: typeof import("@sentry/nextjs");
let server: http.Server;
let base = "";

beforeAll(async () => {
  vi.resetModules();
  // Sampling must not decide what this test sees: with any rate above zero, sample.
  vi.spyOn(Math, "random").mockReturnValue(0.001);
  vi.doMock("@sentry/nextjs", async (original) => {
    const real = await original<typeof import("@sentry/nextjs")>();
    type Options = NonNullable<Parameters<typeof real.init>[0]>;
    const transport = (() => ({
      send: async (envelope: unknown) => {
        envelopes.push(structuredClone(envelope) as [unknown, Item[]]);
        return { statusCode: 200 };
      },
      flush: async () => true,
    })) as unknown as Options["transport"];
    // The options are the instrumentation file's own; only where they are sent changes.
    return { ...real, init: (options: Options) => real.init({ ...options, transport }) };
  });
  for (const [name, value] of Object.entries({
    DATABASE_URL: "postgresql://x",
    APP_ENV: "test",
    APP_ORIGIN: "",
    AUTH_URL: "",
    FEATURE_FLAGS: "",
    TEST_NOW: "",
    CONTENT_DIR: "",
    PORT: "",
    NEXT_RUNTIME: "nodejs",
    SENTRY_DSN: "https://key@sentry.example.test/1",
    SENTRY_ENVIRONMENT: "test",
  })) {
    vi.stubEnv(name, value);
  }
  const { register } = await import("../src/instrumentation");
  await register();
  Sentry = await import("@sentry/nextjs");

  // A request handler as the app's would be seen by the SDK: inside the request, a span
  // shaped like the one Next makes for a route (the two attributes qa found), a
  // breadcrumb with the URL, and an error.
  server = http.createServer((request, response) => {
    const target = request.url ?? "";
    Sentry.startSpan(
      {
        name: `GET ${target}`,
        op: "http.server",
        attributes: {
          "http.target": target,
          "next.span_name": `GET ${target}`,
          "http.url": `http://${request.headers.host}${target}`,
          "url.full": `http://${request.headers.host}${target}`,
          "url.query": target.split("?")[1] ?? "",
          "http.request.header.referer": request.headers.referer ?? "",
        },
      },
      () => {
        Sentry.addBreadcrumb({
          category: "fetch",
          data: { url: `${base}${target}`, method: "GET" },
        });
        Sentry.addBreadcrumb({ category: "navigation", data: { from: "/en", to: target } });
        // Each error differs, or the SDK keeps only the first of five alike.
        const n = new URL(target, base).searchParams.get("n");
        Sentry.captureException(new Error(`the sign-in link could not be used (${n})`));
      },
    );
    response.end("ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 30_000);

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await Sentry.close(2000);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("what Sentry is sent: no query string, token, address, cookie or header of a request", () => {
  it("a server request with all of them, a span and an error: the error arrives, the markers do not", async () => {
    for (let i = 0; i < 5; i += 1) {
      const answer = await fetch(`${base}${PATH}?${QUERY}&n=${i}#${M.fragment}`, {
        method: "POST",
        body: JSON.stringify({ code: M.body }),
        headers: {
          cookie: `qa_marker=${M.cookie}; authjs.session-token=${M.session}`,
          "x-qa-marker": M.header,
          authorization: `Bearer ${M.header}`,
          referer: `https://elsewhere.example.test/page?r=${M.referer}`,
          "content-type": "application/json",
        },
      });
      expect(await answer.text()).toBe("ok");
    }
    await Sentry.flush(5000);

    // The positive control: the errors did arrive, and they are this test's.
    const events = items().filter(([header]) => header.type === "event");
    expect(events.length).toBe(5);
    expect(JSON.stringify(events)).toContain("the sign-in link could not be used");
    // Nothing a request carried is in anything that was sent.
    expect(found()).toEqual(none);
    // The path may be there; nothing after it.
    expect(everything()).not.toMatch(/callback\/resend[?#]/);
  });

  it("no trace is sent at all: no span and no transaction, sampled or not", async () => {
    Sentry.startSpan({ name: `GET /en?q=${M.query}`, op: "http.server" }, () => undefined);
    await Sentry.flush(5000);
    expect(kinds().filter((kind) => kind === "span" || kind === "transaction")).toEqual([]);
    expect(kinds()).toContain("event");
  });

  it("an event shaped like the browser's (page address, referrer, navigation and fetch breadcrumbs) is cleaned the same way", async () => {
    const href = `https://app.example.test/en/sign-in?q=${M.query}&token=${M.signInCode}#${M.fragment}`;
    const before = envelopes.length;
    Sentry.captureEvent({
      message: `Failed to fetch ${href} from /en/courses/w01?q=${M.query}`,
      exception: { values: [{ type: "TypeError", value: `Failed to fetch (${href})` }] },
      request: {
        url: href,
        query_string: `q=${M.query}`,
        cookies: { qa_marker: M.cookie },
        data: { code: M.body },
        headers: { Referer: `https://elsewhere.example.test/?r=${M.referer}`, "User-Agent": "x" },
      },
      user: { id: "u1", email: `e2e-${M.address}@example.test`, ip_address: "203.0.113.77" },
      tags: { url: href },
      extra: { location: { href, search: `?q=${M.query}` } },
      breadcrumbs: [
        {
          category: "navigation",
          data: { from: `/en?q=${M.query}`, to: `/ru?token=${M.signInCode}` },
        },
        { category: "fetch", data: { url: `/api/health?q=${M.query}`, method: "GET" } },
        { category: "xhr", data: { url: href } },
        { category: "console", message: `opened ${href}` },
      ],
    });
    await Sentry.flush(5000);
    const sent = JSON.stringify(envelopes.slice(before), (_key, value: unknown) =>
      value instanceof Uint8Array ? new TextDecoder().decode(value) : value,
    );
    expect(sent).toContain("Failed to fetch");
    expect(sent).toContain("https://app.example.test/en/sign-in");
    expect(sent).toContain("/en/courses/w01");
    expect(found()).toEqual(none);
    expect(sent).not.toContain("203.0.113.77");
    const last = items().at(-1)![1] as { request?: object; user?: object };
    // As it is serialised: the address without its query, and nothing else of the request.
    expect(JSON.parse(JSON.stringify(last.request))).toEqual({
      url: "https://app.example.test/en/sign-in",
    });
    expect(last.user).toBeUndefined();
  });

  it("outgoing requests carry no trace headers: nothing about the page travels to another service", async () => {
    const seen: http.IncomingHttpHeaders[] = [];
    const other = http.createServer((request, response) => {
      seen.push(request.headers);
      response.end("ok");
    });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    try {
      const address = `http://127.0.0.1:${(other.address() as AddressInfo).port}/emails`;
      await Sentry.startSpan({ name: `GET /en?q=${M.query}`, op: "http.server" }, () =>
        fetch(address),
      );
    } finally {
      await new Promise((resolve) => other.close(resolve));
    }
    expect(seen).toHaveLength(1);
    expect(Object.keys(seen[0]!).filter((name) => /sentry|baggage|traceparent/.test(name))).toEqual(
      [],
    );
  });
});
