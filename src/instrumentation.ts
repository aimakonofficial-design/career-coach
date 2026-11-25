import * as Sentry from "@sentry/nextjs";
import { sentryPrivacy } from "./lib/sentry-data";

export async function register() {
  // Start-up validation: an invalid environment stops the server here, with the message
  // from env.ts, instead of failing at the first request. Next calls register() once per
  // runtime; the edge runtime runs only the locale middleware and is left alone.
  // `next build` never calls register(). NEXT_RUNTIME must stay a literal read of
  // process.env: Next replaces it when it compiles, which drops this branch on the edge.
  if (process.env.NEXT_RUNTIME !== "edge") {
    const { getEnv } = await import("./server/env");
    const { contentDirProblem } = await import("./server/content-dir");
    try {
      // The other content folder a test server reads must have been compiled.
      const problem = contentDirProblem(getEnv().CONTENT_DIR, process.cwd());
      if (problem) throw new Error(problem);
    } catch (error) {
      // Next 15.5 only logs an error thrown here and keeps listening, answering 500 to
      // every request. A server that cannot serve must not look started: say why and exit.
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
      // Reached only where exit is replaced (tests): the error still fails register().
      throw error;
    }
  }

  // Sentry is a no-op until SENTRY_DSN is set (see docs/runbook.md). Its two variables are
  // read here and not through env.ts because this file also runs on the edge runtime.
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
    ...sentryPrivacy,
  });
}

export const onRequestError = Sentry.captureRequestError;
