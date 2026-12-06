import type { captureException, captureMessage } from "@sentry/nextjs";

/**
 * The browser's Sentry SDK is loaded after the page has (src/instrumentation-client.ts), so
 * it is not part of the work that makes the page usable. What goes wrong before then is
 * kept here and given to the SDK once it is there, after its init(), so that it passes the
 * same options (sentryPrivacy) as everything else. Code in the browser reports through
 * reportError and reportMessage, never through the SDK directly: a call made before the
 * SDK has started would be dropped.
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
  setTimeout: (run: () => void) => unknown;
}

type Report = (sdk: Sdk) => void;

// A page that throws in a loop before the SDK arrives must not fill the memory.
const MAX_WAITING = 50;
let sdk: Sdk | undefined;
let waiting: Report[] = [];

function report(send: Report) {
  if (sdk) send(sdk);
  else if (waiting.length < MAX_WAITING) waiting.push(send);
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

/** Runs `load` in a task of its own after the page's load event. */
export function afterPageLoad(page: Page, load: () => void) {
  const later = () => void page.setTimeout(load);
  if (page.document.readyState === "complete") later();
  else page.addEventListener("load", later, { once: true });
}
