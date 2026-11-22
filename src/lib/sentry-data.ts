import type { init } from "@sentry/nextjs";

type Options = NonNullable<Parameters<typeof init>[0]>;

/**
 * What Sentry may collect by itself: nothing a learner typed and nothing about who they
 * are. Left out, the SDK (11.x) attaches request bodies (a server action's body is its
 * input, a learner's code), cookies, headers, user info and query strings to events.
 */
const noLearnerData = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
} satisfies NonNullable<Options["dataCollection"]>;

// A URL or a path, then everything from its first `?` or `#`: a query string can hold a
// sign-in token and an address. Also a bare query or fragment that is the whole string.
const AFTER_PATH = /((?:[a-z][a-z0-9+.-]*:\/\/|\/)[^\s"'<>?#]*)[?#][^\s"'<>]*/gi;
const withoutQueries = (text: string) => (/^[?#]/.test(text) ? "" : text.replace(AFTER_PATH, "$1"));

/** The same value with every string in it, at any depth, passed through `withoutQueries`. */
function scrubbed(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") return withoutQueries(value);
  if (typeof value !== "object" || value === null || seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => scrubbed(item, seen));
  const entries = Object.entries(value).map(([key, item]) => [key, scrubbed(item, seen)]);
  return Object.fromEntries(entries);
}

/**
 * The last thing every error event passes before it is sent. It keeps the request's
 * method and address without the query, drops whatever else of the request and the user
 * got this far, and cuts the query and fragment off every URL or path in any string of
 * the event (message, breadcrumbs, tags, extra), whichever part of the SDK put it there.
 */
export const scrubEvent: NonNullable<Options["beforeSend"]> = (event) => {
  const { request, ...rest } = event;
  delete rest.user;
  const kept = request && { url: request.url, method: request.method };
  return scrubbed({ ...rest, ...(kept && { request: kept }) }) as typeof event;
};

/**
 * What every Sentry.init() spreads into its options (tests/sentry-privacy.test.ts fails
 * if one does not, or loosens a setting; tests/sentry-output.test.ts looks at what is
 * really sent). There is no `tracesSampleRate`: performance traces are off, because a
 * trace span carries the request's path with its query string in attributes that
 * `dataCollection` does not cover. Errors are still reported. No trace header is added to
 * requests the app makes to other services.
 */
export const sentryPrivacy = {
  dataCollection: noLearnerData,
  beforeSend: scrubEvent,
  tracePropagationTargets: [],
} satisfies Options;
