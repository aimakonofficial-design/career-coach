import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Sdk } from "../src/lib/sentry-client";

// The browser's Sentry SDK loads late (src/instrumentation-client.ts), so that it is not
// part of the work that makes the page usable. Nothing that goes wrong before it
// loads may be lost: src/lib/sentry-client.ts keeps it and hands it to the SDK once it is
// there. The SDK is a fake here; tests/sentry-privacy.test.ts checks the options it is given.

function fakeSdk(calls: string[] = []) {
  return {
    calls,
    init: vi.fn(() => void calls.push("init")),
    captureException: vi.fn<Sdk["captureException"]>((error) => {
      calls.push(`exception ${String(error)}`);
      return "id";
    }),
    captureMessage: vi.fn<Sdk["captureMessage"]>((message) => {
      calls.push(`message ${message}`);
      return "id";
    }),
    captureRouterTransitionStart: vi.fn(),
  };
}

/** What the module needs of `window`, on Node's own EventTarget. */
function fakePage(readyState: DocumentReadyState = "complete") {
  // A timer with a delay is held (and listed), to be run by the test; one without runs soon.
  const held: { run: () => void; ms: number }[] = [];
  const page = Object.assign(new EventTarget(), {
    document: { readyState },
    setTimeout: (run: () => void, ms = 0) => (ms > 0 ? held.push({ run, ms }) : setTimeout(run, 0)),
  });
  const fire = (type: "error" | "unhandledrejection", fields: Record<string, unknown>) =>
    page.dispatchEvent(Object.assign(new Event(type), fields));
  const load = () => {
    page.document.readyState = "complete";
    page.dispatchEvent(new Event("load"));
  };
  const later = (ms: number) => held.filter((timer) => timer.ms === ms).forEach(({ run }) => run());
  return { page, fire, load, held, later };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("@sentry/nextjs");
});

describe("errors before the browser's Sentry SDK has loaded", () => {
  beforeEach(() => vi.stubGlobal("window", {}));

  it("an uncaught error and an unhandled rejection are sent, as unhandled, once it loads", async () => {
    const { catchEarlyErrors, sentryLoaded } = await import("../src/lib/sentry-client");
    const { page, fire } = fakePage();
    catchEarlyErrors(page);
    const thrown = new Error("thrown before Sentry");
    fire("error", { error: thrown, message: "Uncaught Error: thrown before Sentry" });
    fire("error", { error: undefined, message: "Script error." });
    fire("unhandledrejection", { reason: "rejected before Sentry" });

    const sdk = fakeSdk();
    sentryLoaded(sdk);
    expect(sdk.captureException.mock.calls).toEqual([
      [thrown, { mechanism: { handled: false, type: "auto.browser.global_handlers.onerror" } }],
      [
        "Script error.",
        { mechanism: { handled: false, type: "auto.browser.global_handlers.onerror" } },
      ],
      [
        "rejected before Sentry",
        {
          mechanism: { handled: false, type: "auto.browser.global_handlers.onunhandledrejection" },
        },
      ],
    ]);
  });

  it("errors and messages reported by the app wait for it, and go straight to it afterwards", async () => {
    const { reportError, reportMessage, sentryLoaded } = await import("../src/lib/sentry-client");
    const boundary = new Error("caught by error.tsx");
    reportError(boundary);
    reportMessage("The runner's self-test failed: timeout");
    const sdk = fakeSdk();
    sentryLoaded(sdk);
    expect(sdk.calls).toEqual([
      "exception Error: caught by error.tsx",
      "message The runner's self-test failed: timeout",
    ]);
    reportError("later");
    expect(sdk.calls.at(-1)).toBe("exception later");
    expect(sdk.captureException.mock.calls[0]).toEqual([boundary]);
  });

  it("stops listening when told to, so the SDK's own handlers are the only ones (no duplicates)", async () => {
    const { catchEarlyErrors, sentryLoaded } = await import("../src/lib/sentry-client");
    const { page, fire } = fakePage();
    const stop = catchEarlyErrors(page);
    stop();
    fire("error", { error: new Error("after") });
    fire("unhandledrejection", { reason: "after" });
    const sdk = fakeSdk();
    sentryLoaded(sdk);
    expect(sdk.calls).toEqual([]);
  });

  it("keeps at most 30 reports while it waits (tests/sentry-client-output.test.ts: why 30)", async () => {
    const { reportError, sentryLoaded } = await import("../src/lib/sentry-client");
    for (let i = 0; i < 60; i += 1) reportError(`e${i}`);
    const sdk = fakeSdk();
    sentryLoaded(sdk);
    expect(sdk.calls).toHaveLength(30);
    expect(sdk.calls.at(-1)).toBe("exception e29");
  });

  it("outside a browser (no window: a server bundle) nothing is kept", async () => {
    vi.unstubAllGlobals();
    const { reportError, reportMessage, sentryLoaded } = await import("../src/lib/sentry-client");
    reportError(new Error("on the server"));
    reportMessage("on the server");
    const sdk = fakeSdk();
    sentryLoaded(sdk);
    expect(sdk.calls).toEqual([]);
  });

  it("afterPageLoad runs after the load event, in a task of its own, once", async () => {
    const { afterPageLoad } = await import("../src/lib/sentry-client");
    const { page, load } = fakePage("interactive");
    const run = vi.fn();
    afterPageLoad(page, run);
    await tick();
    expect(run).not.toHaveBeenCalled();
    load();
    expect(run).not.toHaveBeenCalled(); // not inside the load event's own task
    await tick();
    expect(run).toHaveBeenCalledTimes(1);
    load();
    await tick();
    expect(run).toHaveBeenCalledTimes(1);

    const done = fakePage("complete");
    const late = vi.fn();
    afterPageLoad(done.page, late);
    await tick();
    expect(late).toHaveBeenCalledTimes(1);
  });
});

describe("startSentry: the earliest of the load event, the first report and the deadline, once", () => {
  async function setUp() {
    const client = await import("../src/lib/sentry-client");
    const view = fakePage("loading");
    vi.stubGlobal("window", view.page);
    const sdk = fakeSdk();
    const importSdk = vi.fn(() => Promise.resolve(sdk));
    return { client, view, sdk, importSdk };
  }
  type Setup = Awaited<ReturnType<typeof setUp>>;

  it("waits while nothing happens; starts a task after the load event", async () => {
    const { client, view, importSdk } = await setUp();
    client.startSentry(view.page, importSdk);
    await tick();
    expect(importSdk).not.toHaveBeenCalled();
    view.load();
    await tick();
    expect(importSdk).toHaveBeenCalledTimes(1);
  });

  it("starts at the deadline when the load event has not come", async () => {
    const { client, view, importSdk } = await setUp();
    client.startSentry(view.page, importSdk);
    expect(view.held.map(({ ms }) => ms)).toEqual([client.START_DEADLINE_MS]);
    view.later(client.START_DEADLINE_MS);
    expect(importSdk).toHaveBeenCalledTimes(1);
  });

  const triggers: [string, (set: Setup) => void][] = [
    ["an uncaught error", ({ view }) => view.fire("error", { error: new Error("early") })],
    ["a rejection", ({ view }) => view.fire("unhandledrejection", { reason: "early" })],
    ["reportError", ({ client }) => client.reportError(new Error("early"))],
    ["reportMessage", ({ client }) => client.reportMessage("early")],
  ];
  for (const [name, trigger] of triggers) {
    it(`starts at the first report, before the load event: ${name}`, async () => {
      const set = await setUp();
      set.client.startSentry(set.view.page, set.importSdk);
      trigger(set);
      expect(set.importSdk).toHaveBeenCalledTimes(1);
      await tick();
      expect(set.sdk.calls).toHaveLength(1);
    });
  }

  it("a report kept before startSentry runs starts it at once", async () => {
    const { client, view, importSdk } = await setUp();
    client.reportMessage("before the module ran");
    client.startSentry(view.page, importSdk);
    expect(importSdk).toHaveBeenCalledTimes(1);
  });

  it("loads only once, whatever comes after", async () => {
    const { client, view, importSdk } = await setUp();
    client.startSentry(view.page, importSdk);
    view.fire("error", { error: new Error("one") });
    client.reportError("two");
    view.load();
    view.later(client.START_DEADLINE_MS);
    await tick();
    view.fire("error", { error: new Error("three") });
    await tick();
    expect(importSdk).toHaveBeenCalledTimes(1);
  });

  it("a failed load is caught (no unhandled rejection, nothing of it sent) and tried once more", async () => {
    const { client, view, sdk } = await setUp();
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", onRejection);
    const importSdk = vi
      .fn<() => Promise<typeof sdk>>()
      .mockRejectedValueOnce(new Error("ChunkLoadError"))
      .mockResolvedValueOnce(sdk);
    try {
      client.startSentry(view.page, importSdk);
      client.reportError("while offline");
      await tick();
      expect(importSdk).toHaveBeenCalledTimes(1);
      expect(view.held.map(({ ms }) => ms)).toEqual([client.START_DEADLINE_MS, client.RETRY_MS]);
      view.later(client.RETRY_MS);
      await tick();
      expect(importSdk).toHaveBeenCalledTimes(2);
      // The failure is not in what was sent: only the report is.
      expect(sdk.calls).toEqual(["exception while offline"]);
      expect(rejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onRejection);
    }
  });

  it("the retry also comes when the browser is back online, and only once", async () => {
    const { client, view, sdk } = await setUp();
    const importSdk = vi
      .fn<() => Promise<typeof sdk>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(sdk);
    client.startSentry(view.page, importSdk);
    view.load();
    await tick();
    view.page.dispatchEvent(new Event("online"));
    view.later(client.RETRY_MS);
    view.page.dispatchEvent(new Event("online"));
    await tick();
    expect(importSdk).toHaveBeenCalledTimes(2);
  });

  it("after a second failure it gives up quietly and stops listening", async () => {
    const { client, view } = await setUp();
    const importSdk = vi.fn(() => Promise.reject(new Error("still offline")));
    client.startSentry(view.page, importSdk);
    view.load();
    await tick();
    view.later(client.RETRY_MS);
    await tick();
    expect(importSdk).toHaveBeenCalledTimes(2);
    view.later(client.RETRY_MS);
    await tick();
    expect(importSdk).toHaveBeenCalledTimes(2);
    // Its early listeners are gone: an error now is not kept for an SDK that will not come.
    view.fire("error", { error: new Error("after giving up") });
    const late = fakeSdk();
    client.sentryLoaded(late);
    expect(late.calls).toEqual([]);
  });
});

describe("src/instrumentation-client.ts", () => {
  async function start(dsn: string | undefined) {
    const calls: string[] = [];
    const sdk = fakeSdk(calls);
    const loaded = vi.fn();
    vi.doMock("@sentry/nextjs", () => {
      loaded();
      return sdk;
    });
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", dsn ?? "");
    const view = fakePage("loading");
    vi.stubGlobal("window", view.page);
    const client = await import("../src/instrumentation-client");
    return { sdk, calls, client, loaded, ...view };
  }

  it("an error thrown before the SDK loads starts it, and reaches Sentry after init", async () => {
    const { sdk, calls, fire } = await start("https://key@sentry.example.test/1");
    await tick();
    expect(sdk.init).not.toHaveBeenCalled();
    fire("error", { error: new Error("during hydration") });
    fire("unhandledrejection", { reason: new Error("a fetch nobody awaited") });
    await vi.waitFor(() => expect(sdk.init).toHaveBeenCalledTimes(1));
    await tick();
    expect(calls).toEqual([
      "init",
      "exception Error: during hydration",
      "exception Error: a fetch nobody awaited",
    ]);
    // After init the SDK's own handlers take over; the early ones are gone.
    fire("error", { error: new Error("after init") });
    expect(calls).toHaveLength(3);
  });

  it("with nothing reported it starts after the load event", async () => {
    const { sdk, load } = await start("https://key@sentry.example.test/1");
    await tick();
    expect(sdk.init).not.toHaveBeenCalled();
    load();
    await vi.waitFor(() => expect(sdk.init).toHaveBeenCalledTimes(1));
  });

  it("onRouterTransitionStart reaches the SDK once it has loaded, and is harmless before", async () => {
    const { sdk, client, load } = await start("https://key@sentry.example.test/1");
    client.onRouterTransitionStart("/en/courses", "push");
    expect(sdk.captureRouterTransitionStart).not.toHaveBeenCalled();
    load();
    await vi.waitFor(() => expect(sdk.init).toHaveBeenCalledTimes(1));
    client.onRouterTransitionStart("/ru/courses", "replace");
    expect(sdk.captureRouterTransitionStart.mock.calls).toEqual([["/ru/courses", "replace"]]);
  });

  it("without a DSN the SDK still loads (as it would with one) but is not started", async () => {
    const { sdk, calls, fire, load, loaded } = await start(undefined);
    fire("error", { error: new Error("no dsn") });
    await tick();
    expect(loaded).not.toHaveBeenCalled();
    load();
    await vi.waitFor(() => expect(loaded).toHaveBeenCalledTimes(1));
    await tick();
    expect(sdk.init).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});
