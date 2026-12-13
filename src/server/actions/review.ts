"use server";
import { now } from "../clock";
import { guard, refuse } from "../guard";
import { dueReviews } from "../review";
import { reviewInput } from "../review-input";
import { nextReview } from "../sm2";

// Every export of this file is an endpoint anyone can call: each is made by guard(), which
// checks the Origin, the session, the input, the limit and course access first. A handler
// gets repositories bound to that user, and puts nothing from its input into an error.

/**
 * Answers one spaced-review question (plan for Phase 2, section 6; item V1), only for a
 * question in this learner's own queue, due at the server's time, unchanged, of a course
 * still open to them; anything else is `not_found`, with no question content. A row exists
 * only after a pass, which showed every accepted answer, so the right answer is shown.
 * Graded by the quiz's grader; rescheduled by SM-2 from the server's clock in one
 * transaction that also holds the day's five (N9). A self-report: it proves nothing.
 */
export const answerReview = guard(
  {
    name: "answerReview",
    schema: reviewInput,
    limit: { bucket: "answerReview", max: 120, windowSeconds: 3600 },
    courseId: (input) => input.courseId,
    // Review is never locked (decision 0011 Q17): its questions come from a passed quiz.
    openWhenLocked: true,
    // A page rendered for another user of this browser grades and stores nothing (issue #166).
    userTag: (input) => input.user,
  },
  async ({ repos, access, input }) => {
    const at = now();
    const row = await repos.reviewItems.get(input.ref);
    if (!row || row.dueAt > at) return refuse("not_found");
    if (row.changed) {
      // Decision 0012: a changed question leaves the review pool when it is met.
      await repos.reviewItems.remove(input.ref);
      return refuse("not_found");
    }
    const graded = access.gradeReviewItem(input.locale, input.courseId, input.index, input.answer);
    if (graded === null) return refuse("not_found");
    if (graded === "invalid") return refuse("invalid");
    const stored = await repos.reviewItems.reschedule(input.ref, at, (state) =>
      nextReview(state, graded.right, at),
    );
    // Answered meanwhile (a double submit): counted once, by the answer that got there first.
    if (stored.outcome === "not_due") return refuse("not_found");
    if (stored.outcome === "limit") return refuse("rate_limited", stored.retryAt);
    const next = await dueReviews({ ...repos, access }, at);
    return {
      correct: graded.right,
      correctAnswer: graded.accepted,
      explanation: graded.explanation,
      // Nothing more is offered today: the day's five are answered, or nothing else is due.
      done: next.questions.length === 0,
    };
  },
);
