import "server-only";
import { checklistOf } from "@/content/deliverable-id";
import { content, type ContentStore } from "./content";
import type { LessonFingerprints } from "./repositories/lesson-progress";
import type { PracticeFingerprints } from "./repositories/practice-code";
import type { ProjectItemSource } from "./repositories/projects";
import type { QuizFingerprints } from "./repositories/quiz-attempts";

type Store = Pick<ContentStore, "getScreen" | "getPractice" | "getQuiz" | "getCourse">;

/**
 * The fingerprints of the compiled content, for the repositories that store one beside a
 * learner's progress and compare it there (plan for Phase 2, sections 5.1 and 12.2). They
 * are read from the content at the time of each call, from the English build (a
 * fingerprint is the same in every locale), and from nowhere else: never from a request.
 *
 * Server only, and only for handing to a repository: a fingerprint is a hash of a solution
 * or of answers, so it is never sent to a browser and never written to an export, a log or
 * an error report. ESLint forbids code outside src/server to import this module.
 */
export function contentFingerprints(
  store: Store = content(),
): LessonFingerprints & PracticeFingerprints & QuizFingerprints & ProjectItemSource {
  return {
    lesson: (courseId, n) => store.getScreen("en", courseId, n)?.screen.contentHash,
    practiceTask: (courseId, k) => store.getPractice("en", courseId)?.tasks[k - 1]?.contentHash,
    quizItems: (courseId) => store.getQuiz("en", courseId)?.itemHashes,
    // Not a fingerprint: the checklist's keys, the English deliverables' ids, checked again
    // here (plan item DK1); a course whose ids fail the rules has no checklist.
    projectItems: (courseId) => checklistOf(store.getCourse("en", courseId)?.deliverables),
  };
}
