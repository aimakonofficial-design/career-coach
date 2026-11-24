"use server";
import { now } from "../clock";
import { guard, refuse } from "../guard";
import { quizReport } from "../quiz";
import { quizInput } from "../quiz-input";

// Every export of this file is an endpoint anyone can call: each is made by guard(), which
// checks the Origin, the session, the input, the limit and course access first. A handler
// gets repositories bound to that user, and puts nothing from its input into an error.

const DAY_MS = 86_400_000;

/**
 * Grades a quiz on the server and stores the attempt (plan for Phase 2, sections 6 and
 * 7.3). Any course of an enrolled track may be tested out of at any time (decision 0011),
 * so the guard does not ask the lock (`openWhenLocked`). The score, the pass and every
 * time are the server's. A graded answer is given only once the attempt is stored; when
 * the attempt limits (assumption N4) refuse, the answer is `rate_limited` with `retryAt`
 * and nothing else. A pass marks the course done and queues its questions for review
 * the next day (N8). This is a self-report: a pass proves nothing (plan section 4.5).
 */
export const submitQuiz = guard(
  {
    name: "submitQuiz",
    schema: quizInput,
    limit: { bucket: "submitQuiz", max: 30, windowSeconds: 60 },
    courseId: (input) => input.courseId,
    // Test-out: a locked course's quiz may be taken, and a pass opens it (decision 0011).
    openWhenLocked: true,
  },
  async ({ repos, access, input }) => {
    const graded = access.gradeQuiz(input.locale, input.courseId, input.answers);
    if (graded === null) return refuse("not_found");
    if (graded === "invalid") return refuse("invalid");
    const at = now();
    const stored = await repos.quizAttempts.createIfUnderLimit(input.courseId, graded.attempt, at);
    if (!stored.stored) return refuse("rate_limited", stored.retryAt);
    // Only the request that stored this pass queues the questions.
    if (graded.attempt.passed) {
      await repos.reviewItems.enqueue(input.courseId, new Date(at.getTime() + DAY_MS));
    }
    return quizReport(graded);
  },
);
