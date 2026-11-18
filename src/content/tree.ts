import type {
  ContentLocale,
  CourseSource,
  PracticeSource,
  QuizSource,
  ScreensSource,
  TrackSource,
} from "./types";

/** Files that parsed and matched their schema. Anything else is absent and reported. */
export type PerLocale<T> = Partial<Record<ContentLocale, T>>;

export type CourseEntry = {
  /** The folder name; rule C1 checks it equals course.json's id. */
  id: string;
  course: CourseSource | null;
  quiz: PerLocale<QuizSource>;
  practice: PerLocale<PracticeSource>;
  screens: PerLocale<ScreensSource>;
  /** The long reference lesson, as text. */
  lessonHtml: PerLocale<string>;
};

export type TrackEntry = { file: string; track: TrackSource };

export type ContentTree = { tracks: TrackEntry[]; courses: CourseEntry[] };

export const localizedKinds = ["quiz", "practice", "screens"] as const;
export type LocalizedKind = (typeof localizedKinds)[number];
