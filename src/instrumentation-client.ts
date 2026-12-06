import { sentryPrivacy } from "./lib/sentry-data";
import { afterPageLoad, catchEarlyErrors, sentryLoaded } from "./lib/sentry-client";

// The SDK is a chunk of its own, loaded after the page's load event: in the shared bundle it
// was evaluated with every page before it could respond (Total Blocking Time). It loads with
// or without a DSN, so that Lighthouse in CI (no DSN) measures what a deployed page does.
// Errors before it loads are kept and sent after init() (src/lib/sentry-client.ts).
type Sdk = typeof import("./lib/sentry-sdk");
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
let sdk: Sdk | undefined;

if (typeof window !== "undefined") {
  const stopEarly = dsn ? catchEarlyErrors(window) : undefined;
  afterPageLoad(window, () => {
    void import("./lib/sentry-sdk").then((Sentry) => {
      if (dsn) {
        Sentry.init({
          dsn,
          environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
          ...sentryPrivacy,
        });
      }
      stopEarly?.();
      sdk = Sentry;
      sentryLoaded(Sentry);
    });
  });
}

// Navigation spans only (performance tracing, which is off): before the SDK loads there is
// nothing to record them in.
export function onRouterTransitionStart(...args: Parameters<Sdk["captureRouterTransitionStart"]>) {
  sdk?.captureRouterTransitionStart(...args);
}
