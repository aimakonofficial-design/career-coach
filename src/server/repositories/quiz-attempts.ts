import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { ProgressRefusal } from "./lesson-progress";

type Db = Pick<PrismaClient, "$transaction" | "quizAttempt">;
type Tx = Pick<Prisma.TransactionClient, "$queryRaw" | "quizAttempt">;

/**
 * Where a quiz's question fingerprints come from: the compiled content
 * (`contentFingerprints()` in src/server/fingerprints.ts), one per item, in order.
 * Undefined when the course has no quiz. This repository uses only how many there are.
 */
export type QuizFingerprints = {
  quizItems(courseId: string): readonly string[] | undefined;
};

/** One answer per item: an option's position, an output answer's text, or none. */
export type QuizAnswer = number | string | null;
/** An attempt as graded by the server (QZ1). Stored as given, once its shape is checked. */
export type GradedAttempt = { answers: QuizAnswer[]; score: number; passed: boolean };

/**
 * Assumption N4 of the plan for Phase 2: rolling, counted from the attempt rows. Only rows
 * taken at most `skewMs` after `at` count, so a row stored with a later time cannot block
 * the learner until then; the skew covers parallel submits whose `at` was read before
 * they waited for the lock (at most `maxWait` plus the lock timeout).
 */
export const QUIZ_ATTEMPT_LIMITS = {
  perCourse: 5,
  perLearner: 20,
  windowMs: 3_600_000,
  skewMs: 300_000,
} as const;

const MAX_ANSWER = 2000;
// U+0000, and a surrogate without its pair: neither can be stored in jsonb.
const unstorable = /\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const isAnswer = (value: unknown) =>
  value === null ||
  (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 3) ||
  (typeof value === "string" && value.length <= MAX_ANSWER && !unstorable.test(value));
/** A time a learner's row may hold: a real date between the years 2000 and 3000. */
export const checkDate = (value: Date, who: string) => {
  const time = value.getTime();
  if (!(time >= Date.UTC(2000, 0, 1) && time < Date.UTC(3000, 0, 1)))
    throw new Error(`${who}: not a valid date`);
};
/** Waits are bounded: a learner whose row stays locked gets a fault, never a hang. */
// Long enough for a learner's own parallel submits to queue behind a slow first one (a cold
// start in CI took about 2 s), short enough that a stuck row fails instead of hanging.
const LOCK_TIMEOUT = "5s";
const TRANSACTION = { isolationLevel: "ReadCommitted", maxWait: 5000, timeout: 10_000 } as const;
export { LOCK_TIMEOUT, TRANSACTION };

/**
 * A learner's quiz attempts, scoped to one user id: every statement names it, and there is
 * deliberately nothing here that reads another user's attempts. Rows are only added, never
 * changed or removed: a passed quiz stays passed (decision 0012). Whether the learner may
 * open the course is the caller's question (`courseAccess`), asked before any call.
 */
export function quizAttemptsRepo(db: Db, userId: string, fingerprints: QuizFingerprints) {
  if (!userId) throw new Error("quizAttemptsRepo requires a user id");
  const { perCourse, perLearner, windowMs, skewMs } = QUIZ_ATTEMPT_LIMITS;

  return {
    /**
     * Stores a graded attempt unless it would be the sixth on this course, or the
     * twenty-first in all, within the hour before `at` (the caller's clock, `clock.now()`).
     * A refusal answers when the next attempt is allowed. The learner's row is locked
     * first, in the same transaction as the count and the insert, so of parallel submits
     * exactly as many are stored as the limits allow (plan section 5.2).
     */
    async createIfUnderLimit(
      courseId: string,
      attempt: GradedAttempt,
      at: Date,
    ): Promise<{ stored: true } | { stored: false; retryAt: Date }> {
      const items = fingerprints.quizItems(courseId)?.length;
      if (!items) throw new ProgressRefusal("not_found", "quizAttemptsRepo: no such quiz");
      const { answers, score, passed } = attempt;
      const shaped =
        Array.isArray(answers) &&
        answers.length === items &&
        [...answers].every(isAnswer) && // a hole in a sparse array is not an answer
        Number.isInteger(score) &&
        score >= 0 &&
        score <= items &&
        typeof passed === "boolean";
      if (!shaped) throw new ProgressRefusal("invalid", "quizAttemptsRepo: not a graded attempt");
      checkDate(at, "quizAttemptsRepo");

      // Read committed, whatever the connection's default: after the lock is granted, the
      // count must see the attempts committed while this one waited (plan section 5.2).
      return db.$transaction(async (tx: Tx) => {
        await tx.$queryRaw`SELECT set_config('lock_timeout', ${LOCK_TIMEOUT}, true)`;
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "users" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
        if (!locked[0]) throw new Error("quizAttemptsRepo: no such user");
        // The newest twenty are enough: with more, the learner's limit refuses, and its
        // time is later than any the course's limit would give.
        const recent = await tx.quizAttempt.findMany({
          where: {
            userId,
            takenAt: {
              gt: new Date(at.getTime() - windowMs),
              lte: new Date(at.getTime() + skewMs),
            },
          },
          select: { courseId: true, takenAt: true },
          orderBy: { takenAt: "desc" },
          take: perLearner,
        });
        const freeAt = (rows: { takenAt: Date }[], limit: number) =>
          rows.length >= limit ? rows[limit - 1]!.takenAt.getTime() + windowMs : 0;
        const retryAt = Math.max(
          freeAt(recent, perLearner),
          freeAt(
            recent.filter((row) => row.courseId === courseId),
            perCourse,
          ),
        );
        if (retryAt > 0) return { stored: false as const, retryAt: new Date(retryAt) };
        await tx.quizAttempt.create({
          data: { userId, courseId, answers, score, passed, takenAt: at },
        });
        return { stored: true as const };
      }, TRANSACTION);
    },

    /** The courses whose quiz this learner has passed at least once ("course done"). */
    async passedCourseIds(): Promise<string[]> {
      const rows = await db.quizAttempt.findMany({
        where: { userId, passed: true },
        select: { courseId: true },
        distinct: ["courseId"],
        orderBy: { courseId: "asc" },
      });
      return rows.map((row) => row.courseId);
    },

    /**
     * This learner's newest pass among the named courses, or null: the course and when the row
     * was stored (the resume target's rule 1, plan item T2a). `created_at`, the database's
     * default `timezone('UTC', clock_timestamp())`, for which Prisma sends no value: the time of
     * the insert after the lock wait, not of the transaction's start (item CK2). Not `taken_at`,
     * which is `clock.now()` and is in 2099 on the fixture server (qa S1 on #161). A lesson row's
     * `activity_at` is the same clock, so the two compare by one clock, whatever the app's clock
     * or the session's time zone (reviewer F1 on #161; item CK1, issue #176). None named, no
     * query.
     */
    async latestPass(courseIds: readonly string[]) {
      if (courseIds.length === 0) return null;
      const row = await db.quizAttempt.findFirst({
        where: { userId, passed: true, courseId: { in: [...courseIds] } },
        select: { courseId: true, createdAt: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
      return row && { courseId: row.courseId, at: row.createdAt };
    },

    /** This learner's newest attempt on a course, or null. */
    async latest(courseId: string) {
      const row = await db.quizAttempt.findFirst({
        where: { userId, courseId },
        select: { answers: true, score: true, passed: true, takenAt: true },
        orderBy: [{ takenAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      });
      // Written only by `createIfUnderLimit` above, in this shape.
      return row && { ...row, answers: row.answers as QuizAnswer[] };
    },

    /** This learner's attempts taken at or after `since`, oldest first, without answers. */
    async since(since: Date) {
      checkDate(since, "quizAttemptsRepo");
      return db.quizAttempt.findMany({
        where: { userId, takenAt: { gte: since } },
        select: { courseId: true, score: true, passed: true, takenAt: true },
        orderBy: { takenAt: "asc" },
      });
    },
  };
}
