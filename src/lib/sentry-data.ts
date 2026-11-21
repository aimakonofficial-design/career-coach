import type { init } from "@sentry/nextjs";

/**
 * What Sentry may collect by itself: nothing a learner typed and nothing about who they
 * are. Left out, the SDK (11.x) attaches request bodies (a server action's body is its
 * input, a learner's code), cookies, headers, user info and query strings to events and
 * traces. Every Sentry.init() passes this; tests/sentry-privacy.test.ts fails if one does
 * not, or if a setting here is loosened.
 */
export const noLearnerData = {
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
} satisfies NonNullable<NonNullable<Parameters<typeof init>[0]>["dataCollection"]>;
