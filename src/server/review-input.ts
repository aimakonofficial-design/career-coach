import { z } from "zod";
import { locales } from "@/i18n/locales";
import { quizAnswer } from "./quiz-input";

// What answerReview accepts (plan for Phase 2, sections 4.5 and 6). Strict: a verdict, a
// schedule, a time or a fingerprint in the request refuses it; the server grades, takes
// the time from its clock and the schedule from SM-2. The reference is checked for its
// form only; whether the learner holds it, and may answer it now, is the repository's.

/** `<course id>#<0 to 9>`, as `review_items.question_ref` holds it: at most 102 characters. */
const ref = z.string().regex(/^(?=.{1,102}$)w[0-9]{2}-[a-z0-9]+(-[a-z0-9]+)*#[0-9]$/);

/** One answer, as the quiz takes it, to the question `ref` names, and the learner's locale. */
export const reviewInput = z
  .strictObject({ ref, locale: z.enum(locales), answer: quizAnswer })
  // The index is the reference's last character, after "#".
  .transform(({ ref, locale, answer }) => ({
    ref,
    courseId: ref.slice(0, -2),
    index: Number(ref.slice(-1)),
    locale,
    answer,
  }));
