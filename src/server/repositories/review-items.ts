import type { PrismaClient, ReviewItem } from "@/generated/prisma/client";
import { ProgressRefusal } from "./lesson-progress";
import { checkDate, type QuizFingerprints } from "./quiz-attempts";

type Db = Pick<PrismaClient, "$queryRaw" | "reviewItem">;
type Row = Pick<ReviewItem, keyof typeof fields>;

/** The next state of a reviewed question, as V1's scheduler computes it. */
export type ReviewSchedule = {
  dueAt: Date;
  intervalDays: number;
  ease: number;
  repetitions: number;
  /** The caller's clock (`clock.now()`), never a time from the request. */
  reviewedAt: Date;
};

// `<courseId>#<position in the quiz, 0 to 9>`, as the migration's CHECK has it.
const REF = /^(w[0-9]{2}-[a-z0-9]+(?:-[a-z0-9]+)*)#([0-9])$/;
const parse = (ref: string) => {
  const match = typeof ref === "string" && ref.length <= 102 ? REF.exec(ref) : null;
  return match ? { courseId: match[1]!, index: Number(match[2]) } : null;
};
const fields = {
  questionRef: true,
  itemHash: true,
  dueAt: true,
  intervalDays: true,
  ease: true,
  repetitions: true,
  lastReviewedAt: true,
} as const;
const whole = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;
const validDate = (value: Date) => checkDate(value, "reviewItemsRepo");
const MINUTE = 60_000;
const DAY = 86_400_000;

/**
 * A learner's spaced-review queue, scoped to one user id: every statement names it, and
 * there is deliberately nothing here that reads or writes another user's rows. A question
 * is addressed by its position in the course's quiz, so each row carries the question's
 * fingerprint, taken from the compiled content here and never from an argument. No method
 * returns it: a caller gets `changed` (the question is not the one that was queued, or is
 * gone), and V1 removes such a row when the learner meets it (decision 0012). Whether the
 * learner may still open the course is the caller's question (`courseAccess`).
 */
export function reviewItemsRepo(db: Db, userId: string, fingerprints: QuizFingerprints) {
  if (!userId) throw new Error("reviewItemsRepo requires a user id");
  /** The question's fingerprint now; undefined for a malformed reference or one that is gone. */
  const current = (ref: string) => {
    const at = parse(ref);
    return at ? fingerprints.quizItems(at.courseId)?.[at.index] : undefined;
  };
  const changed = (row: Pick<Row, "questionRef" | "itemHash">) =>
    current(row.questionRef) !== row.itemHash;
  /** A row as a caller may have it: built field by field, with a boolean for a change. */
  const view = (row: Row) => ({
    ref: row.questionRef,
    ...parse(row.questionRef)!,
    dueAt: row.dueAt,
    intervalDays: row.intervalDays,
    ease: row.ease,
    repetitions: row.repetitions,
    lastReviewedAt: row.lastReviewedAt,
    changed: changed(row),
  });

  return {
    /**
     * Puts every question of a course's quiz in the queue, due at `dueAt`, but only when
     * this learner has passed that quiz (assumption N8): the check and the insert are one
     * statement. A question already queued keeps its schedule, unless it has changed since,
     * when it starts again as new. Of parallel calls, each question is queued once.
     */
    async enqueue(courseId: string, dueAt: Date): Promise<{ added: number }> {
      const hashes = fingerprints.quizItems(courseId)?.slice(0, 10) ?? [];
      if (hashes.length === 0)
        throw new ProgressRefusal("not_found", "reviewItemsRepo: no such quiz");
      validDate(dueAt);
      const refs = hashes.map((_, i) => `${courseId}#${i}`);
      const ids = hashes.map(() => crypto.randomUUID());
      // Raw SQL because the check and the write must be one statement; every value is a
      // bound parameter of the tagged template.
      const rows = await db.$queryRaw<{ passed: boolean; added: number }[]>`
        WITH passed AS (
          SELECT EXISTS (SELECT 1 FROM "quiz_attempts"
            WHERE "user_id" = ${userId} AND "course_id" = ${courseId} AND "passed") AS "ok"
        ), added AS (
          INSERT INTO "review_items" AS r
            ("id", "user_id", "question_ref", "item_hash", "due_at", "created_at", "updated_at")
          SELECT q."id", ${userId}, q."ref", q."hash", ${dueAt},
            timezone('UTC', now()), timezone('UTC', now())
          FROM unnest(${ids}::text[], ${refs}::text[], ${hashes}::text[]) AS q("id", "ref", "hash")
          WHERE (SELECT "ok" FROM passed)
          ON CONFLICT ("user_id", "question_ref") DO UPDATE SET
            "item_hash" = EXCLUDED."item_hash", "due_at" = EXCLUDED."due_at",
            "interval_days" = 0, "ease" = 2.5, "repetitions" = 0, "last_reviewed_at" = NULL,
            "updated_at" = EXCLUDED."updated_at"
          WHERE r."item_hash" <> EXCLUDED."item_hash"
          RETURNING 1
        )
        SELECT (SELECT "ok" FROM passed) AS "passed", (SELECT count(*)::int FROM added) AS "added"`;
      const row = rows[0];
      if (!row) throw new Error("reviewItemsRepo: the count was not returned");
      if (!row.passed)
        throw new ProgressRefusal("invalid", "reviewItemsRepo: the quiz is not passed");
      return { added: row.added };
    },

    /** This learner's questions due at `now`, the earliest first, at most `limit`. */
    async due(now: Date, limit: number) {
      validDate(now);
      if (!whole(limit, 1, 100)) throw new Error("reviewItemsRepo: limit must be 1 to 100");
      const rows = await db.reviewItem.findMany({
        where: { userId, dueAt: { lte: now } },
        select: fields,
        orderBy: [{ dueAt: "asc" }, { questionRef: "asc" }],
        take: limit,
      });
      return rows.map(view);
    },

    /** This learner's row for one question, or null (also for a malformed reference). */
    async get(ref: string) {
      if (!parse(ref)) return null;
      const row = await db.reviewItem.findUnique({
        where: { userId_questionRef: { userId, questionRef: ref } },
        select: fields,
      });
      return row && view(row);
    },

    /**
     * Stores the next schedule of a question this learner holds, only while it is due at
     * `reviewedAt` and has not changed: one statement, so of two parallel answers to one
     * question exactly one is counted. `dueAt` is a minute to 36,500 days after
     * `reviewedAt`. False when nothing was written.
     */
    async reschedule(ref: string, next: ReviewSchedule): Promise<boolean> {
      const hash = current(ref);
      const { dueAt, intervalDays, ease, repetitions, reviewedAt } = next;
      validDate(dueAt);
      validDate(reviewedAt);
      const valid =
        dueAt.getTime() >= reviewedAt.getTime() + MINUTE &&
        dueAt.getTime() <= reviewedAt.getTime() + 36500 * DAY &&
        whole(intervalDays, 0, 36500) &&
        Number.isFinite(ease) &&
        ease >= 1.3 &&
        ease <= 10 &&
        whole(repetitions, 0, 10000);
      if (!valid) throw new ProgressRefusal("invalid", "reviewItemsRepo: not a valid schedule");
      if (!hash) return false;
      const { count } = await db.reviewItem.updateMany({
        where: { userId, questionRef: ref, itemHash: hash, dueAt: { lte: reviewedAt } },
        data: { dueAt, intervalDays, ease, repetitions, lastReviewedAt: reviewedAt },
      });
      return count === 1;
    },

    /**
     * Removes one of this learner's questions whose question changed or is gone (decision
     * 0012), and nothing else: a current question's schedule cannot be reset by removing it
     * and queueing it again. False when no such row was there.
     */
    async remove(ref: string): Promise<boolean> {
      if (!parse(ref)) return false;
      const hash = current(ref);
      const { count } = await db.reviewItem.deleteMany({
        where: {
          userId,
          questionRef: ref,
          ...(hash === undefined ? {} : { NOT: { itemHash: hash } }),
        },
      });
      return count > 0;
    },

    /** How many of this learner's questions are due at `now`, not counting changed ones. */
    async dueCount(now: Date): Promise<number> {
      validDate(now);
      const rows = await db.reviewItem.findMany({
        where: { userId, dueAt: { lte: now } },
        select: { questionRef: true, itemHash: true },
      });
      return rows.filter((row) => !changed(row)).length;
    },

    /** How many of this learner's questions were last reviewed at or after `dayStart`. */
    async reviewedSince(dayStart: Date): Promise<number> {
      validDate(dayStart);
      return db.reviewItem.count({ where: { userId, lastReviewedAt: { gte: dayStart } } });
    },
  };
}
