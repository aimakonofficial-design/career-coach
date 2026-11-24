import type { CourseAccess } from "./course-access";
import { ProgressRefusal } from "./repositories/lesson-progress";
import type { quizAttemptsRepo } from "./repositories/quiz-attempts";
import { REVIEWS_PER_DAY, utcDayStart, type reviewItemsRepo } from "./repositories/review-items";

// Which review questions a learner is offered now (plan for Phase 2, item V1). Server only:
// it is handed the learner's own repositories and access, by the guard or a page.

type ReviewItems = ReturnType<typeof reviewItemsRepo>;
type Deps = {
  reviewItems: Pick<
    ReviewItems,
    "courseIds" | "removeGone" | "enqueue" | "reviewedSince" | "due" | "remove"
  >;
  quizAttempts: Pick<ReturnType<typeof quizAttemptsRepo>, "passedCourseIds">;
  access: Pick<CourseAccess, "doneCourseIds">;
};
/** A question to show: where it is in its course's quiz. Its text comes from the access layer. */
export type DueQuestion = { ref: string; courseId: string; index: number };

const DAY_MS = 86_400_000;
/** Due rows read at once: more than a day's five, so changed ones removed leave enough. */
const SCAN = 50;

/**
 * The questions due at `now` that may be offered, the earliest first, at most what is left
 * of the day's REVIEWS_PER_DAY (assumption N9; a UTC day); and how many were answered that
 * day. Only of courses passed, still in the content and open to the learner. On the way:
 *
 * - A question that changed since it was queued is removed (decision 0012).
 * - The questions of a course gone from the content are removed; those of a course that
 *   is only closed to the learner (a track left) are kept, and neither is offered.
 * - Backfill: a passed course with no question queued (the database failed between
 *   storing the pass and queueing, plan section 6 "As built (QZ1)") is queued now, due a
 *   day later. The repository queues only after a pass and is idempotent, and this reads
 *   only the learner's own rows, so calling it again changes nothing.
 */
export async function dueReviews(
  { reviewItems, quizAttempts, access }: Deps,
  now: Date,
): Promise<{ questions: DueQuestion[]; answeredToday: number }> {
  const open = access.doneCourseIds(await quizAttempts.passedCourseIds());
  const held = await reviewItems.courseIds();
  for (const id of held) if (!open.includes(id)) await reviewItems.removeGone(id);
  for (const id of open) {
    if (held.includes(id)) continue;
    try {
      await reviewItems.enqueue(id, new Date(now.getTime() + DAY_MS));
    } catch (error) {
      // A course without a quiz has nothing to queue; anything else is a fault.
      if (!(error instanceof ProgressRefusal)) throw error;
    }
  }

  const answeredToday = await reviewItems.reviewedSince(utcDayStart(now));
  const left = REVIEWS_PER_DAY - answeredToday;
  if (left <= 0) return { questions: [], answeredToday };
  const questions: DueQuestion[] = [];
  for (const row of await reviewItems.due(now, SCAN, open)) {
    if (row.changed) await reviewItems.remove(row.ref);
    else if (questions.length < left) {
      questions.push({ ref: row.ref, courseId: row.courseId, index: row.index });
    }
  }
  return { questions, answeredToday };
}
