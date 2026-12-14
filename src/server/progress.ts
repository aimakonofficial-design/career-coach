/**
 * The course lock (plan for Phase 2, section 7.5; item T1). Pure: the access layer
 * (`courseAccess(userId).lockOf`) gathers the facts and asks here.
 *
 * The lessons, the project and the practice of a course are closed until the previous
 * course of the track is done, or the course itself is done; "done" is a passed quiz
 * (decision 0011 Q17), as the access layer's `doneCourseIds` counts it. The quiz is never
 * locked: nothing here is asked for it. "Done" is self-reported (section 4.5), so the lock
 * is guidance for an honest learner, not a security boundary.
 */

/** The reasons a course can be locked, and no others. */
export const LOCK_KINDS = ["plan", "previous-course"] as const;

export type Lock =
  /** Reserved for Phases 3 and 4 (plan-gating); never cleared by a quiz pass. */
  | { kind: "plan" }
  /** The course before this one in the learner's track is not done yet. */
  | { kind: "previous-course"; courseId: string };

export type LockFacts = {
  admin: boolean;
  /**
   * Whether the learner's plan closes the course. Always false in Phase 2. It comes from
   * the plan alone, never from quiz or lesson progress, so nothing a learner reports can
   * clear it (issue #44, the condition on T1).
   */
  planLocked: boolean;
  /** The `course-locks` flag. */
  locksOn: boolean;
  /** The learner's enrolled tracks, each its courses in order, phases flattened. */
  tracks: readonly (readonly string[])[];
  /** The courses that are done: only ever `doneCourseIds`' answer. */
  done: ReadonlySet<string>;
};

/** Null when the course is open to this learner, otherwise why it is not. */
export function lockOf(courseId: string, facts: LockFacts): Lock | null {
  if (facts.admin) return null;
  if (facts.planLocked) return { kind: "plan" };
  if (!facts.locksOn || facts.done.has(courseId)) return null;
  let before: string | null = null;
  for (const courses of facts.tracks) {
    for (let i = 0; i < courses.length; i += 1) {
      if (courses[i] !== courseId) continue;
      // The first course of a track, or one whose previous course is done, is open.
      const previous = courses[i - 1];
      if (previous === undefined || facts.done.has(previous)) return null;
      before ??= previous;
    }
  }
  // In none of the learner's tracks: not a lock; the access layer decides whether it opens.
  return before === null ? null : { kind: "previous-course", courseId: before };
}

/** A learner's row on one lesson, as `lessonProgressRepo().forCourse` answers it. */
export type LessonRow = {
  n: number;
  status: "started" | "completed";
  needsRecheck: boolean;
  /** The learner's last activity in the lesson (item ACT1), never the row's last change. */
  activityAt: Date;
};

/** "recheck": completed, but the exercise has changed since; it still counts as done. */
export type LessonMark = "done" | "recheck" | "started" | "new";

export type CourseProgress = {
  marks: { n: number; mark: LessonMark }[];
  /** Lessons completed, a re-check included, of `total`. */
  done: number;
  total: number;
  /** "by-quiz": the quiz is passed and not every lesson is completed (decision 0011 Q16). */
  finished: "done" | "by-quiz" | null;
  /** The lesson Continue leads to, or null. */
  next: number | null;
};

/**
 * What the course page shows of a learner's own lessons (plan item K1). Continue follows
 * rule 2 of the resume target (plan section 7.0) inside this course: the lesson of the last
 * activity if it is not completed, else the first after it that is not, else the first before
 * it. No row: the first lesson. A course that is done, or whose lessons are all completed,
 * has no lesson to continue (rules 3 and 4 lead elsewhere). Self-reported (section 4.5).
 */
export function courseProgress(
  given: readonly number[],
  rows: readonly LessonRow[],
  courseDone: boolean,
): CourseProgress {
  // In order: Continue's "after" and "before" read the list from the start.
  const lessons = [...given].sort((a, b) => a - b);
  const byN = new Map(rows.filter((row) => lessons.includes(row.n)).map((row) => [row.n, row]));
  const marks = lessons.map((n) => {
    const row = byN.get(n);
    const mark: LessonMark = !row
      ? "new"
      : row.status === "started"
        ? "started"
        : row.needsRecheck
          ? "recheck"
          : "done";
    return { n, mark };
  });
  const open = marks.filter(({ mark }) => mark === "new" || mark === "started").map(({ n }) => n);
  const done = lessons.length - open.length;
  let last: LessonRow | undefined;
  for (const row of byN.values()) {
    const time = row.activityAt.getTime();
    if (
      !last ||
      time > last.activityAt.getTime() ||
      (time === last.activityAt.getTime() && row.n > last.n)
    )
      last = row;
  }
  const from = last?.n ?? 0;
  const next = courseDone
    ? null
    : (open.find((n) => n >= from) ?? open.find((n) => n < from) ?? null);
  return {
    marks,
    done,
    total: lessons.length,
    finished: courseDone ? (done === lessons.length ? "done" : "by-quiz") : null,
    next,
  };
}

/** A learner's lesson row, of any course; "completed" includes a completion that needs a re-check. */
export type ResumeRow = Omit<LessonRow, "needsRecheck"> & { courseId: string };

export type ResumeFacts = {
  /** The enrolled tracks in enrolment order, each its courses in order (retired ones left out). */
  tracks: readonly (readonly string[])[];
  /** The courses the learner may open now: enrolled, in the content, not locked. */
  open: ReadonlySet<string>;
  /** Each course's lesson numbers, from the content; a course without lessons may be absent. */
  lessons: ReadonlyMap<string, readonly number[]>;
  /** Only ever `doneCourseIds`' answer. */
  done: ReadonlySet<string>;
  /**
   * The learner's lesson rows; any of a course that is not open is ignored. Trusted to hold
   * only lessons the content has: `lessonProgressRepo.forCourses` drops the others.
   */
  rows: readonly ResumeRow[];
  /** The newest quiz pass, ignored when its course is not open. */
  lastPass: { courseId: string; at: Date } | null;
};

export type ResumeTarget =
  | { kind: "lesson"; courseId: string; n: number }
  | { kind: "course"; courseId: string }
  | { kind: "path" };

/** Which case of the rule produced the target, so the path page can word its box (#160, 8.2). */
export type ResumeCase =
  | { kind: "no-enrolment" }
  | { kind: "no-activity" }
  | { kind: "mid-course" }
  | { kind: "lessons-completed" }
  /** Rule 4: `doneCourseId` is done; `started`: the target course has a lesson row. */
  | { kind: "next-course"; doneCourseId: string; started: boolean }
  | { kind: "all-done" };

export type Resume = { target: ResumeTarget; because: ResumeCase };

/**
 * Where Continue leads: the resume target, rules 1 to 5 of plan section 7.0 (item T2a; the
 * architect's ruling on #160), and the case that produced it. Rule 3's project and quiz pages
 * do not exist until J1 and QZ2, so it gives the course page; each of those pull requests
 * switches its part. Self-reported progress (section 4.5): guidance, not a gate.
 */
export function resumeTarget(facts: ResumeFacts): Resume {
  const { open, done } = facts;
  const rows = facts.rows.filter((r) => open.has(r.courseId));
  const lessonsOf = (id: string) => [...(facts.lessons.get(id) ?? [])].sort((a, b) => a - b);
  const position = new Map<string, number>();
  facts.tracks.flat().forEach((id, i) => position.set(id, position.get(id) ?? i));
  /** Newer; at the same time, the later course in track order, then the later lesson. */
  const newer = (r: ResumeRow, than: ResumeRow | undefined) => {
    const time = r.activityAt.getTime() - (than?.activityAt.getTime() ?? -Infinity);
    if (time !== 0 || !than) return time > 0;
    const order = (position.get(r.courseId) ?? -1) - (position.get(than.courseId) ?? -1);
    return order !== 0 ? order > 0 : r.n > than.n;
  };
  /**
   * Rule 2 in a course, from its own newest row, as the course page's Continue reads it
   * (`courseProgress`, K1): that lesson if not completed, else the first after it that is
   * not, else the first before it; no row, the first not completed. None left (rule 3), no
   * lessons, or a course that is not open: its page.
   */
  const enter = (id: string): ResumeTarget => {
    let own: ResumeRow | undefined;
    for (const r of rows) if (r.courseId === id && newer(r, own)) own = r;
    const ended = new Set(
      rows.filter((r) => r.courseId === id && r.status === "completed").map((r) => r.n),
    );
    const left = open.has(id) ? lessonsOf(id).filter((n) => !ended.has(n)) : [];
    const from = own?.n ?? 0;
    const n = left.find((m) => m >= from) ?? left.find((m) => m < from);
    return n === undefined ? { kind: "course", courseId: id } : { kind: "lesson", courseId: id, n };
  };
  const path = (kind: "no-enrolment" | "all-done"): Resume => ({
    target: { kind: "path" },
    because: { kind },
  });

  // Rule 1: the newest activity in a course that is still open; a pass wins a tie.
  let last: ResumeRow | undefined;
  for (const r of rows) if (newer(r, last)) last = r;
  const pass = facts.lastPass && open.has(facts.lastPass.courseId) ? facts.lastPass : null;
  const current =
    pass && (!last || pass.at.getTime() >= last.activityAt.getTime())
      ? pass.courseId
      : last?.courseId;

  if (current === undefined) {
    // Rule 5: the first open course with lessons, in track order, else the first open course
    // (a locked course is never the current one); no enrolment, the path.
    const all = facts.tracks.flat();
    const first =
      all.find((id) => open.has(id) && lessonsOf(id).length > 0) ??
      all.find((id) => open.has(id)) ??
      all[0];
    if (first === undefined) return path("no-enrolment");
    return { target: enter(first), because: { kind: "no-activity" } };
  }
  if (!done.has(current)) {
    // Rules 2 and 3.
    const target = enter(current);
    const kind = target.kind === "lesson" ? "mid-course" : "lessons-completed";
    return { target, because: { kind } };
  }
  // Rule 4: the next course of the track that is not done, else the first; all done, the path.
  const next = nextCourse(facts.tracks, current, done);
  if (next === null) return path("all-done");
  const started = rows.some((r) => r.courseId === next);
  return { target: enter(next), because: { kind: "next-course", doneCourseId: current, started } };
}

/**
 * Where a done course leads (rule 4; the project page's "Go to Course N", P5): in the first
 * track that lists it, the next course not done, else the track's first not done; else null.
 */
export function nextCourse(
  tracks: readonly (readonly string[])[],
  courseId: string,
  done: ReadonlySet<string>,
): string | null {
  const track = tracks.find((courses) => courses.includes(courseId)) ?? [];
  const later = track.slice(track.indexOf(courseId) + 1);
  return later.find((id) => !done.has(id)) ?? track.find((id) => !done.has(id)) ?? null;
}

/**
 * Which parts of a track are open on the path page (decision 0011 Q20; #160, 8.1 row 7): the
 * part holding the current course and the one after it; in a track that does not hold it, the
 * part of its first course not done and the one after it; every course done, its last part.
 * Answers part positions, in order.
 */
export function expandedParts(
  parts: readonly (readonly string[])[],
  current: string | null,
  done: ReadonlySet<string>,
): number[] {
  let at = current === null ? -1 : parts.findIndex((courses) => courses.includes(current));
  if (at < 0) at = parts.findIndex((courses) => courses.some((id) => !done.has(id)));
  if (at < 0) return parts.length > 0 ? [parts.length - 1] : [];
  return at + 1 < parts.length ? [at, at + 1] : [at];
}

/**
 * What the course page may say of a lock and of the quiz (item K1): "Test out available" only
 * for the previous-course lock, which a pass clears; the quiz's state from the learner's own
 * state, or "not passed" for a previous-course lock (a done course has none); else nothing.
 */
export function courseStatus(lock: Lock | null, state: CourseProgress | null) {
  const testOut = lock?.kind === "previous-course";
  const quiz = state ? (state.finished ? "passed" : "not-passed") : testOut ? "not-passed" : null;
  return { testOut, quiz };
}
