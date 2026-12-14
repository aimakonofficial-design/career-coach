import "server-only";
import { cache } from "react";
import type { CompiledLanding, CompiledScreen, Localised, PageScreen } from "@/content/compiled";
import type { ContentLocale } from "@/content/types";
import { isLocale } from "@/i18n/locales";
import type { ContentStore } from "./content";
import { content } from "./content";
import { db } from "./db";
import { contentFingerprints } from "./fingerprints";
import { isEnabled } from "./flags";
import {
  courseProgress,
  expandedParts,
  lockOf,
  nextCourse,
  resumeTarget,
  type CourseProgress,
  type Lock,
  type ResumeCase,
} from "./progress";
import { gradeQuiz, quizQuestion, type GradedQuiz, type QuizQuestion } from "./quiz";
import { enrollmentsRepo } from "./repositories/enrollments";
import { lessonProgressRepo } from "./repositories/lesson-progress";
import { projectsRepo, type ProjectItem } from "./repositories/projects";
import { quizAttemptsRepo } from "./repositories/quiz-attempts";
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
  ): GradedQuiz["items"][number] | "invalid" | null;
  /**
   * Of the courses whose quiz was passed (`passedCourseIds()`), those still in the content
   * and open to this user, once each: "course done" (plan section 7.5). A pass of a course
   * the content no longer has, or one in a track the user left, counts for nothing.
   */
  doneCourseIds(passed: readonly string[]): string[];
  /**
   * Why the lessons, the project and the practice of a course are closed to this user, or
   * null (plan section 7.5; the rule is `lockOf` in progress.ts). Never asked for the quiz
   * or review (decision 0011 Q17). Null for a course the user may not open at all, which
   * is `getCourse`'s null. With the `course-locks` flag off, null without reading anything.
   */
  lockOf(courseId: string): Promise<Lock | null>;
  /**
   * This user's own state on a lesson, for the lesson page (plan section 7.1): whether it is
   * completed, the code saved last and its version (0 before the first save), and how many
   * lessons of the course are completed; `note`, whether its exercise changed since it was
   * completed ("recheck") or started ("changed"). Never a fingerprint. Null, reading no row, for a
   * course the user may not open and for a locked one (plan section 7.5).
   */
  lessonState(courseId: string, n: number): Promise<LessonState | null>;
  /**
   * This user's own progress in a course, for the course page (plan item K1): each lesson's
   * mark, the count, "Done" or "Done by quiz", and the lesson Continue leads to. Never a
   * fingerprint. Null, reading no row, for a course the user may not open and for a locked one.
   */
  courseState(courseId: string): Promise<CourseProgress | null>;
  /**
   * This user's own project checklist of a course, for the project page (plan item J1a):
   * every item in the content's order, keyed by its deliverable's id, ticked or not, with its
   * link; whether the course is done and, once it is, the course it leads to (`nextCourse`,
   * P5; null when every course of its track is done). Null, reading no row, for a course the
   * user may not open and for a locked one (plan section 7.5).
   */
  projectState(
    courseId: string,
  ): Promise<{ items: ProjectItem[]; courseDone: boolean; next: string | null } | null>;
  /**
   * The language a course's lessons are written in for this locale, and nothing else of
   * them: the course page's outline needs only that and the titles `getCourse` has. Null
   * when there are no lessons or the user may not open the course (security S1 on #154).
   */
  lessonsLocale(locale: ContentLocale, id: string): ContentLocale | null;
  /**
   * Everything the path page shows of this user's tracks and progress (plan item T2a; the
   * architect's ruling on #160, 8.2): facts only, no chip name or string, no fingerprint, no
   * lesson body. The open courses are worked out first (enrolled, in the content, not
   * locked), and the learner's rows and passes are read for those and no others, in one
   * query each: five queries a call, however many courses (three with nothing open, two
   * with no enrolment).
   */
  pathState(locale: ContentLocale): Promise<PathState>;
};

export type PathCourse = {
  id: string;
  week: number;
  title: string;
  /** The language the title is really in. */
  titleLocale: ContentLocale;
  lock: Lock | null;
  /** Null for a locked course. */
  finished: CourseProgress["finished"];
  /** Lessons in the content; 0 when there are none. Content, so also for a locked course. */
  total: number;
  /** Lessons completed (a re-check included); null for a locked course, whose rows are not read. */
  done: number | null;
  /** The learner has a lesson row in it; false for a locked course. */
  started: boolean;
  /** The course the resume target is in; one row of the page at most. */
  current: boolean;
};

export type PathState = {
  tracks: {
    id: string;
    title: string;
    /** The language the name is really in: a track file has one, the content's base. */
    titleLocale: ContentLocale;
    parts: {
      id: string;
      title: string;
      titleLocale: ContentLocale;
      courseCount: number;
      open: boolean;
      courses: PathCourse[];
    }[];
  }[];
  target:
    | { kind: "lesson"; courseId: string; n: number; title: string; titleLocale: ContentLocale }
    | { kind: "course"; courseId: string }
    | { kind: "path" };
  because: ResumeCase;
};

export type LessonState = {
  completed: boolean;
  code: string | null;
  version: number;
  done: number;
  note: "recheck" | "changed" | null;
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
  /** Ids of the courses whose quiz the user has passed; read only when a lock is decided. */
  passedCourseIds(): Promise<string[]>;
  /** The `course-locks` flag. */
  locksOn(): boolean;
  /** This user's lesson rows; read only when a page asks for a lesson's state. */
  progress(): Pick<
    ReturnType<typeof lessonProgressRepo>,
    "get" | "completedCounts" | "forCourse" | "forCourses"
  >;
  /** This user's project checklists; read only when a page asks for one. */
  projects(): Pick<ReturnType<typeof projectsRepo>, "get">;
  /** This user's newest quiz pass among the named courses. */
  latestPass: ReturnType<typeof quizAttemptsRepo>["latestPass"];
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
  /** Each enrolled track's courses, phases in order. */
  const orders: string[][] = [];
  let enrolled: string[] = [];
  if (role === "admin") {
    may = () => true;
  } else if (role !== null) {
    const open = new Set<string>();
    enrolled = await deps.trackIds();
    for (const trackId of enrolled) {
      // An enrolment is the permission, so internal tracks count here.
      const track = store.getTrack(trackId, { internal: true });
      const courses = (track?.phases ?? []).flatMap((phase) => phase.courses);
      for (const id of courses) open.add(id);
      orders.push(courses);
    }
    may = (courseId) => open.has(courseId);
  }
  const exists = (id: string) => store.getCourse("en", id) !== null;
  // A course the content no longer has (a retired one) is skipped: it neither blocks the
  // course after it nor opens it. Worked out once per access object (security S1 on #161).
  let present: string[][] | undefined;
  const lockFacts = (done: ReadonlySet<string>) => ({
    admin: role === "admin",
    planLocked: false, // Phases 3 and 4: from the plan alone, never from progress.
    locksOn: deps.locksOn(),
    tracks: (present ??= orders.map((courses) => courses.filter(exists))),
    done,
  });
  const doneCourseIds = (passed: readonly string[]) =>
    [...new Set(passed)].filter((id) => may(id) && exists(id));
  let done: Promise<ReadonlySet<string>> | undefined;
  const doneSet = () =>
    (done ??= deps.passedCourseIds().then((passed) => new Set(doneCourseIds(passed))));
  const access: CourseAccess = {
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
    doneCourseIds,
    async lockOf(courseId) {
      if (!may(courseId) || !exists(courseId)) return null;
      // The passes are read only when they can matter, so that the flag off reads nothing.
      const reads = role !== "admin" && deps.locksOn();
      return lockOf(courseId, lockFacts(reads ? await doneSet() : new Set()));
    },
    async lessonState(courseId, n) {
      if (!may(courseId) || !exists(courseId) || (await access.lockOf(courseId))) return null;
      const progress = deps.progress();
      const [row, counts] = await Promise.all([
        progress.get(courseId, n),
        progress.completedCounts([courseId]),
      ]);
      const completed = row?.status === "completed";
      return {
        completed,
        code: row?.code ?? null,
        version: row?.codeVersion ?? 0,
        done: counts[courseId] ?? 0,
        note: row?.needsRecheck ? "recheck" : row?.changedSinceStarted ? "changed" : null,
      };
    },
    async projectState(courseId) {
      if (!may(courseId) || !exists(courseId) || (await access.lockOf(courseId))) return null;
      const [items, passed] = await Promise.all([deps.projects().get(courseId), doneSet()]);
      const courseDone = passed.has(courseId);
      const next = courseDone ? nextCourse(lockFacts(passed).tracks, courseId, passed) : null;
      return items && { items, courseDone, next };
    },
    lessonsLocale: (locale, id) => (may(id) && store.getScreens(locale, id)?.sourceLocale) || null,
    async courseState(courseId) {
      if (!may(courseId) || !exists(courseId) || (await access.lockOf(courseId))) return null;
      const lessons = store.getCourse("en", courseId)?.lessons.map((lesson) => lesson.n) ?? [];
      const [rows, passed] = await Promise.all([deps.progress().forCourse(courseId), doneSet()]);
      return courseProgress(lessons, rows, passed.has(courseId));
    },
    async pathState(locale) {
      // An admin opens every course; their path is still the tracks they are enrolled in.
      const trackIds = role === "admin" ? await deps.trackIds() : enrolled;
      const tracks = trackIds.flatMap((id) => store.getTrack(id, { internal: true }) ?? []);
      const listed = new Set(tracks.flatMap((t) => t.phases.flatMap((p) => p.courses)));
      const ids = [...listed].filter((id) => may(id) && exists(id));
      const known = new Set(ids);
      // First the locks and the open set, with one set of facts; only then any row, and only
      // of open courses.
      const passed = ids.length > 0 ? await doneSet() : new Set<string>();
      const facts = lockFacts(passed);
      const locks = new Map(ids.map((id) => [id, lockOf(id, facts)]));
      const open = ids.filter((id) => !locks.get(id));
      const [rows, lastPass] =
        open.length === 0
          ? [[], null]
          : await Promise.all([deps.progress().forCourses(open), deps.latestPass(open)]);
      const lessons = new Map(
        ids.map((id) => [id, store.getCourse("en", id)?.lessons.map((l) => l.n) ?? []]),
      );
      const resume = resumeTarget({
        tracks: tracks.map((t) => t.phases.flatMap((p) => p.courses).filter((id) => known.has(id))),
        open: new Set(open),
        lessons,
        done: passed,
        rows,
        lastPass,
      });
      const currentId = resume.target.kind === "path" ? null : resume.target.courseId;
      let currentShown = false;
      const row = (id: string): PathCourse => {
        const course = store.getCourse(locale, id);
        const lock = locks.get(id) ?? null;
        const own = lock ? [] : rows.filter((r) => r.courseId === id);
        const progress = courseProgress(
          lessons.get(id) ?? [],
          own.map((r) => ({ ...r, needsRecheck: false })),
          passed.has(id),
        );
        const current = !lock && id === currentId && !currentShown;
        currentShown ||= current;
        return {
          id,
          week: course?.week ?? 0,
          title: course?.title ?? "",
          titleLocale: course?.fieldLocales.title ?? locale,
          lock,
          finished: lock ? null : progress.finished,
          total: progress.total,
          done: lock ? null : progress.done,
          started: own.length > 0,
          current,
        };
      };
      const target = resume.target;
      const lessonTitle =
        target.kind === "lesson"
          ? store.getCourse(locale, target.courseId)?.lessons.find((l) => l.n === target.n)
          : undefined;
      return {
        tracks: tracks.map((track) => {
          const parts = track.phases.map((p) => p.courses.filter((id) => known.has(id)));
          const opened = expandedParts(parts, currentId, passed);
          return {
            id: track.id,
            title: track.name,
            titleLocale: "en",
            parts: track.phases.map((phase, i) => ({
              id: phase.id,
              title: phase.name,
              titleLocale: "en",
              courseCount: parts[i]?.length ?? 0,
              open: opened.includes(i),
              courses: (parts[i] ?? []).map(row),
            })),
          };
        }),
        target:
          target.kind === "lesson"
            ? {
                ...target,
                title: lessonTitle?.title ?? "",
                titleLocale: access.lessonsLocale(locale, target.courseId) ?? locale,
              }
            : target,
        because: resume.because,
      };
    },
  };
  return access;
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
    passedCourseIds: () => quizAttemptsRepo(db, userId, contentFingerprints()).passedCourseIds(),
    locksOn: () => isEnabled("course-locks"),
    progress: () => lessonProgressRepo(db, userId, contentFingerprints()),
    projects: () => projectsRepo(db, userId, contentFingerprints()),
    latestPass: (courseIds) =>
      quizAttemptsRepo(db, userId, contentFingerprints()).latestPass(courseIds),
  });
});

/**
 * The landing page's exercise (plan section 7.8), for anyone, signed in or not: the one read
 * of this module that takes no user, so it checks no enrolment. It can return only
 * `<locale>/landing.json`, never a course: nothing but a locale of the app reaches the store.
 * Null unless the `landing-exercise` flag is on, so a mistake in a page cannot publish it.
 * Built field by field, as a copy. The tests are public by design; there is no solution.
 */
export function landingExercise(locale: ContentLocale): CompiledLanding | null {
  if (!isEnabled("landing-exercise") || typeof locale !== "string" || !isLocale(locale)) {
    return null;
  }
  const found = content().getLanding(locale);
  return (
    found && {
      locale: found.locale,
      sourceLocale: found.sourceLocale,
      title: found.title,
      instructionsHtml: [...found.instructionsHtml],
      starter: found.starter,
      tests: found.tests,
      testMessages: { ...found.testMessages },
    }
  );
}
