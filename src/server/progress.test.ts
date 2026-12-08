import { describe, expect, it } from "vitest";
import {
  courseProgress,
  courseStatus,
  LOCK_KINDS,
  lockOf,
  type CourseProgress,
  type LessonRow,
  type LockFacts,
} from "./progress";

// Plan for Phase 2, section 7.5 and 11.1: the lessons, the project and the practice of a
// course are closed until the previous course in the track is done, or the course itself
// is done; "done" is a passed quiz (decision 0011 Q17). Behind the `course-locks` flag.
const track = ["w01-a", "w02-b", "w03-c", "w04-d"];

const facts = (over: Partial<LockFacts> = {}): LockFacts => ({
  admin: false,
  planLocked: false,
  locksOn: true,
  tracks: [track],
  done: new Set<string>(),
  ...over,
});

const previous = (courseId: string) => ({ kind: "previous-course", courseId });

describe("lockOf: the previous-course lock", () => {
  it("the first course of a track is never locked", () => {
    expect(lockOf("w01-a", facts())).toBeNull();
  });

  it("a middle and the last course are locked by the course before them, which the reason names", () => {
    expect(lockOf("w02-b", facts())).toEqual(previous("w01-a"));
    expect(lockOf("w03-c", facts())).toEqual(previous("w02-b"));
    expect(lockOf("w04-d", facts())).toEqual(previous("w03-c"));
  });

  it("a chain: each pass opens the next course and only that one", () => {
    const done = new Set<string>();
    expect(lockOf("w02-b", facts({ done }))).toEqual(previous("w01-a"));
    done.add("w01-a");
    expect(lockOf("w02-b", facts({ done }))).toBeNull();
    expect(lockOf("w03-c", facts({ done }))).toEqual(previous("w02-b"));
    done.add("w02-b");
    expect(lockOf("w03-c", facts({ done }))).toBeNull();
    expect(lockOf("w04-d", facts({ done }))).toEqual(previous("w03-c"));
  });

  it("test-out out of order: a course done by its own quiz is open, and opens the next one, with nothing before it done", () => {
    const done = new Set(["w03-c"]);
    expect(lockOf("w03-c", facts({ done }))).toBeNull();
    expect(lockOf("w04-d", facts({ done }))).toBeNull();
    // What came before stays locked: a later pass does not open earlier courses.
    expect(lockOf("w02-b", facts({ done }))).toEqual(previous("w01-a"));
  });

  it("phases are one order: the first course of a later phase follows the last of the one before", () => {
    // The access layer flattens a track's phases in order before asking.
    const tracks = [["w01-a", "w02-b", /* phase 2 */ "w03-c"]];
    expect(lockOf("w03-c", facts({ tracks }))).toEqual(previous("w02-b"));
    expect(lockOf("w03-c", facts({ tracks, done: new Set(["w02-b"]) }))).toBeNull();
  });

  it("a course in two tracks is open when it is open in either; the reason names the first track's", () => {
    const other = ["w09-x", "w03-c"];
    expect(lockOf("w03-c", facts({ tracks: [track, other] }))).toEqual(previous("w02-b"));
    expect(lockOf("w03-c", facts({ tracks: [other, track] }))).toEqual(previous("w09-x"));
    expect(lockOf("w03-c", facts({ tracks: [track, other], done: new Set(["w09-x"]) }))).toBeNull();
    expect(lockOf("w03-c", facts({ tracks: [track, other], done: new Set(["w02-b"]) }))).toBeNull();
    // First in one of them: open whatever the other says.
    expect(lockOf("w03-c", facts({ tracks: [track, ["w03-c", "w01-a"]] }))).toBeNull();
  });

  it("only the learner's own tracks count: a track they are not enrolled in neither locks nor opens", () => {
    // In a track the learner is not enrolled in, w03-c follows w09-x, which is done. The
    // access layer passes only enrolled tracks, so that order is not asked about.
    const enrolled = [track];
    expect(lockOf("w03-c", facts({ tracks: enrolled, done: new Set(["w09-x"]) }))).toEqual(
      previous("w02-b"),
    );
  });

  it("a course in none of the learner's tracks has no lock: whether it may be opened at all is the access layer's question", () => {
    expect(lockOf("w99-z", facts())).toBeNull();
    expect(lockOf("w02-b", facts({ tracks: [] }))).toBeNull();
  });

  it("a track that names a course twice, or itself in a loop, is read once over and never hangs", () => {
    const looped = ["w02-b", "w01-a", "w02-b", "w01-a"];
    expect(lockOf("w02-b", facts({ tracks: [looped] }))).toBeNull();
    expect(lockOf("w01-a", facts({ tracks: [looped] }))).toEqual(previous("w02-b"));
    const many = Array.from({ length: 100_000 }, (_, i) => `w${i}`);
    expect(lockOf("w99999", facts({ tracks: [many] }))).toEqual(previous("w99998"));
  });

  it("an admin is never locked", () => {
    for (const id of track) expect(lockOf(id, facts({ admin: true }))).toBeNull();
  });
});

describe("lockOf: the flag", () => {
  it("off means no lock of the previous-course kind for anyone, whatever is done", () => {
    for (const id of [...track, "w99-z"]) {
      expect(lockOf(id, facts({ locksOn: false }))).toBeNull();
      expect(lockOf(id, facts({ locksOn: false, done: new Set(["w01-a"]) }))).toBeNull();
    }
  });
});

describe("lockOf: the plan reason (reserved for Phases 3 and 4; never set in Phase 2)", () => {
  it("is checked before anything that is done, and a passed quiz leaves it standing", () => {
    const done = new Set(track);
    expect(lockOf("w02-b", facts({ planLocked: true, done }))).toEqual({ kind: "plan" });
    expect(lockOf("w01-a", facts({ planLocked: true, done }))).toEqual({ kind: "plan" });
  });

  it("does not depend on the course-locks flag", () => {
    expect(lockOf("w01-a", facts({ planLocked: true, locksOn: false }))).toEqual({ kind: "plan" });
  });

  it("an admin is not plan-locked either", () => {
    expect(lockOf("w02-b", facts({ planLocked: true, admin: true }))).toBeNull();
  });
});

describe("lockOf: the reasons", () => {
  it("come from a fixed list, and each carries only a kind and, for the previous course, its id", () => {
    expect(LOCK_KINDS).toEqual(["plan", "previous-course"]);
    const reasons = [lockOf("w02-b", facts()), lockOf("w02-b", facts({ planLocked: true }))];
    expect(reasons.map((reason) => reason && Object.keys(reason).sort())).toEqual([
      ["courseId", "kind"],
      ["kind"],
    ]);
    for (const reason of reasons) expect(LOCK_KINDS).toContain(reason?.kind);
  });
});

// Plan item K1 (sections 7.0, 7.5 and 8): what the course page shows of a learner's own
// lessons: each lesson's mark, the count, "Done" or "Done by quiz", and the lesson that
// Continue leads to, by rule 2 of the resume target applied inside this course.
describe("courseProgress: marks, counts, done and Continue on the course page", () => {
  const lessons = [1, 2, 3, 4, 5];
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 7, 9, minute));
  const row = (
    n: number,
    status: LessonRow["status"],
    minute: number,
    needsRecheck = false,
  ): LessonRow => ({ n, status, needsRecheck, activityAt: at(minute) });

  it("before any row: every lesson is new, 0 done, and Continue leads to the first lesson", () => {
    expect(courseProgress(lessons, [], false)).toEqual({
      marks: [
        { n: 1, mark: "new" },
        { n: 2, mark: "new" },
        { n: 3, mark: "new" },
        { n: 4, mark: "new" },
        { n: 5, mark: "new" },
      ],
      done: 0,
      total: 5,
      finished: null,
      next: 1,
    });
  });

  it("marks each lesson by its row: done, done with a re-check (still done), started, new", () => {
    const progress = courseProgress(
      lessons,
      [row(1, "completed", 1), row(2, "completed", 2, true), row(3, "started", 3)],
      false,
    );
    expect(progress.marks.map((mark) => mark.mark)).toEqual([
      "done",
      "recheck",
      "started",
      "new",
      "new",
    ]);
    // A completion that needs a re-check counts as done (decision 0012).
    expect(progress.done).toBe(2);
  });

  it("a row for a lesson the course no longer has is neither marked nor counted", () => {
    const progress = courseProgress(
      [1, 2],
      [row(1, "completed", 1), row(7, "completed", 2)],
      false,
    );
    expect(progress.marks).toEqual([
      { n: 1, mark: "done" },
      { n: 2, mark: "new" },
    ]);
    expect(progress).toMatchObject({ done: 1, total: 2, next: 2 });
  });

  it("Continue: the lesson touched last when it is not completed", () => {
    const rows = [row(1, "completed", 1), row(4, "started", 9), row(2, "started", 3)];
    expect(courseProgress(lessons, rows, false).next).toBe(4);
  });

  it("Continue: after a completed last lesson, the first one after it that is not completed", () => {
    // Lesson 1 left with Next before a pass (started), lesson 2 passed last, lesson 3 done.
    const rows = [row(1, "started", 1), row(2, "completed", 5), row(3, "completed", 2)];
    expect(courseProgress(lessons, rows, false).next).toBe(4);
  });

  it("Continue: when every lesson after it is completed, the first one before it that is not", () => {
    const rows = [
      row(1, "completed", 1),
      row(2, "started", 2),
      row(4, "completed", 3),
      row(5, "completed", 9),
      row(3, "completed", 4),
    ];
    expect(courseProgress(lessons, rows, false).next).toBe(2);
  });

  it("Continue: a re-check still counts as completed, so it is not where Continue leads", () => {
    const rows = [row(1, "completed", 1, true), row(2, "completed", 2, true)];
    expect(courseProgress(lessons, rows, false).next).toBe(3);
  });

  it("Continue follows activity, not the row's last change (item ACT1; the owner, 2026-12-08)", () => {
    // Lessons 2 and 3 completed, lesson 7 typed in and never run: a draft saved to completed
    // lesson 2 afterwards is not activity, so lesson 2 keeps its older time and Continue is 7.
    const seven = [1, 2, 3, 4, 5, 6, 7, 8];
    const typed = [row(2, "completed", 1), row(3, "completed", 2), row(7, "started", 5)];
    expect(courseProgress(seven, typed, false).next).toBe(7);
    // A Run of lesson 2 is: it is the newest, so the first lesson after it not completed.
    const ran = [row(2, "completed", 9), row(3, "completed", 2), row(7, "started", 5)];
    expect(courseProgress(seven, ran, false).next).toBe(4);
  });

  it("a lesson row carries `activityAt` and no `updatedAt` (item ACT1)", () => {
    // @ts-expect-error the readers answer activity, never the row's last change
    const old: LessonRow = { n: 1, status: "started", needsRecheck: false, updatedAt: at(1) };
    expect(old).toBeDefined();
  });

  it("Continue: of two rows with the same time, the later lesson counts as the last one", () => {
    const rows = [row(2, "started", 4), row(3, "started", 4)];
    expect(courseProgress(lessons, rows, false).next).toBe(3);
  });

  it("lessons given out of order are read in order, for the marks and for Continue", () => {
    const progress = courseProgress([3, 1, 2], [row(1, "completed", 5)], false);
    expect(progress.marks.map(({ n }) => n)).toEqual([1, 2, 3]);
    expect(progress.next).toBe(2);
  });

  it("every lesson completed and the quiz not passed: no lesson to continue, and not done", () => {
    const rows = lessons.map((n) => row(n, "completed", n));
    expect(courseProgress(lessons, rows, false)).toMatchObject({
      done: 5,
      total: 5,
      finished: null,
      next: null,
    });
  });

  it("the quiz passed with every lesson completed: Done, and no lesson to continue", () => {
    const rows = lessons.map((n) => row(n, "completed", n, n === 2));
    expect(courseProgress(lessons, rows, true)).toMatchObject({
      done: 5,
      finished: "done",
      next: null,
    });
  });

  it("the quiz passed without every lesson: Done by quiz, the real count, and never a lesson to continue", () => {
    expect(courseProgress(lessons, [], true)).toMatchObject({
      done: 0,
      total: 5,
      finished: "by-quiz",
      next: null,
    });
    const some = courseProgress(lessons, [row(1, "completed", 1), row(2, "started", 2)], true);
    expect(some).toMatchObject({ done: 1, finished: "by-quiz", next: null });
  });

  it("a course without lessons: nothing to count or continue; a passed quiz makes it done", () => {
    expect(courseProgress([], [], false)).toEqual({
      marks: [],
      done: 0,
      total: 0,
      finished: null,
      next: null,
    });
    expect(courseProgress([], [], true).finished).toBe("done");
  });
});

// Reviewer 6 on #154: the course page says "Test out available" only for the previous-course
// lock, which a quiz pass clears; a plan lock is not cleared by a pass (section 4.5). The
// quiz step's state comes from the learner's own state, or, for a previous-course lock, from
// the lock itself (a course that is done is never locked by the course before it).
describe("courseStatus: what the course page may say of a lock and of the quiz", () => {
  const state = (finished: CourseProgress["finished"]): CourseProgress => ({
    marks: [],
    done: 0,
    total: 0,
    finished,
    next: null,
  });

  it("open: no test-out; the quiz passed or not from the state", () => {
    expect(courseStatus(null, state(null))).toEqual({ testOut: false, quiz: "not-passed" });
    expect(courseStatus(null, state("by-quiz"))).toEqual({ testOut: false, quiz: "passed" });
    expect(courseStatus(null, state("done"))).toEqual({ testOut: false, quiz: "passed" });
  });

  it("locked by the previous course: test-out, and the quiz not passed", () => {
    expect(courseStatus({ kind: "previous-course", courseId: "w01-a" }, null)).toEqual({
      testOut: true,
      quiz: "not-passed",
    });
  });

  it("locked by the plan: no test-out, and nothing said of the quiz", () => {
    expect(courseStatus({ kind: "plan" }, null)).toEqual({ testOut: false, quiz: null });
  });

  it("no state and no lock (nothing read): nothing said of the quiz", () => {
    expect(courseStatus(null, null)).toEqual({ testOut: false, quiz: null });
  });
});
