/**
 * The course lock (plan for Phase 2, section 7.5; item T1). Pure: the access layer
 * (`courseAccess(userId).lockOf`) gathers the facts and asks here.
 *
 * The lessons, the project and the practice of a course are closed until the previous
 * course of the track is done, or the course itself is done; "done" is a passed quiz
 * (decision 0011 Q17), as the access layer's `doneCourseIds` counts it. The quiz is never
 * locked: nothing here is asked for it. "Done" is self-reported (section 4.5), so the lock
 * is guidance for an honest learner, not a security boundary.
 */

/** The reasons a course can be locked, and no others. */
export const LOCK_KINDS = ["plan", "previous-course"] as const;

export type Lock =
  /** Reserved for Phases 3 and 4 (plan-gating); never cleared by a quiz pass. */
  | { kind: "plan" }
  /** The course before this one in the learner's track is not done yet. */
  | { kind: "previous-course"; courseId: string };

export type LockFacts = {
  admin: boolean;
  /**
   * Whether the learner's plan closes the course. Always false in Phase 2. It comes from
   * the plan alone, never from quiz or lesson progress, so nothing a learner reports can
   * clear it (issue #44, the condition on T1).
   */
  planLocked: boolean;
  /** The `course-locks` flag. */
  locksOn: boolean;
  /** The learner's enrolled tracks, each its courses in order, phases flattened. */
  tracks: readonly (readonly string[])[];
  /** The courses that are done: only ever `doneCourseIds`' answer. */
  done: ReadonlySet<string>;
};

/** Null when the course is open to this learner, otherwise why it is not. */
export function lockOf(courseId: string, facts: LockFacts): Lock | null {
  if (facts.admin) return null;
  if (facts.planLocked) return { kind: "plan" };
  if (!facts.locksOn || facts.done.has(courseId)) return null;
  let before: string | null = null;
  for (const courses of facts.tracks) {
    for (let i = 0; i < courses.length; i += 1) {
      if (courses[i] !== courseId) continue;
      // The first course of a track, or one whose previous course is done, is open.
      const previous = courses[i - 1];
      if (previous === undefined || facts.done.has(previous)) return null;
      before ??= previous;
    }
  }
  // In none of the learner's tracks: not a lock; the access layer decides whether it opens.
  return before === null ? null : { kind: "previous-course", courseId: before };
}

/** A learner's row on one lesson, as `lessonProgressRepo().forCourse` answers it. */
export type LessonRow = {
  n: number;
  status: "started" | "completed";
  needsRecheck: boolean;
  updatedAt: Date;
};

/** "recheck": completed, but the exercise has changed since; it still counts as done. */
export type LessonMark = "done" | "recheck" | "started" | "new";

export type CourseProgress = {
  marks: { n: number; mark: LessonMark }[];
  /** Lessons completed, a re-check included, of `total`. */
  done: number;
  total: number;
  /** "by-quiz": the quiz is passed and not every lesson is completed (decision 0011 Q16). */
  finished: "done" | "by-quiz" | null;
  /** The lesson Continue leads to, or null. */
  next: number | null;
};

/**
 * What the course page shows of a learner's own lessons (plan item K1). Continue follows
 * rule 2 of the resume target (plan section 7.0) inside this course: the lesson touched
 * last if it is not completed, else the first after it that is not, else the first before
 * it. No row: the first lesson. A course that is done, or whose lessons are all completed,
 * has no lesson to continue (rules 3 and 4 lead elsewhere). Self-reported (section 4.5).
 */
export function courseProgress(
  given: readonly number[],
  rows: readonly LessonRow[],
  courseDone: boolean,
): CourseProgress {
  // In order: Continue's "after" and "before" read the list from the start.
  const lessons = [...given].sort((a, b) => a - b);
  const byN = new Map(rows.filter((row) => lessons.includes(row.n)).map((row) => [row.n, row]));
  const marks = lessons.map((n) => {
    const row = byN.get(n);
    const mark: LessonMark = !row
      ? "new"
      : row.status === "started"
        ? "started"
        : row.needsRecheck
          ? "recheck"
          : "done";
    return { n, mark };
  });
  const open = marks.filter(({ mark }) => mark === "new" || mark === "started").map(({ n }) => n);
  const done = lessons.length - open.length;
  let last: LessonRow | undefined;
  for (const row of byN.values()) {
    const time = row.updatedAt.getTime();
    if (
      !last ||
      time > last.updatedAt.getTime() ||
      (time === last.updatedAt.getTime() && row.n > last.n)
    )
      last = row;
  }
  const from = last?.n ?? 0;
  const next = courseDone
    ? null
    : (open.find((n) => n >= from) ?? open.find((n) => n < from) ?? null);
  return {
    marks,
    done,
    total: lessons.length,
    finished: courseDone ? (done === lessons.length ? "done" : "by-quiz") : null,
    next,
  };
}

/**
 * What the course page may say of a lock and of the quiz (item K1): "Test out available" only
 * for the previous-course lock, which a pass clears; the quiz's state from the learner's own
 * state, or "not passed" for a previous-course lock (a done course has none); else nothing.
 */
export function courseStatus(lock: Lock | null, state: CourseProgress | null) {
  const testOut = lock?.kind === "previous-course";
  const quiz = state ? (state.finished ? "passed" : "not-passed") : testOut ? "not-passed" : null;
  return { testOut, quiz };
}
