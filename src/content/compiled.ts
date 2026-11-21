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
 * `contentHash` on a screen, a practice task and a quiz item is its fingerprint
 * (`fingerprint.ts`): made from the English source, the same in every locale. Server only:
 * it is stored beside a learner's progress and compared there, never sent to a browser.
 */
export type CompiledScreen = {
  contentHash: string;
  /** 1-based lesson number, as in the URL. */
  n: number;
  title: string;
  conceptHtml: SanitizedHtml;
  hook: string | null;
  example: { code: string; explainHtml: SanitizedHtml[]; output: string | null } | null;
  exercise: {
    instructionsHtml: SanitizedHtml[];
    starter: string;
    /** Hidden tests run in the learner's browser from Phase 2; null until the content has them. */
    tests: string | null;
    testMessages: Record<string, string>;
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
      contentHash: string;
      question: string;
      options: string[];
      correctIndex: number;
      explanation: string;
    }
  | { kind: "output"; contentHash: string; code: string; answers: string[]; explanation: string };

export type CompiledQuiz = Localised<{ items: CompiledQuizItem[] }>;

/** Server only: `checks` are notes for the grader, not for the learner. */
export type CompiledPractice = Localised<{
  tasks: { title: string; task: string; starter: string; checks: string; contentHash: string }[];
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
