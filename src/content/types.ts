/**
 * Shapes of the content files on disk (SPEC section 6). The JSON Schemas in
 * content/schemas/ are the source of truth; these types are written by hand to
 * match them field for field. Nothing checks the match automatically: when a
 * schema changes, change the type in the same commit.
 */
import type { AppLocale } from "@/i18n/locales";

export type ContentLocale = AppLocale;

/** English is always present; other locales fall back to it. */
export type Localized<T> = { en: T } & Partial<Record<Exclude<ContentLocale, "en">, T>>;

export type DeliverableKind = "learn" | "build" | "read" | "ship" | "watch";

export type Deliverable = {
  /** Stable: the key of its checklist item, the same in every locale, never reused. */
  id: string;
  kind: DeliverableKind;
  title: string;
  note: string;
  resources: [label: string, url: string][];
};

export type CourseProject = { deliverables: string[] } | null;

export type CourseSource = {
  /** Equals the folder name. Never renamed once content references it. */
  id: string;
  week: number;
  hours: number;
  title: Localized<string>;
  goal: Localized<string>;
  deliverables: Localized<Deliverable[]>;
  project: Localized<CourseProject>;
  prerequisites: string[];
  /** Ids of deliverables removed after publication: never used again in this course. */
  retired_deliverable_ids?: string[];
  /** Information for authors only; phases are defined by the track files. */
  home_track?: string;
  home_track_phase?: string;
};

export type ExampleSource = {
  code: string;
  explain: string[];
  output: string | null;
  /** true: execute and compare with `output`. false: syntax check only. */
  runnable?: boolean;
  why_not_runnable?: string;
  output_stream?: "stdout" | "stderr";
  output_match?: "exact" | "endswith";
};

export type ExerciseSource = {
  instructions: string[];
  starter: string;
  solution: string;
  /** Plain asserts. Optional in the schema; a missing value is validator error S3. */
  tests?: string;
  checks: string;
  runtime?: "pyodide" | "torch";
  /** Translations only: exact English assertion message -> localized message. */
  test_messages?: Record<string, string>;
};

export type ScreenSource = {
  title: string;
  /** HTML, allowlisted tags only, at most 250 visible words. */
  concept: string;
  hook?: string;
  example: ExampleSource | null;
  exercise: ExerciseSource | null;
};

export type ScreensSource = ScreenSource[];

export type QuizMultipleChoiceSource = [
  question: string,
  options: [string, string, string, string],
  correctIndex: 0 | 1 | 2 | 3,
  explanation: string,
];

export type QuizOutputSource = {
  t: "out";
  code: string;
  answers: [string, ...string[]];
  expl: string;
};

export type QuizItemSource = QuizMultipleChoiceSource | QuizOutputSource;

/** Exactly 10 items: 6 multiple choice and 4 output prediction (rule Q2). */
export type QuizSource = QuizItemSource[];

export type PracticeTaskSource = { title: string; task: string; starter: string; checks: string };
export type PracticeSource = PracticeTaskSource[];

/** Phases belong to tracks: each phase lists its course ids in study order. */
export type TrackPhaseSource = { id: string; name: string; blurb: string; courses: string[] };

export type TrackSource = {
  id: string;
  name: string;
  visibility: "public" | "internal";
  phases: TrackPhaseSource[];
  /** Course ids the track's learners are expected to have already. Default empty. */
  assumes?: string[];
};

/**
 * content/landing/exercise.<locale>.json: the landing page's exercise (phase 2 plan,
 * section 7.8). Its own content, never a course's lesson; it runs in the browser only.
 */
export type LandingSource = {
  title: string;
  /** HTML, as a screen's instructions. */
  instructions: string[];
  starter: string;
  /** Run by the validator; never compiled into anything the app reads. */
  solution: string;
  /** Public by design: the landing page runs them in the visitor's browser. */
  tests: string;
  /** Translations only, as in a screen's exercise (rule S5). */
  test_messages?: Record<string, string>;
};

/** content/retired-courses.json: course ids removed after publication, never reused. */
export type RetiredCoursesSource = { retired_course_ids: string[] };

export type ContentSourceByKind = {
  course: CourseSource;
  screens: ScreensSource;
  quiz: QuizSource;
  practice: PracticeSource;
  track: TrackSource;
  "retired-courses": RetiredCoursesSource;
  landing: LandingSource;
};

export type ContentKind = keyof ContentSourceByKind;

export const contentKinds = [
  "course",
  "screens",
  "quiz",
  "practice",
  "track",
  "retired-courses",
  "landing",
] as const satisfies readonly ContentKind[];
