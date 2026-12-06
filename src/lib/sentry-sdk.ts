// What the browser uses of the Sentry SDK, and nothing else: src/instrumentation-client.ts
// loads this module after the page has loaded, and a dynamic import of "@sentry/nextjs"
// itself would bring every export of the SDK into that chunk (Session Replay, feedback, …).
export {
  init,
  captureException,
  captureMessage,
  captureRouterTransitionStart,
} from "@sentry/nextjs";
