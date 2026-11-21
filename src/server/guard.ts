// NOT a "use server" file: every export of such a file is a public endpoint. Actions in
// src/server/actions/ are "use server" files whose every export is made by guard().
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

/** What every action answers. `retryAt` (an ISO instant) comes only with `rate_limited`. */
export type Result<T> = { ok: true; data: T } | { ok: false; error: GuardError; retryAt?: string };

type Db = Parameters<typeof rateLimitRepo>[0] &
  Parameters<typeof usersRepo>[0] &
  Parameters<typeof enrollmentsRepo>[0] &
  Parameters<typeof subscriptionsRepo>[0];

/** Repositories already bound to the signed-in user. Later items add theirs here. */
function reposFor(client: Db, userId: string) {
  return {
    rateLimit: rateLimitRepo(client, userId),
    users: usersRepo(client, userId),
    enrollments: enrollmentsRepo(client, userId),
    subscriptions: subscriptionsRepo(client, userId),
  };
}

/** Everything a handler gets. It never receives the database client. */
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

/** What guard needs from outside; tests pass stand-ins instead of mocking Next. */
export type GuardDeps = {
  appOrigin(): string;
  headers(): Promise<{ get(name: string): string | null }>;
  auth(): Promise<{ user?: { id?: string | null } } | null>;
  db: Db;
  now(): Date;
  courseAccess(userId: string): Promise<CourseAccess>;
  /** Reports an unexpected error with the action's name, and never with its input. */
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

/** The header as an origin, or null when it is missing or is not a URL. */
function originOf(header: string | null): string | null {
  try {
    return header === null ? null : new URL(header).origin;
  } catch {
    return null;
  }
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
 * Wraps the body of a server action (and, later, of the POST routes). In this order: the
 * Origin header must be present and be this site's (Next lets a missing one through);
 * session; validation; rate limit; course access; then the handler. Anything that throws
 * before the handler refuses the request (fails closed). Errors are reported without the
 * action's input and answered `failed`.
 */
export function guard<S extends z.ZodType, T>(
  options: GuardOptions<S>,
  handler: (context: GuardContext<z.output<S>>) => Promise<T>,
  deps: GuardDeps = defaults,
): (input: unknown) => Promise<Result<T>> {
  return async (input) => {
    try {
      const origin = originOf((await deps.headers()).get("origin"));
      if (origin === null || origin !== deps.appOrigin()) {
        return { ok: false, error: "forbidden_origin" };
      }

      const userId = (await deps.auth())?.user?.id;
      if (!userId) return { ok: false, error: "signed_out" };

      const parsed = options.schema.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };

      const repos = reposFor(deps.db, userId);
      const { bucket, max, windowSeconds } = options.limit;
      const hit = await repos.rateLimit.hit(bucket, max, windowSeconds, deps.now());
      if (!hit.allowed) {
        return { ok: false, error: "rate_limited", retryAt: hit.retryAt.toISOString() };
      }

      const access = await deps.courseAccess(userId);
      if (options.courseId && !courseIsOpen(access, options.courseId(parsed.data))) {
        return { ok: false, error: "not_found" };
      }

      return { ok: true, data: await handler({ userId, repos, access, input: parsed.data }) };
    } catch (error) {
      // The error only: the input may hold a learner's code and is never attached.
      deps.report(error, options.name);
      return { ok: false, error: "failed" };
    }
  };
}
