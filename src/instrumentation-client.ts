import * as Sentry from "@sentry/nextjs";
import { noLearnerData } from "./lib/sentry-data";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
    tracesSampleRate: 0.1,
    dataCollection: noLearnerData,
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
