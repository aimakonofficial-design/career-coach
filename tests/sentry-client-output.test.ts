import { createRequire } from "node:module";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Sdk } from "../src/lib/sentry-client";
import { sentryPrivacy } from "../src/lib/sentry-data";

// What leaves the browser for what was kept before the SDK loaded (src/lib/sentry-client.ts):
// the real browser SDK core (@sentry/browser, which @sentry/nextjs's browser build re-exports),
// with the real sentryPrivacy options and the SDK's own fetch transport, whose fetch is a
// fake that keeps every request and answers only when told to (a slow network: every
// request is in flight at once, as when the kept reports are sent together after init).

const M = {
  token: "TMARKq81c2e",
  query: "QMARKa63f0d",
  prop: "PMARKe92b17",
  fragment: "FMARKc04d55",
};

// The part of @sentry/browser used here (its types are not resolvable from this package).
type Browser = Sdk & {
  BrowserClient: new (options: Record<string, unknown>) => { init(): void };
  defaultStackParser: unknown;
  makeFetchTransport: (options: unknown, fetch: typeof globalThis.fetch) => unknown;
  getCurrentScope(): { setClient(client: unknown): void };
  flush(timeout: number): Promise<boolean>;
};
let Sentry: Browser;
let bodies: string[] = [];
let answers: (() => void)[] = [];

beforeAll(async () => {
  // @sentry/browser is not a dependency of ours; it is the one @sentry/nextjs uses.
  const fromNext = createRequire(createRequire(import.meta.url).resolve("@sentry/nextjs"));
  Sentry = (await import(fromNext.resolve("@sentry/browser"))) as Browser;
});

/** A new client on the current scope, as init() would make, with the fake network. */
function startClient() {
  bodies = [];
  answers = [];
  const fetch = ((_url: string, request: { body: string }) => {
    bodies.push(String(request.body));
    return new Promise((resolve) =>
      answers.push(() => resolve(new Response("{}", { status: 200 }))),
    );
  }) as unknown as typeof globalThis.fetch;
  const client = new Sentry.BrowserClient({
    dsn: "https://key@sentry.example.test/1",
    transport: (options: unknown) => Sentry.makeFetchTransport(options, fetch),
    stackParser: Sentry.defaultStackParser,
    integrations: [],
    ...sentryPrivacy,
  });
  Sentry.getCurrentScope().setClient(client);
  client.init();
}

/** The module under test, in a browser-like page, with its early listeners on. */
async function keptBeforeInit() {
  vi.resetModules();
  vi.stubGlobal("window", {});
  const client = await import("../src/lib/sentry-client");
  const page = Object.assign(new EventTarget(), {
    document: { readyState: "complete" as DocumentReadyState },
    setTimeout: () => undefined,
  });
  client.catchEarlyErrors(page);
  const fire = (type: string, fields: object) =>
    page.dispatchEvent(Object.assign(new Event(type), fields));
  return { ...client, fire };
}

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  answers.forEach((answer) => answer());
  await Sentry.flush(2000);
};

afterEach(() => vi.unstubAllGlobals());

describe("what is sent for what was kept before the SDK loaded", () => {
  it("an early error, a rejection and a message: they arrive, the markers do not", async () => {
    const { fire, reportMessage, sentryLoaded } = await keptBeforeInit();
    const error = Object.assign(
      new Error(`could not open https://app.example.test/en/sign-in?token=${M.token}&q=${M.query}`),
      { learnerCode: M.prop },
    );
    fire("error", { error, message: error.message });
    // A rejection with a string, not an Error: the SDK's other path.
    fire("unhandledrejection", { reason: `fetch /api/x?token=${M.token}#${M.fragment} failed` });
    reportMessage(`The runner's self-test failed at /en/dev/runner?q=${M.query}`);

    startClient();
    sentryLoaded(Sentry);
    await settle();

    const text = bodies.join("\n");
    // The positive control: the three were sent.
    expect(bodies).toHaveLength(3);
    expect(text).toContain("could not open https://app.example.test/en/sign-in");
    expect(text).toContain("fetch /api/x");
    expect(text).toContain("The runner's self-test failed at /en/dev/runner");
    expect(text).toContain('"handled":false');
    // No marker in anything sent.
    for (const [name, marker] of Object.entries(M)) expect(text, name).not.toContain(marker);
  });

  it("every report kept (the cap, 30) arrives: the browser transport holds 40 requests in flight", async () => {
    const { fire, sentryLoaded, MAX_WAITING } = await keptBeforeInit();
    expect(MAX_WAITING).toBe(30);
    for (let i = 0; i < 45; i += 1) {
      fire("error", { error: new Error(`early ${String(i).padStart(2, "0")}`) });
    }
    startClient();
    sentryLoaded(Sentry);
    await settle();
    const numbers = bodies.map((body) => /early (\d\d)/.exec(body)?.[1]);
    expect(numbers).toEqual(Array.from({ length: 30 }, (_, i) => String(i).padStart(2, "0")));
  });
});
