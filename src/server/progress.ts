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
