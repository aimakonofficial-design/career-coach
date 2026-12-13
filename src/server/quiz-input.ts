import { z } from "zod";
import { locales } from "@/i18n/locales";
import { courseId, user } from "./lesson-input";

// What submitQuiz accepts (plan for Phase 2, sections 4.5 and 6). Strict: a score, a pass,
// a time or a fingerprint in the request refuses it; the server computes the first two
// and takes the others from its clock and the content. Whether the answers fit the quiz
// (their count, each one's kind) is the grader's question, asked after this.

/** An output answer's limit, in UTF-16 units, as the attempt repository checks it. */
export const MAX_ANSWER_LENGTH = 2000;

const text = z
  .string()
  .max(MAX_ANSWER_LENGTH)
  // U+0000 and an unpaired surrogate cannot be stored in jsonb.
  .refine((value) => !value.includes("\u0000") && value.isWellFormed());

/** One per question, in order: an option's position, the text typed, or null (unanswered). */
export const quizAnswer = z.union([z.null(), z.number().int().min(0).max(3), text]);

/** `user` is the quiz page's user tag, which the guard holds to the session's (issue #166). */
export const quizInput = z.strictObject({
  courseId,
  locale: z.enum(locales),
  answers: z.array(quizAnswer).min(1).max(10),
  user,
});

/** What confirmQuizUser accepts: the quiz page's course and user tag (plan section 7.3). */
export const quizUserInput = z.strictObject({ courseId, user });
