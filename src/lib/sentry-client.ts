import type { captureException, captureMessage } from "@sentry/nextjs";

/**
 * The browser's Sentry SDK is loaded late (src/instrumentation-client.ts), so that it is not
 * part of the work that makes the page usable. What goes wrong before then is kept here and
 * given to the SDK once it is there, after its init(), so that it passes the same options
 * (sentryPrivacy) as everything else. Code in the browser reports through reportError and
 * reportMessage, never through the SDK directly: a call made before the SDK has started
 * would be dropped.
 */
export interface Sdk {
  captureException: typeof captureException;
  captureMessage: typeof captureMessage;
}

/** What is needed of `window`. */
export interface Page {
  addEventListener: EventTarget["addEventListener"];
  removeEventListener: EventTarget["removeEventListener"];
  document: { readyState: DocumentReadyState };
  setTimeout: (run: () => void, ms?: number) => unknown;
}

type Report = (sdk: Sdk) => void;

// A page that throws in a loop before the SDK arrives must not fill the memory; and all that
// is kept is sent at once after init(), where the browser transport holds at most 40
// requests in flight and drops the rest (@sentry/browser 11.14, transports/fetch.js).
export const MAX_WAITING = 30;
/** The SDK starts at the latest this long after the module runs, even if `load` has not come. */
export const START_DEADLINE_MS = 4_000;
/** A failed load is tried once more, after this long or when the browser is back online. */
export const RETRY_MS = 10_000;

let sdk: Sdk | undefined;
let waiting: Report[] = [];
let start: (() => void) | undefined;

function report(send: Report) {
  // Server bundles hold this module too: there, nothing is kept.
  if (typeof window === "undefined") return;
  if (sdk) return send(sdk);
  if (waiting.length < MAX_WAITING) waiting.push(send);
  // Something went wrong: the SDK is needed now, not after the load event.
  start?.();
}

export const reportError = (error: unknown) => report((to) => to.captureException(error));

export const reportMessage = (message: string) => report((to) => to.captureMessage(message));

/** Gives the SDK everything that was reported before it loaded; later reports go straight to it. */
export function sentryLoaded(loaded: Sdk) {
  sdk = loaded;
  const kept = waiting;
  waiting = [];
  for (const send of kept) send(loaded);
}

// As the SDK's own global handlers mark what they catch (@sentry/browser 11.14).
const unhandled = (type: "onerror" | "onunhandledrejection") => ({
  mechanism: { handled: false, type: `auto.browser.global_handlers.${type}` },
});

/**
 * Keeps every uncaught error and unhandled rejection until the SDK loads. Returns the
 * function that stops it, called right after init(), when the SDK's own handlers are in place.
 */
export function catchEarlyErrors(page: Page): () => void {
  const onError = (event: Event) => {
    const { error, message } = event as ErrorEvent;
    report((to) => to.captureException(error ?? message, unhandled("onerror")));
  };
  const onRejection = (event: Event) => {
    const { reason } = event as PromiseRejectionEvent;
    report((to) => to.captureException(reason, unhandled("onunhandledrejection")));
  };
  page.addEventListener("error", onError);
  page.addEventListener("unhandledrejection", onRejection);
  return () => {
    page.removeEventListener("error", onError);
    page.removeEventListener("unhandledrejection", onRejection);
  };
}

/** Runs `run` in a task of its own after the page's load event. */
export function afterPageLoad(page: Page, run: () => void) {
  const later = () => void page.setTimeout(run);
  if (page.document.readyState === "complete") later();
  else page.addEventListener("load", later, { once: true });
}

/** Runs `run` once: after RETRY_MS, or when the browser comes back online, whichever is first. */
function retryLater(page: Page, run: () => void) {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    page.removeEventListener("online", once);
    run();
  };
  page.addEventListener("online", once);
  page.setTimeout(once, RETRY_MS);
}

/**
 * Loads and starts the SDK once, at the earliest of: a task after the load event, the first
 * report kept while waiting, and START_DEADLINE_MS. `load` imports the SDK and calls init();
 * if it fails it is tried once more (RETRY_MS or `online`), never as an unhandled rejection.
 */
export function startSentry(page: Page, load: () => Promise<Sdk>, { catchErrors = true } = {}) {
  const stopEarly = catchErrors ? catchEarlyErrors(page) : undefined;
  const attempt = (retries: number) =>
    load().then(
      (loaded) => {
        stopEarly?.();
        sentryLoaded(loaded);
      },
      () => {
        if (retries > 0) retryLater(page, () => void attempt(retries - 1));
        else stopEarly?.();
      },
    );
  let started = false;
  const begin = () => {
    if (started) return;
    started = true;
    start = undefined;
    void attempt(1);
  };
  start = begin;
  afterPageLoad(page, begin);
  page.setTimeout(begin, START_DEADLINE_MS);
  if (waiting.length > 0) begin();
}
