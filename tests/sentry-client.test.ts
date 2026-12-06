import { afterEach, describe, expect, it, vi } from "vitest";
import type { Sdk } from "../src/lib/sentry-client";

// The browser's Sentry SDK loads after the page has (src/instrumentation-client.ts), so that
// it is not part of the work that makes the page usable. Nothing that goes wrong before it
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
  const page = Object.assign(new EventTarget(), {
    document: { readyState },
    setTimeout: (run: () => void) => setTimeout(run, 0),
  });
  const fire = (type: "error" | "unhandledrejection", fields: Record<string, unknown>) =>
    page.dispatchEvent(Object.assign(new Event(type), fields));
  const load = () => {
    page.document.readyState = "complete";
    page.dispatchEvent(new Event("load"));
  };
  return { page, fire, load };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("@sentry/nextjs");
});

describe("errors before the browser's Sentry SDK has loaded", () => {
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

  it("keeps at most 50 reports while it waits", async () => {
    const { reportError, sentryLoaded } = await import("../src/lib/sentry-client");
    for (let i = 0; i < 60; i += 1) reportError(`e${i}`);
    const sdk = fakeSdk();
    sentryLoaded(sdk);
    expect(sdk.calls).toHaveLength(50);
    expect(sdk.calls.at(-1)).toBe("exception e49");
  });

  it("loads after the page's load event, never before it", async () => {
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
    const { page, fire, load } = fakePage("loading");
    vi.stubGlobal("window", page);
    const client = await import("../src/instrumentation-client");
    return { sdk, calls, fire, load, client, loaded };
  }

  it("an error thrown before the SDK loads reaches Sentry after init, through the same SDK", async () => {
    const { sdk, calls, fire, load } = await start("https://key@sentry.example.test/1");
    const early = new Error("during hydration");
    fire("error", { error: early });
    fire("unhandledrejection", { reason: new Error("a fetch nobody awaited") });
    await tick();
    expect(sdk.init).not.toHaveBeenCalled();
    load();
    await vi.waitFor(() => expect(sdk.init).toHaveBeenCalledTimes(1));
    expect(calls).toEqual([
      "init",
      "exception Error: during hydration",
      "exception Error: a fetch nobody awaited",
    ]);
    // After init the SDK's own handlers take over; the early ones are gone.
    fire("error", { error: new Error("after init") });
    expect(calls).toHaveLength(3);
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

  it("without a DSN the SDK still loads after the page (as it would with one) but is not started", async () => {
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
