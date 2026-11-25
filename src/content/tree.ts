import type {
  ContentLocale,
  CourseSource,
  LandingSource,
  PracticeSource,
  QuizSource,
  ScreensSource,
  TrackSource,
} from "./types";

/**
 * Files that parsed and matched their schema. Anything else is absent and
 * reported. Invariant kept by discovery: a `ru` or `uz` value is present only
 * when the `en` value is, so rules that compare with English can rely on it.
 */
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

/** A track's course ids in study order: its phases, one after another. */
export const trackCourseIds = (track: TrackSource): string[] =>
  track.phases.flatMap((phase) => phase.courses);

export type ContentTree = {
  tracks: TrackEntry[];
  /** content/retired-courses.json's ids (none when the file is absent or invalid). */
  retiredCourseIds?: string[];
  /** Track files that exist but failed to load (already reported as F1/F2/F5). */
  brokenTracks: number;
  /** The courses being checked (one when --course is used). */
  courses: CourseEntry[];
  /** Every course folder name, even when only one course is being checked. */
  courseIds: string[];
  /** content/landing/: absent when the folder is, or when one course is being checked. */
  landing?: PerLocale<LandingSource>;
};
