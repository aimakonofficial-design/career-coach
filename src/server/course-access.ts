import "server-only";
import { cache } from "react";
import type { CompiledScreen, Localised, PageScreen } from "@/content/compiled";
import type { ContentLocale } from "@/content/types";
import type { ContentStore } from "./content";
import { content } from "./content";
import { db } from "./db";
import {
  gradeQuiz,
  quizQuestion,
  type GradedItem,
  type GradedQuiz,
  type QuizQuestion,
} from "./quiz";
import { enrollmentsRepo } from "./repositories/enrollments";
import { usersRepo } from "./repositories/users";

/**
 * The part of the content a page, an action or a route may use, for one signed-in user.
 * Lessons come as `PageScreen`: without the fingerprint, which never leaves src/server,
 * and without the hidden tests, which only the tests route may ask for (`getTests`).
 */
export type CourseAccess = {
  getCourse: ContentStore["getCourse"];
  getScreens(locale: ContentLocale, id: string): Localised<{ screens: PageScreen[] }> | null;
  getScreen(
    locale: ContentLocale,
    id: string,
    n: string | number,
  ): { screen: PageScreen; total: number; sourceLocale: ContentLocale } | null;
  /** Null when there is nothing to serve: no exercise, no tests yet, or a torch exercise. */
  getTests(
    locale: ContentLocale,
    id: string,
    n: string | number,
  ): { tests: string; testMessages: Record<string, string> } | null;
  /** A quiz's questions without their answers, for the quiz page; null when there is none. */
  getQuizQuestions(
    locale: ContentLocale,
    id: string,
  ): Localised<{ questions: QuizQuestion[] }> | null;
  /**
   * Grades answers against the quiz in that locale, here, so the answers never leave the
   * access layer ungraded. Null when there is no quiz; "invalid" when the answers do not
   * fit it. For `submitQuiz` only.
   */
  gradeQuiz(
    locale: ContentLocale,
    id: string,
    answers: readonly unknown[],
  ): GradedQuiz | "invalid" | null;
  /**
   * Grades one answer to one question of a quiz (its position, 0 to 9), as `gradeQuiz`
   * grades it: the verdict, the accepted answer and the explanation. Null when there is
   * no such question; "invalid" when the answer does not fit it. For `answerReview` only,
   * which asks it only for a review row this learner holds and may answer now.
   */
  gradeReviewItem(
    locale: ContentLocale,
    id: string,
    index: number,
    answer: unknown,
  ): GradedItem | "invalid" | null;
  /**
   * Of the courses whose quiz was passed (`passedCourseIds()`), those still in the content
   * and open to this user, once each: "course done" (plan section 7.5). A pass of a course
   * the content no longer has, or one in a track the user left, counts for nothing.
   */
  doneCourseIds(passed: readonly string[]): string[];
};

/**
 * Built field by field from this list, never by spreading or omitting, and as copies: the
 * store keeps what it read, and a caller that changed its answer would change the content.
 */
const pageScreen = (screen: CompiledScreen): PageScreen => ({
  n: screen.n,
  title: screen.title,
  conceptHtml: screen.conceptHtml,
  hook: screen.hook,
  example: screen.example && {
    code: screen.example.code,
    explainHtml: [...screen.example.explainHtml],
    output: screen.example.output,
  },
  exercise: screen.exercise && {
    instructionsHtml: [...screen.exercise.instructionsHtml],
    starter: screen.exercise.starter,
    runtime: screen.exercise.runtime,
  },
});

type Deps = {
  /** The signed-in user's role, or null when there is no such user. */
  role(): Promise<"learner" | "mentor" | "admin" | null>;
  /** Ids of the tracks the user is enrolled in. */
  trackIds(): Promise<string[]>;
  store: Pick<ContentStore, "getCourse" | "getScreens" | "getScreen" | "getTrack" | "getQuiz">;
};

/**
 * Which courses a user may open (owner decision, docs/decisions/0010): the courses of
 * the tracks they are enrolled in, or every course for an admin. A course the user may
 * not open is answered exactly like one that does not exist (null, which pages turn into
 * "not found"), so nothing reveals that a course or an internal track is there.
 */
export async function buildCourseAccess(deps: Deps): Promise<CourseAccess> {
  const { store } = deps;
  const role = await deps.role();
  let may: (courseId: string) => boolean = () => false;
  if (role === "admin") {
    may = () => true;
  } else if (role !== null) {
    const open = new Set<string>();
    for (const trackId of await deps.trackIds()) {
      // An enrolment is the permission, so internal tracks count here.
      const track = store.getTrack(trackId, { internal: true });
      for (const phase of track?.phases ?? []) for (const id of phase.courses) open.add(id);
    }
    may = (courseId) => open.has(courseId);
  }
  return {
    getCourse: (locale: ContentLocale, id) => (may(id) ? store.getCourse(locale, id) : null),
    getScreens(locale, id) {
      const found = may(id) ? store.getScreens(locale, id) : null;
      return (
        found && {
          locale: found.locale,
          sourceLocale: found.sourceLocale,
          screens: found.screens.map(pageScreen),
        }
      );
    },
    getScreen(locale, id, n) {
      const found = may(id) ? store.getScreen(locale, id, n) : null;
      return (
        found && {
          screen: pageScreen(found.screen),
          total: found.total,
          sourceLocale: found.sourceLocale,
        }
      );
    },
    getTests(locale, id, n) {
      const exercise = may(id) ? store.getScreen(locale, id, n)?.screen.exercise : null;
      // A torch exercise's tests are for the server's runner and never leave the server.
      if (!exercise || exercise.tests === null || exercise.runtime === "torch") return null;
      return { tests: exercise.tests, testMessages: { ...exercise.testMessages } };
    },
    getQuizQuestions(locale, id) {
      const quiz = may(id) ? store.getQuiz(locale, id) : null;
      return (
        quiz && {
          locale: quiz.locale,
          sourceLocale: quiz.sourceLocale,
          questions: quiz.items.map(quizQuestion),
        }
      );
    },
    gradeQuiz(locale, id, answers) {
      const quiz = may(id) ? store.getQuiz(locale, id) : null;
      return quiz && (gradeQuiz(quiz.items, answers) ?? "invalid");
    },
    gradeReviewItem(locale, id, index, answer) {
      const item = may(id) ? store.getQuiz(locale, id)?.items[index] : undefined;
      if (!item) return null;
      const graded = gradeQuiz([item], [answer])?.items[0];
      if (!graded) return "invalid";
      return { right: graded.right, accepted: graded.accepted, explanation: graded.explanation };
    },
    doneCourseIds: (passed) =>
      [...new Set(passed)].filter((id) => may(id) && store.getCourse("en", id) !== null),
  };
}

/**
 * The content a signed-in user may read. Pages use this and never the content store
 * itself. Looked up once per request, however many times a page and its metadata ask.
 */
export const courseAccess = cache((userId: string): Promise<CourseAccess> => {
  return buildCourseAccess({
    role: async () => (await usersRepo(db, userId).getSelf())?.role ?? null,
    trackIds: () => enrollmentsRepo(db, userId).trackIds(),
    store: content(),
  });
});
