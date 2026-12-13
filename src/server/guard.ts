// NOT a "use server" file: every export of such a file is a public endpoint. Actions in
// src/server/actions/ are "use server" files whose every export is made by guard().
import "server-only";
import * as Sentry from "@sentry/nextjs";
import { headers } from "next/headers";
import type { z } from "zod";
import { auth } from "./auth";
import { now } from "./clock";
import { courseAccess, type CourseAccess } from "./course-access";
import { db } from "./db";
import { getEnv } from "./env";
import { contentFingerprints } from "./fingerprints";
import { enrollmentsRepo } from "./repositories/enrollments";
import { lessonProgressRepo, ProgressRefusal } from "./repositories/lesson-progress";
import { practiceCodeRepo } from "./repositories/practice-code";
import { projectsRepo } from "./repositories/projects";
import { quizAttemptsRepo } from "./repositories/quiz-attempts";
import { rateLimitRepo } from "./repositories/rate-limit";
import { reviewItemsRepo } from "./repositories/review-items";
import { subscriptionsRepo } from "./repositories/subscriptions";
import { usersRepo } from "./repositories/users";
import { userTag } from "./user-tag";

export type GuardError =
  | "forbidden_origin"
  | "signed_out"
  | "invalid"
  | "rate_limited"
  | "not_found"
  | "failed"
  | "other_user" // the page was opened by another user of this browser (issue #166)
  | "no_fetch_metadata"; // from `authorize` only: not a supported browser

type Refused = { ok: false; error: GuardError; retryAt?: string };

/** What every action answers. `retryAt` (an ISO instant) comes with `rate_limited`. */
export type Result<T> = { ok: true; data: T } | Refused;

/** The codes a handler may answer itself. The others are the guard's alone. */
const HANDLER_CODES = ["not_found", "invalid", "rate_limited"] as const;
type HandlerCode = (typeof HANDLER_CODES)[number];

class Refusal extends Error {
  constructor(
    readonly code: HandlerCode,
    readonly retryAt?: Date,
  ) {
    super(code);
  }
}
export type { Refusal };

// A refusal is known by being one that refuse() made, never by its shape: an object built
// from input that looks like one is ordinary data.
const refusals = new WeakSet<object>();
const isRefusal = (value: unknown): value is Refusal =>
  typeof value === "object" && value !== null && refusals.has(value);

/**
 * A handler's own "no", for what only it can know (a lesson that is not there, a row that
 * is not due): `return refuse("not_found")`, or throw it. Answered with that code and
 * never reported. Do not call `redirect()` or `notFound()` in a handler: they work by
 * throwing, and the guard answers every other throw `failed` and reports it.
 */
export function refuse(code: HandlerCode, retryAt?: Date): Refusal {
  if (!HANDLER_CODES.includes(code)) throw new TypeError("refuse: not a code a handler may use");
  const until = code === "rate_limited" ? retryAt : undefined;
  if (until && Number.isNaN(until.getTime())) throw new TypeError("refuse: not a valid date");
  const refusal = Object.freeze(new Refusal(code, until));
  refusals.add(refusal);
  return refusal;
}

type Db = Parameters<typeof rateLimitRepo>[0] &
  Parameters<typeof usersRepo>[0] &
  Parameters<typeof enrollmentsRepo>[0] &
  Parameters<typeof subscriptionsRepo>[0] &
  Parameters<typeof lessonProgressRepo>[0] &
  Parameters<typeof practiceCodeRepo>[0] &
  Parameters<typeof projectsRepo>[0] &
  Parameters<typeof quizAttemptsRepo>[0] &
  Parameters<typeof reviewItemsRepo>[0];

/**
 * Repositories already bound to the signed-in user. Later items add theirs here. The
 * limiter is not one of them: its buckets are named by guard options, never by a handler.
 */
function reposFor(client: Db, userId: string) {
  // Fingerprints go from the content into the repositories here, and no further.
  const fingerprints = contentFingerprints();
  return {
    lessonProgress: lessonProgressRepo(client, userId, fingerprints),
    practiceCode: practiceCodeRepo(client, userId, fingerprints),
    projects: projectsRepo(client, userId, fingerprints),
    quizAttempts: quizAttemptsRepo(client, userId, fingerprints),
    reviewItems: reviewItemsRepo(client, userId, fingerprints),
    users: usersRepo(client, userId),
    enrollments: enrollmentsRepo(client, userId),
    subscriptions: subscriptionsRepo(client, userId),
  };
}

/**
 * Everything a handler gets. It never receives the database client. An error a handler
 * throws is reported with its message as it is (only database errors are scrubbed), so a
 * handler must never put input into an error message.
 */
export type GuardContext<I> = {
  userId: string;
  repos: ReturnType<typeof reposFor>;
  access: CourseAccess;
  input: I;
};

export type GuardOptions<S extends z.ZodType> = {
  /** The action's name: the tag on a Sentry report. */
  name: string;
  schema: S;
  /** Flood limit per user. `bucket` is a name chosen by server code. */
  limit: { bucket: string; max: number; windowSeconds: number };
  /**
   * When given, the user must be able to open this course, and it must not be locked
   * (plan item T1): a locked course is answered as a closed one, `not_found`.
   */
  courseId?: (input: z.output<S>) => string;
  /**
   * Only for the quiz and review, which are never locked (decision 0011 Q17); the course
   * must still be one the user may open. tests/import-rules.test.ts lists who sets it.
   */
  openWhenLocked?: true;
  /** A lesson or quiz page's write: the page's user tag, which must be the session's (issue #166). */
  userTag?: (input: z.output<S>) => string;
};

/** What the guard needs from outside. Only tests pass their own (see `createGuard`). */
export type GuardDeps = {
  appOrigin(): string;
  headers(): Promise<{ get(name: string): string | null }>;
  auth(): Promise<{ user?: { id?: string | null } } | null>;
  db: Db;
  now(): Date;
  courseAccess(userId: string): Promise<CourseAccess>;
  /** Receives what `reportable` lets through, and the action's name; never its input. */
  report(error: unknown, action: string): void;
};

const defaults: GuardDeps = {
  appOrigin: () => getEnv().APP_ORIGIN,
  headers,
  auth,
  db,
  now,
  courseAccess,
  report: (error, action) => void Sentry.captureException(error, { tags: { action } }),
};

const fromDatabase = (error: unknown): boolean =>
  error instanceof Error &&
  ("clientVersion" in error ||
    /^Prisma|DriverAdapter|DatabaseError/.test(error.name) ||
    fromDatabase(error.cause));

/**
 * What may be sent to Sentry for a thrown value. A database error's message can repeat the
 * values of the query (a learner's code), so only its name, code and stack frames go. A
 * thrown value that is not an Error could be anything, so only its type goes.
 */
function reportable(error: unknown): unknown {
  if (!(error instanceof Error)) {
    const type = error === null ? "null" : typeof error;
    return new Error(`a value that is not an Error was thrown (${type})`);
  }
  if (!fromDatabase(error)) return error;
  const safe = new Error("(message removed: it can repeat the query's values)");
  safe.name = error.name;
  // The stack starts with the message; keep only the frames after it.
  const stack = error.stack ?? "";
  const frames = stack.slice(stack.lastIndexOf(error.message) + error.message.length);
  const at = frames.split("\n").filter((line) => /^\s+at /.test(line));
  safe.stack = [`${safe.name}: ${safe.message}`, ...at].join("\n");
  const code = (error as { code?: unknown }).code;
  if (typeof code === "string" && /^[A-Z0-9_]{1,20}$/.test(code)) Object.assign(safe, { code });
  return safe;
}

/**
 * Whether the user may work on this course: it must be one they can open and, unless the
 * action is the quiz's or review's, not locked (plan item T1). A course that does not
 * exist, one they may not open and a locked one answer the same. Every course exists in
 * English, the source language, so that is the locale asked for.
 */
async function courseIsOpen(
  access: CourseAccess,
  courseId: string,
  openWhenLocked: boolean,
): Promise<boolean> {
  if (access.getCourse("en", courseId) === null) return false;
  return openWhenLocked || (await access.lockOf(courseId)) === null;
}

/** Session, validation, rate limit, course access, in that order. May throw. */
async function check<S extends z.ZodType>(
  deps: GuardDeps,
  options: GuardOptions<S>,
  input: unknown,
): Promise<{ ok: true; context: GuardContext<z.output<S>> } | Refused> {
  const userId = (await deps.auth())?.user?.id;
  if (!userId) return { ok: false, error: "signed_out" };

  const parsed = options.schema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  if (options.userTag && options.userTag(parsed.data) !== userTag(userId)) {
    return { ok: false, error: "other_user" };
  }

  const { bucket, max, windowSeconds } = options.limit;
  const limiter = rateLimitRepo(deps.db, userId);
  const hit = await limiter.hit(bucket, max, windowSeconds, deps.now());
  if (!hit.allowed) {
    return { ok: false, error: "rate_limited", retryAt: hit.retryAt.toISOString() };
  }

  const access = await deps.courseAccess(userId);
  if (options.courseId) {
    const open = await courseIsOpen(
      access,
      options.courseId(parsed.data),
      options.openWhenLocked === true,
    );
    if (!open) return { ok: false, error: "not_found" };
  }

  const repos = reposFor(deps.db, userId);
  return { ok: true, context: { userId, repos, access, input: parsed.data } };
}

/** The answer to a returned or thrown value that is not data: a refusal, or `failed`. */
function refused(deps: GuardDeps, value: unknown, action: string): Refused {
  if (isRefusal(value)) {
    const retryAt = value.retryAt?.toISOString();
    return { ok: false, error: value.code, ...(retryAt && { retryAt }) };
  }
  // A repository's own "no" (a lesson that is not there, a save for a lesson that has no
  // exercise): known by its class, never by its message, and not reported either.
  if (value instanceof ProgressRefusal) return { ok: false, error: value.outcome };
  reportSafely(deps, value, action);
  return { ok: false, error: "failed" };
}

function reportSafely(deps: GuardDeps, value: unknown, action: string): void {
  try {
    deps.report(reportable(value), action);
  } catch {
    // A reporter that fails must not change the answer.
  }
}

/**
 * Reports a fault a handler recovers from (the quiz's review queue, plan item QZ2a), as the
 * guard reports one it answers `failed`: through `reportable`, tagged with the action's
 * name, never its input.
 */
export const reportFault = (error: unknown, action: string) =>
  reportSafely(defaults, error, action);

/**
 * Builds `guard` over the given dependencies. For this module's own wiring and for tests
 * only: an action file may not import it (tests/import-rules.test.ts), because whoever
 * supplies the dependencies supplies the session check.
 *
 * `guard` wraps the body of a server action (and, later, of the POST routes). In this
 * order: the Origin header must be present and equal APP_ORIGIN exactly (Next lets a
 * missing one through); session; validation; rate limit; course access; then the handler.
 * Anything that throws refuses the request (fails closed): it is reported without the
 * action's input and answered `failed`. The one exception is a handler's `refuse()`.
 */
export function createGuard(deps: GuardDeps) {
  return function guard<S extends z.ZodType, T>(
    options: GuardOptions<S>,
    handler: (context: GuardContext<z.output<S>>) => Promise<T | Refusal>,
  ): (input: unknown) => Promise<Result<Exclude<T, Refusal>>> {
    return async (input) => {
      try {
        const origin = (await deps.headers()).get("origin");
        if (!origin || origin !== deps.appOrigin()) {
          return { ok: false, error: "forbidden_origin" };
        }
        const allowed = await check(deps, options, input);
        if (!allowed.ok) return allowed;

        const data = await handler(allowed.context);
        if (isRefusal(data)) return refused(deps, data, options.name);
        return { ok: true, data: data as Exclude<T, Refusal> };
      } catch (error) {
        return refused(deps, error, options.name);
      }
    };
  };
}

/**
 * Builds `authorize` over the given dependencies; like `createGuard`, for this module and
 * for tests only.
 *
 * `authorize` is for a GET route handler that changes nothing, and only for that
 * (tests/import-rules.test.ts: only `route.ts` files under src/app may import it, and not
 * beside a POST, PUT, PATCH or DELETE). A browser sends no Origin on a same-origin GET, so
 * there is no Origin check; the rest is what `guard` does, with the same codes, failing
 * closed the same way. It does write a rate-limit hit, and the session cookie is
 * SameSite=Lax, which a link on another site carries. So the request's fetch metadata is
 * read first, and the answer depends on those headers alone: it is given before the
 * session, the limit and the access check, and is the same for any course, real or not.
 * Only a request the browser marks `same-origin` and not a navigation goes on. One with no
 * fetch metadata at all comes from a browser older than the supported ones (decision 0013,
 * item 6) and is told so with its own code; anything else is `forbidden_origin`.
 */
const FETCH_MODES = ["cors", "same-origin", "no-cors"];

export function createAuthorize(deps: GuardDeps) {
  return async function authorize<S extends z.ZodType>(options: GuardOptions<S>, input: unknown) {
    try {
      const sent = await deps.headers();
      const site = sent.get("sec-fetch-site");
      const mode = sent.get("sec-fetch-mode");
      if (site === null && mode === null) {
        return { ok: false, error: "no_fetch_metadata" } satisfies Refused;
      }
      // A mode that is present must be one a fetch() to this origin has: not a navigation,
      // and not that word in other letters or twice (a repeated header arrives joined).
      if (site !== "same-origin" || (mode !== null && !FETCH_MODES.includes(mode))) {
        return { ok: false, error: "forbidden_origin" } satisfies Refused;
      }
      return await check(deps, options, input);
    } catch (error) {
      return refused(deps, error, options.name);
    }
  };
}

/** What action files use. It takes the options and the handler, and no dependencies. */
export const guard = createGuard(defaults);

/** What GET route handlers use. It takes the options and the input, and no dependencies. */
export const authorize = createAuthorize(defaults);
