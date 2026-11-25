import type {
  CompiledAnswers,
  CompiledCourse,
  CompiledLanding,
  CompiledPractice,
  CompiledQuiz,
  CompiledScreens,
  CompiledTrack,
  ContentManifest,
} from "./compiled";
import { practiceFingerprint, quizItemFingerprint, screenFingerprint } from "./fingerprint";
import { lessonProfile, screenProfile } from "./html-rules";
import { sanitizeHtml, type SanitizedHtml } from "./sanitize";
import { trackCourseIds, type ContentTree, type CourseEntry, type PerLocale } from "./tree";
import type { ContentLocale, CourseSource, LandingSource, Localized } from "./types";

/** The value for a locale, falling back to English, with the locale it came from. */
function pick<T>(
  values: PerLocale<T>,
  locale: ContentLocale,
): { value: T; from: ContentLocale } | null {
  const own = values[locale];
  if (own !== undefined) return { value: own, from: locale };
  return values.en === undefined ? null : { value: values.en, from: "en" };
}

const field = <T>(value: Localized<T>, locale: ContentLocale): T =>
  (locale === "en" ? undefined : value[locale]) ?? value.en;
/** The language `field` took the text from. */
const from = <T>(value: Localized<T>, locale: ContentLocale): ContentLocale =>
  locale !== "en" && (value[locale] ?? null) !== null ? locale : "en";

export type CompiledCourseFiles = {
  course: CompiledCourse;
  screens: CompiledScreens | null;
  answers: CompiledAnswers | null;
  quiz: CompiledQuiz | null;
  practice: CompiledPractice | null;
  referenceHtml: { html: SanitizedHtml; sourceLocale: ContentLocale } | null;
};

/** Compiles one course for one locale. Returns null when course.json did not load. */
export function compileCourse(
  entry: CourseEntry,
  locale: ContentLocale,
): CompiledCourseFiles | null {
  const source = entry.course;
  if (!source) return null;
  const screens = pick(entry.screens, locale);
  const quiz = pick(entry.quiz, locale);
  const practice = pick(entry.practice, locale);
  const reference = pick(entry.lessonHtml, locale);
  // English always carries tests and outputs; a translation may add only test_messages.
  const english = entry.screens.en;
  /**
   * The English piece at the same position: fingerprints are made from it in every locale.
   * The build leaves out a translation with a different number of pieces (rules S2 and P1;
   * the schema fixes a quiz at 10), so a piece without an English one means a caller
   * skipped the rules, and guessing a fingerprint for it would move learners' progress.
   */
  const englishAt = <T>(kind: "screens" | "practice" | "quiz", index: number): T => {
    const source = (entry[kind].en as readonly T[] | undefined)?.[index];
    if (source !== undefined) return source;
    throw new Error(
      `${entry.id}: ${kind}.${locale} has an item ${index + 1} that English does not have, so it has no fingerprint`,
    );
  };

  return {
    course: compileCourseInfo(source, locale, {
      lessons: (screens?.value ?? []).map((screen, index) => ({
        n: index + 1,
        title: screen.title,
        hasExercise: screen.exercise !== null,
      })),
      has: {
        screens: screens !== null,
        quiz: quiz !== null,
        practice: practice !== null,
        reference: reference !== null,
      },
    }),
    screens: screens && {
      locale,
      sourceLocale: screens.from,
      screens: screens.value.map((screen, index) => ({
        n: index + 1,
        contentHash: screenFingerprint(englishAt("screens", index)),
        title: screen.title,
        conceptHtml: sanitizeHtml(screen.concept, screenProfile),
        hook: screen.hook ?? null,
        example: screen.example && {
          code: screen.example.code,
          explainHtml: screen.example.explain.map((html) => sanitizeHtml(html, screenProfile)),
          output: screen.example.output,
        },
        exercise: screen.exercise && {
          instructionsHtml: screen.exercise.instructions.map((html) =>
            sanitizeHtml(html, screenProfile),
          ),
          starter: screen.exercise.starter,
          tests: english?.[index]?.exercise?.tests ?? screen.exercise.tests ?? null,
          testMessages: screen.exercise.test_messages ?? {},
          // From English, as the tests are: a translation cannot change which runtime it is.
          runtime: (english?.[index] ?? screen).exercise?.runtime ?? "pyodide",
        },
      })),
    },
    answers:
      screens &&
      screens.value.flatMap((screen, index) =>
        screen.exercise
          ? [{ n: index + 1, solution: screen.exercise.solution, checks: screen.exercise.checks }]
          : [],
      ),
    quiz: quiz && {
      locale,
      sourceLocale: quiz.from,
      items: quiz.value.map((item) =>
        Array.isArray(item)
          ? {
              kind: "choice" as const,
              question: item[0],
              options: [...item[1]],
              correctIndex: item[2],
              explanation: item[3],
            }
          : {
              kind: "output" as const,
              code: item.code,
              answers: [...item.answers],
              explanation: item.expl,
            },
      ),
      // Beside the items, never on one: what is made from an item for a learner has no fingerprint.
      itemHashes: quiz.value.map((_, index) => quizItemFingerprint(englishAt("quiz", index))),
    },
    practice: practice && {
      locale,
      sourceLocale: practice.from,
      tasks: practice.value.map((task, index) => ({
        ...task,
        contentHash: practiceFingerprint(englishAt("practice", index)),
      })),
    },
    referenceHtml: reference && {
      html: sanitizeHtml(reference.value, lessonProfile),
      sourceLocale: reference.from,
    },
  };
}

function compileCourseInfo(
  source: CourseSource,
  locale: ContentLocale,
  rest: Pick<CompiledCourse, "lessons" | "has">,
): CompiledCourse {
  return {
    locale,
    sourceLocale: from(source.title, locale),
    fieldLocales: {
      title: from(source.title, locale),
      goal: from(source.goal, locale),
      deliverables: from(source.deliverables, locale),
      project: from(source.project, locale),
    },
    id: source.id,
    week: source.week,
    hours: source.hours,
    title: field(source.title, locale),
    goal: field(source.goal, locale),
    deliverables: field(source.deliverables, locale),
    project: field(source.project, locale),
    prerequisites: source.prerequisites,
    ...rest,
  };
}

/**
 * The landing exercise for one locale, English when it has no translation. Built field by
 * field, so its solution cannot reach `landing.json`. Null when there is none.
 */
export function compileLanding(
  landing: PerLocale<LandingSource> | undefined,
  locale: ContentLocale,
): CompiledLanding | null {
  const found = landing && pick(landing, locale);
  if (!found) return null;
  return {
    locale,
    sourceLocale: found.from,
    title: found.value.title,
    instructionsHtml: found.value.instructions.map((html) => sanitizeHtml(html, screenProfile)),
    starter: found.value.starter,
    tests: landing.en?.tests ?? found.value.tests,
    testMessages: { ...found.value.test_messages },
  };
}

export function compileTrack(track: ContentTree["tracks"][number]["track"]): CompiledTrack {
  return {
    id: track.id,
    name: track.name,
    visibility: track.visibility,
    phases: track.phases.map(({ id, name, blurb, courses }) => ({ id, name, blurb, courses })),
    assumes: track.assumes ?? [],
  };
}

export function compileManifest(
  tree: ContentTree,
  locales: readonly ContentLocale[],
): ContentManifest {
  const ordered = new Set(tree.tracks.flatMap(({ track }) => trackCourseIds(track)));
  const present = new Set(tree.courses.filter((entry) => entry.course).map((entry) => entry.id));
  return {
    courses: [
      ...[...ordered].filter((id) => present.has(id)),
      ...[...present].filter((id) => !ordered.has(id)).sort(),
    ],
    tracks: tree.tracks.map(({ track }) => track.id).sort(),
    locales: [...locales],
  };
}
