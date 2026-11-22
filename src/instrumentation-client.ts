import * as Sentry from "@sentry/nextjs";
import { sentryPrivacy } from "./lib/sentry-data";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
    ...sentryPrivacy,
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
