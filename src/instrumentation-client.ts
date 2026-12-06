import { sentryPrivacy } from "./lib/sentry-data";
import { startSentry } from "./lib/sentry-client";

// The SDK is a chunk of its own, loaded late: in the shared bundle it was evaluated with
// every page before it could respond (Total Blocking Time). It starts at the earliest of a
// task after the load event, the first error or report, and a deadline
// (src/lib/sentry-client.ts), which also keeps what is reported before then. It loads with
// or without a DSN, so that Lighthouse in CI (no DSN) measures what a deployed page does.
type Sdk = typeof import("./lib/sentry-sdk");
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
let sdk: Sdk | undefined;

if (typeof window !== "undefined") {
  startSentry(
    window,
    () =>
      import("./lib/sentry-sdk").then((Sentry) => {
        if (dsn) {
          Sentry.init({
            dsn,
            environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
            ...sentryPrivacy,
          });
        }
        sdk = Sentry;
        return Sentry;
      }),
    { catchErrors: Boolean(dsn) },
  );
}

// Not a no-op although no trace is sent: the SDK installs browserTracingIntegration by
// default (@sentry/nextjs 11.14 adds it whenever __SENTRY_TRACING__ is not defined false),
// and on each navigation it gives the scope a new trace id, the route as transaction name
// and the new address, which the error events that follow carry. Navigations before the
// SDK has loaded get none of this.
export function onRouterTransitionStart(...args: Parameters<Sdk["captureRouterTransitionStart"]>) {
  sdk?.captureRouterTransitionStart(...args);
}
