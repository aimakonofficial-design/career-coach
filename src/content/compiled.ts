/**
 * What the app reads: content compiled per locale by `pnpm content:build`
 * into `.content/` (server-only, never under `public/`). Locale is resolved,
 * tuples are turned into objects, HTML is sanitised, and anything a learner
 * must not see (solutions, tutor notes) is kept in a separate file.
 */
import type { SanitizedHtml } from "./sanitize";
import type { ContentLocale, Deliverable } from "./types";

/** `sourceLocale` is the language the text really is in (English when there is no translation). */
export type Localised<T> = T & { locale: ContentLocale; sourceLocale: ContentLocale };

/** `sourceLocale` is the title's; `fieldLocales` says it for each translatable field. */
export type CompiledCourse = Localised<{
  fieldLocales: Record<"title" | "goal" | "deliverables" | "project", ContentLocale>;
  id: string;
  week: number;
  hours: number;
  title: string;
  goal: string;
  deliverables: Deliverable[];
  project: { deliverables: string[] } | null;
  prerequisites: string[];
  /** Empty when the course has no screens yet. */
  lessons: { n: number; title: string; hasExercise: boolean }[];
  has: { screens: boolean; quiz: boolean; practice: boolean; reference: boolean };
}>;

/**
 * `contentHash` on a screen and a practice task, and `itemHashes` in a quiz, are fingerprints
 * (`fingerprint.ts`): made from the English source, the same in every locale. Server only:
 * stored beside a learner's progress and compared there; never sent to a browser and never
 * written to an export, a log or an error report.
 */
export type CompiledScreen = Omit<PageScreen, "exercise"> & {
  /**
   * Null for a lesson without an exercise: nothing in it counts as a change (decision
   * 0012). The key is always written, so "no fingerprint" is a value a reader has to
   * handle and cannot be confused with a file from an older build.
   */
  contentHash: string | null;
  exercise: (NonNullable<PageScreen["exercise"]> & HiddenTests) | null;
};

/** An exercise's hidden tests. Only the tests route sends them to a browser (plan 4.1). */
export type HiddenTests = {
  /** Null until the content has them. Always the English ones. */
  tests: string | null;
  testMessages: Record<string, string>;
};

/** A lesson as a page may have it: without its fingerprint and without its hidden tests. */
export type PageScreen = {
  /** 1-based lesson number, as in the URL. */
  n: number;
  title: string;
  conceptHtml: SanitizedHtml;
  hook: string | null;
  example: { code: string; explainHtml: SanitizedHtml[]; output: string | null } | null;
  exercise: {
    instructionsHtml: SanitizedHtml[];
    starter: string;
    runtime: "pyodide" | "torch";
  } | null;
};

export type CompiledScreens = Localised<{ screens: CompiledScreen[] }>;

/** Never sent to a learner's browser: the Phase 4 tutor reads it on the server. */
export type CompiledAnswers = { n: number; solution: string; checks: string }[];

/** Server only: holds the correct answers and explanations. Never send it to a browser whole. */
export type CompiledQuizItem =
  | {
      kind: "choice";
      question: string;
      options: string[];
      correctIndex: number;
      explanation: string;
    }
  | { kind: "output"; code: string; answers: string[]; explanation: string };

/**
 * `itemHashes[i]` is the fingerprint of `items[i]`. It is kept beside the items and not on
 * them: a hash of an item's answers must not travel with anything made from the item for a
 * learner, and four guesses against it would give away a choice question's answer.
 */
export type CompiledQuiz = Localised<{ items: CompiledQuizItem[]; itemHashes: string[] }>;

/** Server only: `checks` are notes for the grader, not for the learner. */
export type CompiledPractice = Localised<{
  tasks: { title: string; task: string; starter: string; checks: string; contentHash: string }[];
}>;

/**
 * The landing page's exercise (plan section 7.8), `<locale>/landing.json`: public, so it
 * holds no solution and no fingerprint. Its tests are public by design (plan section 4.1).
 */
export type CompiledLanding = Localised<{
  title: string;
  instructionsHtml: SanitizedHtml[];
  starter: string;
  /** Always the English ones, as a lesson's. */
  tests: string;
  testMessages: Record<string, string>;
}>;

/** Server only: an `internal` track must never be shown; the loader filters by `visibility`. */
export type CompiledTrack = {
  id: string;
  name: string;
  visibility: "public" | "internal";
  phases: { id: string; name: string; blurb: string; courses: string[] }[];
  assumes: string[];
};

export type ContentManifest = {
  /** Course ids in the order of the first track that lists them, then any others by name. */
  courses: string[];
  tracks: string[];
  locales: ContentLocale[];
};
