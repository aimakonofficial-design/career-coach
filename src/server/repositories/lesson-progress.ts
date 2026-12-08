import type { PrismaClient } from "@/generated/prisma/client";

type Db = Pick<PrismaClient, "$queryRaw" | "lessonProgress">;
type Status = "started" | "completed";

/**
 * Where a lesson's fingerprint comes from: the compiled content (`contentFingerprints()`
 * in src/server/fingerprints.ts), read at the time of each call. Null for a lesson without
 * an exercise; undefined when the course has no such lesson.
 */
export type LessonFingerprints = {
  lesson(courseId: string, n: number): string | null | undefined;
};

/** What the browser reports of a Run. Self-reported: never proof that the code passes. */
export type RunReport = { passed: boolean; total: number | null; failedCheck: number | null };
/** `at` is the server's time, as an ISO instant. */
export type LastRun = RunReport & { at: string };

/** A save that was refused carries the newer code and its version. */
export type SaveResult =
  { saved: true; version: number } | { saved: false; version: number; code: string };

/**
 * A write the repository will not make because of what was asked, not because something
 * broke. The guard answers it with `outcome` and does not report it, so a caller never has
 * to read the message, which is fixed text and never holds input.
 */
export class ProgressRefusal extends Error {
  constructor(
    readonly outcome: "not_found" | "invalid",
    message: string,
  ) {
    super(message);
  }
}

const whole = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;
const MAX_VERSION = 2_147_483_647;

/**
 * A learner's progress on lessons, scoped to one user id: every statement names it, and
 * there is deliberately nothing here that reads or writes another user's rows.
 *
 * Fingerprints stay inside (plan for Phase 2, sections 5.1 and 12.2; decision 0012). The
 * one stored with a row is taken from the compiled content here, never from an argument,
 * and no method returns one: a caller gets `needsRecheck` (a completed lesson whose
 * exercise has changed since; it still counts as done) or `changedSinceStarted`. A lesson
 * the content no longer has is never written, listed or counted. Whether the learner may
 * open the course is the caller's question (`courseAccess`), asked before any call.
 *
 * `activity_at` orders a learner's place (item ACT1; the owner, 2026-12-08): a Run's report and
 * a reading always set it, a save only on a lesson that is not completed; `updated_at` is any change.
 */
export function lessonProgressRepo(db: Db, userId: string, fingerprints: LessonFingerprints) {
  if (!userId) throw new Error("lessonProgressRepo requires a user id");

  /** The lesson's fingerprint now. Throws for a lesson that is not in the content. */
  const current = (courseId: string, n: number): string | null => {
    const hash = whole(n, 1, 9999) ? fingerprints.lesson(courseId, n) : undefined;
    if (hash === undefined)
      throw new ProgressRefusal("not_found", "lessonProgressRepo: no such lesson");
    return hash;
  };
  /** A lesson without an exercise has nothing that counts as a change. */
  const changed = (courseId: string, n: number, stored: string | null) => {
    const hash = fingerprints.lesson(courseId, n);
    return hash !== undefined && hash !== null && hash !== stored;
  };

  /**
   * One atomic upsert for a Run or a reading. A pass or a reading completes the lesson
   * and stores the fingerprint; anything else stores it only while the lesson is not
   * completed. The first completion's time is kept. Raw SQL because the read and the
   * write must be one statement; every value is a bound parameter.
   */
  const record = async (
    courseId: string,
    n: number,
    hash: string | null,
    completes: boolean,
    run: LastRun | null,
    at: Date,
  ) => {
    if (Number.isNaN(at.getTime())) throw new Error("lessonProgressRepo: not a valid date");
    const status: Status = completes ? "completed" : "started";
    const rows = await db.$queryRaw<
      { status: Status; completed_at: Date | null; content_hash: string | null }[]
    >`
      INSERT INTO "lesson_progress" AS p
        ("id", "user_id", "course_id", "screen_index", "content_hash", "status", "attempts",
         "last_run", "first_run_at", "completed_at", "created_at", "updated_at", "activity_at")
      VALUES (${crypto.randomUUID()}, ${userId}, ${courseId}, ${n}, ${hash},
        ${status}::"LessonStatus", ${run ? 1 : 0}, ${run && JSON.stringify(run)}::jsonb,
        ${run && at}, ${completes ? at : null}, timezone('UTC', now()), timezone('UTC', now()),
        timezone('UTC', now()))
      ON CONFLICT ("user_id", "course_id", "screen_index") DO UPDATE SET
        "attempts" = p."attempts" + EXCLUDED."attempts",
        "last_run" = COALESCE(EXCLUDED."last_run", p."last_run"),
        "first_run_at" = COALESCE(p."first_run_at", EXCLUDED."first_run_at"),
        "completed_at" = COALESCE(p."completed_at", EXCLUDED."completed_at"),
        "content_hash" = CASE WHEN EXCLUDED."status" = 'completed' OR p."status" <> 'completed'
          THEN EXCLUDED."content_hash" ELSE p."content_hash" END,
        "status" = CASE WHEN EXCLUDED."status" = 'completed'
          THEN EXCLUDED."status" ELSE p."status" END,
        "updated_at" = EXCLUDED."updated_at",
        "activity_at" = EXCLUDED."activity_at"
      RETURNING "status", "completed_at", "content_hash"`;
    const row = rows[0];
    if (!row) throw new Error("lessonProgressRepo: the row was not returned");
    return {
      status: row.status,
      completedAt: row.completed_at,
      needsRecheck: row.status === "completed" && row.content_hash !== hash,
    };
  };

  return {
    /** This learner's row for one lesson, or null. Built field by field: no fingerprint. */
    async get(courseId: string, n: number) {
      if (!whole(n, 1, 9999) || fingerprints.lesson(courseId, n) === undefined) return null;
      const row = await db.lessonProgress.findUnique({
        where: { userId_courseId_screenIndex: { userId, courseId, screenIndex: n } },
      });
      if (!row) return null;
      const differs = changed(courseId, n, row.contentHash);
      return {
        n: row.screenIndex,
        status: row.status,
        attempts: row.attempts,
        code: row.lastCode,
        codeVersion: row.codeVersion,
        // Written only by `recordRun` below, in this shape.
        lastRun: row.lastRun as LastRun | null,
        firstRunAt: row.firstRunAt,
        completedAt: row.completedAt,
        updatedAt: row.updatedAt,
        needsRecheck: differs && row.status === "completed",
        changedSinceStarted: differs && row.status === "started",
      };
    },

    /** The lessons of a course this learner has a row for, in order, with each one's last activity. */
    async forCourse(courseId: string) {
      const rows = await db.lessonProgress.findMany({
        where: { userId, courseId },
        select: { screenIndex: true, status: true, contentHash: true, activityAt: true },
        orderBy: { screenIndex: "asc" },
      });
      return rows
        .filter((row) => fingerprints.lesson(courseId, row.screenIndex) !== undefined)
        .map((row) => ({
          n: row.screenIndex,
          status: row.status,
          needsRecheck:
            row.status === "completed" && changed(courseId, row.screenIndex, row.contentHash),
          activityAt: row.activityAt,
        }));
    },

    /** How many lessons of each course are completed (a re-check still counts): 0 if none. */
    async completedCounts(courseIds: readonly string[]): Promise<Record<string, number>> {
      const counts: Record<string, number> = Object.fromEntries(courseIds.map((id) => [id, 0]));
      if (courseIds.length === 0) return counts;
      const rows = await db.lessonProgress.findMany({
        where: { userId, courseId: { in: [...courseIds] }, status: "completed" },
        select: { courseId: true, screenIndex: true },
      });
      for (const row of rows) {
        if (fingerprints.lesson(row.courseId, row.screenIndex) === undefined) continue;
        counts[row.courseId] = (counts[row.courseId] ?? 0) + 1;
      }
      return counts;
    },

    /**
     * This learner's rows in the named courses, and only those, for the path page and the
     * resume target (plan item T2a): which lesson, its status (a completion that needs a
     * re-check is "completed") and its last activity. No fingerprint. The caller names
     * only courses the learner may open now (`courseAccess().pathState`); none, no query.
     */
    async forCourses(courseIds: readonly string[]) {
      if (courseIds.length === 0) return [];
      const rows = await db.lessonProgress.findMany({
        where: { userId, courseId: { in: [...courseIds] } },
        select: { courseId: true, screenIndex: true, status: true, activityAt: true },
      });
      return rows
        .filter((row) => fingerprints.lesson(row.courseId, row.screenIndex) !== undefined)
        .map((row) => ({
          courseId: row.courseId,
          n: row.screenIndex,
          status: row.status,
          activityAt: row.activityAt,
        }));
    },

    /**
     * The lesson of this learner's last activity, for the place to continue from. It is not
     * checked against the content or the learner's access: the caller does both.
     */
    async latest() {
      const row = await db.lessonProgress.findFirst({
        where: { userId },
        select: { courseId: true, screenIndex: true, status: true, activityAt: true },
        orderBy: { activityAt: "desc" },
      });
      if (!row) return null;
      return {
        courseId: row.courseId,
        n: row.screenIndex,
        status: row.status,
        activityAt: row.activityAt,
      };
    },

    /**
     * Saves the learner's code for a lesson with an exercise. The server raises the version
     * on every save; a save made from an older version than the row's is refused and
     * answered with the newer code (plan section 4.4). One atomic statement, so of two
     * parallel saves from the same version exactly one is stored. A completed lesson keeps
     * its stored fingerprint; a started one takes the content's. A save is activity only on a
     * lesson that is not completed (or has no row): a draft never makes a completed lesson current.
     */
    async saveCode(
      courseId: string,
      n: number,
      code: string,
      baseVersion: number,
    ): Promise<SaveResult> {
      const hash = current(courseId, n);
      if (hash === null)
        throw new ProgressRefusal("invalid", "lessonProgressRepo: the lesson has no exercise");
      if (!whole(baseVersion, 0, MAX_VERSION)) {
        throw new ProgressRefusal("invalid", "lessonProgressRepo: not a version");
      }
      const rows = await db.$queryRaw<{ code_version: number }[]>`
        INSERT INTO "lesson_progress" AS p
          ("id", "user_id", "course_id", "screen_index", "content_hash", "last_code",
           "code_version", "created_at", "updated_at", "activity_at")
        VALUES (${crypto.randomUUID()}, ${userId}, ${courseId}, ${n}, ${hash}, ${code}, 1,
          timezone('UTC', now()), timezone('UTC', now()), timezone('UTC', now()))
        ON CONFLICT ("user_id", "course_id", "screen_index") DO UPDATE SET
          "last_code" = EXCLUDED."last_code",
          "code_version" = p."code_version" + 1,
          "content_hash" = CASE WHEN p."status" = 'completed'
            THEN p."content_hash" ELSE EXCLUDED."content_hash" END,
          "updated_at" = EXCLUDED."updated_at",
          "activity_at" = CASE WHEN p."status" = 'completed'
            THEN p."activity_at" ELSE EXCLUDED."activity_at" END
        WHERE p."code_version" <= ${baseVersion}
        RETURNING "code_version"`;
      const saved = rows[0];
      if (saved) return { saved: true, version: saved.code_version };
      const newer = await db.lessonProgress.findUnique({
        where: { userId_courseId_screenIndex: { userId, courseId, screenIndex: n } },
        select: { lastCode: true, codeVersion: true },
      });
      if (!newer) throw new Error("lessonProgressRepo: the save was neither stored nor refused");
      return { saved: false, version: newer.codeVersion, code: newer.lastCode ?? "" };
    },

    /**
     * Records one Run of a lesson with an exercise, as the browser reported it. `at` is the
     * caller's clock (`clock.now()`), never a time from the request. A pass completes the
     * lesson and stores the content's fingerprint; a fail never undoes a completion. A run
     * that did not reach the checks has `total: null`; it is a fail with no failed check.
     */
    async recordRun(courseId: string, n: number, run: RunReport, at: Date) {
      const hash = current(courseId, n);
      if (hash === null)
        throw new ProgressRefusal("invalid", "lessonProgressRepo: the lesson has no exercise");
      const { passed, total, failedCheck } = run;
      const counted =
        total === null
          ? passed === false && failedCheck === null
          : whole(total, 1, 200) &&
            (failedCheck === null || (!passed && whole(failedCheck, 1, total)));
      if (typeof passed !== "boolean" || !counted) {
        throw new ProgressRefusal("invalid", "lessonProgressRepo: not a valid run report");
      }
      const lastRun: LastRun = { passed, total, failedCheck, at: at.toISOString() };
      return record(courseId, n, hash, passed, lastRun, at);
    },

    /** Marks a lesson without an exercise as read. It has no fingerprint (decision 0012). */
    async markRead(courseId: string, n: number, at: Date) {
      if (current(courseId, n) !== null) {
        throw new ProgressRefusal("invalid", "lessonProgressRepo: the lesson has an exercise");
      }
      const { status, completedAt } = await record(courseId, n, null, true, null, at);
      return { status, completedAt };
    },
  };
}
