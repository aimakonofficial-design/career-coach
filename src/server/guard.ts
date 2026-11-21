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
import { enrollmentsRepo } from "./repositories/enrollments";
import { rateLimitRepo } from "./repositories/rate-limit";
import { subscriptionsRepo } from "./repositories/subscriptions";
import { usersRepo } from "./repositories/users";

export type GuardError =
  "forbidden_origin" | "signed_out" | "invalid" | "rate_limited" | "not_found" | "failed";

/** What every action answers. `retryAt` (an ISO instant) comes with `rate_limited`. */
export type Result<T> = { ok: true; data: T } | { ok: false; error: GuardError; retryAt?: string };

type Db = Parameters<typeof rateLimitRepo>[0] &
  Parameters<typeof usersRepo>[0] &
  Parameters<typeof enrollmentsRepo>[0] &
  Parameters<typeof subscriptionsRepo>[0];

/**
 * Repositories already bound to the signed-in user. Later items add theirs here. The
 * limiter is not one of them: its buckets are named by guard options, never by a handler.
 */
function reposFor(client: Db, userId: string) {
  return {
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
  /** When given, the user must be able to open this course. */
  courseId?: (input: z.output<S>) => string;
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
 * Whether the user may work on this course: it must be one they can open. A course that
 * does not exist and one they may not open answer the same. Every course exists in
 * English, the source language, so that is the locale asked for.
 * Seam for plan item T1: the lock check (`access.lockOf(courseId)`) is added here.
 */
function courseIsOpen(access: CourseAccess, courseId: string): boolean {
  return access.getCourse("en", courseId) !== null;
}

/**
 * Builds `guard` over the given dependencies. For this module's own wiring and for tests
 * only: an action file may not import it (tests/import-rules.test.ts), because whoever
 * supplies the dependencies supplies the session check.
 *
 * `guard` wraps the body of a server action (and, later, of the POST routes). In this
 * order: the Origin header must be present and equal APP_ORIGIN exactly (Next lets a
 * missing one through); session; validation; rate limit; course access; then the handler.
 * Anything that throws refuses the request (fails closed): it is reported without the
 * action's input and answered `failed`.
 */
export function createGuard(deps: GuardDeps) {
  return function guard<S extends z.ZodType, T>(
    options: GuardOptions<S>,
    handler: (context: GuardContext<z.output<S>>) => Promise<T>,
  ): (input: unknown) => Promise<Result<T>> {
    return async (input) => {
      try {
        const origin = (await deps.headers()).get("origin");
        if (!origin || origin !== deps.appOrigin()) {
          return { ok: false, error: "forbidden_origin" };
        }

        const userId = (await deps.auth())?.user?.id;
        if (!userId) return { ok: false, error: "signed_out" };

        const parsed = options.schema.safeParse(input);
        if (!parsed.success) return { ok: false, error: "invalid" };

        const { bucket, max, windowSeconds } = options.limit;
        const limiter = rateLimitRepo(deps.db, userId);
        const hit = await limiter.hit(bucket, max, windowSeconds, deps.now());
        if (!hit.allowed) {
          return { ok: false, error: "rate_limited", retryAt: hit.retryAt.toISOString() };
        }

        const access = await deps.courseAccess(userId);
        if (options.courseId && !courseIsOpen(access, options.courseId(parsed.data))) {
          return { ok: false, error: "not_found" };
        }

        const repos = reposFor(deps.db, userId);
        return { ok: true, data: await handler({ userId, repos, access, input: parsed.data }) };
      } catch (error) {
        try {
          deps.report(reportable(error), options.name);
        } catch {
          // A reporter that fails must not change the answer.
        }
        return { ok: false, error: "failed" };
      }
    };
  };
}

/** What action files use. It takes the options and the handler, and no dependencies. */
export const guard = createGuard(defaults);
