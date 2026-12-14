import { describe, expect, it } from "vitest";
import {
  courseProgress,
  expandedParts,
  nextCourse,
  resumeTarget,
  type ResumeFacts,
  type ResumeRow,
} from "./progress";

// Plan for Phase 2, section 7.0, "The resume target" (rules 1 to 5), and section 8's first row;
// built by T2a (architect's ruling, issue #160). Rule 3's project and quiz pages do not exist
// until J1 and QZ2, so it gives the course page.
const C1 = "w01-a";
const C2 = "w02-b";
const C3 = "w03-c";
const ELEVEN = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const at = (minute: number) => new Date(Date.UTC(2026, 11, 7, 9, minute));
const row = (
  courseId: string,
  n: number,
  status: ResumeRow["status"],
  minute: number,
): ResumeRow => ({ courseId, n, status, activityAt: at(minute) });
const completed = (courseId: string, ns: number[], minute = 0) =>
  ns.map((n) => row(courseId, n, "completed", minute));

const facts = (over: Partial<ResumeFacts> = {}): ResumeFacts => ({
  tracks: [[C1, C2, C3]],
  open: new Set([C1, C2, C3]),
  lessons: new Map([
    [C1, ELEVEN],
    [C2, [1, 2, 3]],
    [C3, [1, 2]],
  ]),
  done: new Set(),
  rows: [],
  lastPass: null,
  ...over,
});
const lesson = (courseId: string, n: number) => ({ kind: "lesson", courseId, n });
const course = (courseId: string) => ({ kind: "course", courseId });
const PATH = { kind: "path" };
const target = (f: ResumeFacts) => resumeTarget(f).target;
const because = (f: ResumeFacts) => resumeTarget(f).because;

describe("resumeTarget, rule 5: no activity", () => {
  it("section 8, no activity: lesson 1 of the first course of the first enrolled track", () => {
    expect(target(facts())).toEqual(lesson(C1, 1));
  });

  it("the first course that has lessons, in track order; its first lesson by number", () => {
    const f = facts({
      tracks: [[C2], [C1, C3]],
      lessons: new Map([
        [C1, [3, 2]],
        [C2, []],
        [C3, [1]],
      ]),
    });
    expect(target(f)).toEqual(lesson(C1, 2));
  });

  it("only an open course: the first open one with lessons, else the first open course's page; a locked course is never current", () => {
    const f = facts({
      open: new Set([C1, C3]),
      lessons: new Map([
        [C2, [1]],
        [C3, [2]],
      ]),
    });
    expect(target(f)).toEqual(lesson(C3, 2));
    expect(target({ ...f, open: new Set([C1]) })).toEqual(course(C1));
    // Nothing open at all (a plan lock on every course): the first course's page.
    expect(target({ ...f, open: new Set() })).toEqual(course(C1));
  });

  it("enrolled, but no course has lessons: the first course's page", () => {
    expect(target(facts({ lessons: new Map() }))).toEqual(course(C1));
  });

  it("no enrolment (no course in any track): the path", () => {
    expect(target(facts({ tracks: [], open: new Set() }))).toEqual(PATH);
    expect(target(facts({ tracks: [[]], open: new Set() }))).toEqual(PATH);
  });
});

describe("resumeTarget, rule 1: the current course is that of the newest activity still open", () => {
  it("the newest lesson row decides, across courses", () => {
    const f = facts({
      done: new Set([C1]),
      rows: [row(C1, 3, "started", 9), row(C2, 2, "started", 5)],
    });
    // C1 is done, so rule 4 applies to it: the next course not done, C2, from its own newest row.
    expect(target(f)).toEqual(lesson(C2, 2));
    expect(target({ ...f, done: new Set() })).toEqual(lesson(C1, 3));
  });

  it("a quiz pass newer than every lesson row is the activity", () => {
    const f = facts({
      done: new Set([C1]),
      rows: [row(C2, 2, "started", 1)],
      lastPass: { courseId: C1, at: at(5) },
    });
    expect(target(f)).toEqual(lesson(C2, 2));
  });

  it("a pass at the same time as the newest lesson row wins the tie", () => {
    const f = facts({
      done: new Set([C2]),
      rows: [row(C1, 4, "started", 5)],
      lastPass: { courseId: C2, at: at(5) },
    });
    // The pass of C2 is the activity: rule 4 leads on to C3. The row would have given C1 lesson 4.
    expect(target(f)).toEqual(lesson(C3, 1));
    expect(target({ ...f, lastPass: { courseId: C2, at: at(4) } })).toEqual(lesson(C1, 4));
  });

  it("rows of two courses at the same time: the later course in track order, whatever the row order", () => {
    const a = row(C3, 1, "started", 5);
    const b = row(C1, 7, "started", 5);
    for (const rows of [
      [a, b],
      [b, a],
    ]) {
      expect(target(facts({ rows }))).toEqual(lesson(C3, 1));
      // In the other track order, the other course.
      expect(target(facts({ rows, tracks: [[C3, C2, C1]] }))).toEqual(lesson(C1, 7));
    }
  });

  it("a lesson row newer than the pass is the activity", () => {
    const f = facts({
      done: new Set([C2]),
      rows: [row(C1, 4, "started", 9)],
      lastPass: { courseId: C2, at: at(5) },
    });
    expect(target(f)).toEqual(lesson(C1, 4));
  });

  it("activity in a course that is no longer open counts for nothing (rows and passes)", () => {
    const f = facts({
      open: new Set([C1]),
      rows: [row(C2, 2, "started", 9), row(C1, 5, "started", 1)],
      lastPass: { courseId: C3, at: at(10) },
    });
    expect(target(f)).toEqual(lesson(C1, 5));
    expect(target({ ...f, rows: [row(C2, 2, "started", 9)] })).toEqual(lesson(C1, 1));
  });

  it("of two rows at the same time, the later lesson", () => {
    const f = facts({ rows: [row(C1, 6, "started", 3), row(C1, 2, "started", 3)] });
    expect(target(f)).toEqual(lesson(C1, 6));
  });
});

describe("resumeTarget, rule 2: inside the current course, not done", () => {
  it("section 8, lesson 4 unfinished: lesson 4", () => {
    const f = facts({ rows: [...completed(C1, [1, 2, 3]), row(C1, 4, "started", 5)] });
    expect(target(f)).toEqual(lesson(C1, 4));
  });

  it("section 8, lesson 4 just passed: the first lesson after it that is not completed", () => {
    const f = facts({ rows: [...completed(C1, [1, 2, 3]), row(C1, 4, "completed", 5)] });
    expect(target(f)).toEqual(lesson(C1, 5));
  });

  it("section 8, lesson 1 left with Next (read, so completed): lesson 2", () => {
    expect(target(facts({ rows: [row(C1, 1, "completed", 1)] }))).toEqual(lesson(C1, 2));
  });

  it("section 8, lesson 1 skipped and lesson 5 unfinished: lesson 5", () => {
    expect(target(facts({ rows: [row(C1, 5, "started", 2)] }))).toEqual(lesson(C1, 5));
  });

  it("nothing after it is open: the first before it that is not completed", () => {
    const after = completed(C1, [5, 6, 7, 8, 9, 10, 11], 1);
    const f = facts({ rows: [...after, row(C1, 2, "completed", 1), row(C1, 11, "completed", 4)] });
    expect(target(f)).toEqual(lesson(C1, 1));
  });

  it("activity, not the row's last change (item ACT1; the owner, 2026-12-08): a draft in a completed lesson moves nothing, a Run does", () => {
    // Lessons 2 and 3 completed, then lesson 7 typed in and never run.
    const typed = [...completed(C1, [2], 1), ...completed(C1, [3], 2), row(C1, 7, "started", 5)];
    expect(resumeTarget(facts({ rows: typed }))).toEqual({
      target: lesson(C1, 7),
      because: { kind: "mid-course" },
    });
    // A Run of completed lesson 2 makes it the newest activity: rule 2, the first after it.
    const ran = [...completed(C1, [2], 9), ...completed(C1, [3], 2), row(C1, 7, "started", 5)];
    expect(resumeTarget(facts({ rows: ran }))).toEqual({
      target: lesson(C1, 4),
      because: { kind: "mid-course" },
    });
  });

  it("a resume row carries `activityAt` and no `updatedAt` (item ACT1)", () => {
    // @ts-expect-error rule 1 orders by activity, never by the row's last change
    const old: ResumeRow = { courseId: C1, n: 1, status: "started", updatedAt: at(1) };
    expect(old).toBeDefined();
  });

  it("a completion that needs a re-check is completed: the repository's status, nothing else", () => {
    // `needsRecheck` is not in a resume row at all: a re-check is a completed row.
    const f = facts({ rows: [row(C1, 1, "completed", 1), row(C1, 2, "completed", 2)] });
    expect(target(f)).toEqual(lesson(C1, 3));
  });
});

describe("resumeTarget enters a course as its own Continue does (reviewer M1 on #161)", () => {
  /** What the course page's Continue (K1) gives for that course. */
  const pageNext = (f: ResumeFacts, courseId: string) =>
    courseProgress(
      [...(f.lessons.get(courseId) ?? [])],
      f.rows
        .filter((r) => r.courseId === courseId)
        .map((r) => ({ n: r.n, status: r.status, activityAt: r.activityAt, needsRecheck: false })),
      f.done.has(courseId),
    ).next;
  const cases: [string, ResumeFacts][] = [
    [
      "C1 done; C2 has lesson 3 started and lesson 1 not completed",
      facts({ done: new Set([C1]), rows: [row(C1, 2, "completed", 9), row(C2, 3, "started", 1)] }),
    ],
    [
      "C1 done by quiz; C2 lesson 2 completed last, lesson 1 completed before",
      facts({
        done: new Set([C1]),
        rows: [row(C2, 1, "completed", 1), row(C2, 2, "completed", 2)],
        lastPass: { courseId: C1, at: at(3) },
      }),
    ],
    [
      "wrap-around: C3 tested out, C1 lesson 2 started",
      facts({
        done: new Set([C3]),
        rows: [row(C1, 2, "started", 1)],
        lastPass: { courseId: C3, at: at(2) },
      }),
    ],
    [
      "C1 done; C2 lesson 3 completed last, lessons 1 and 2 open: the first before it",
      facts({
        done: new Set([C1]),
        rows: [row(C2, 3, "completed", 4)],
        lastPass: { courseId: C1, at: at(5) },
      }),
    ],
    [
      "ACT1: lessons 2 and 3 completed, then lesson 7 typed in",
      facts({ rows: [...completed(C1, [2, 3], 1), row(C1, 7, "started", 5)] }),
    ],
    [
      "ACT1: then completed lesson 2 run",
      facts({
        rows: [...completed(C1, [2], 9), ...completed(C1, [3], 1), row(C1, 7, "started", 5)],
      }),
    ],
    [
      "mid-course: two rows at the same time in the current course",
      facts({ rows: [row(C1, 6, "started", 3), row(C1, 2, "started", 3)] }),
    ],
  ];

  it.each(cases)("%s: the same lesson as the course page's Continue", (_name, f) => {
    const { target: to, because: why } = resumeTarget(f);
    expect(to.kind).toBe("lesson");
    if (to.kind !== "lesson") return;
    expect(to.n).toBe(pageNext(f, to.courseId));
    if (why.kind === "next-course") expect(why.started).toBe(true);
  });

  it("the named example: C2 lesson 3, not lesson 1", () => {
    expect(target(cases[0]![1])).toEqual(lesson(C2, 3));
    expect(target(cases[2]![1])).toEqual(lesson(C1, 2));
  });
});

describe("resumeTarget, rule 3: every lesson completed, the course not done", () => {
  it("section 8, every lesson done: the course page until J1 and QZ2 (the project, then the quiz)", () => {
    const f = facts({ rows: completed(C1, ELEVEN, 3) });
    expect(target(f)).toEqual(course(C1));
  });
});

describe("resumeTarget, rule 4: the current course is done", () => {
  it("section 8, done by quiz alone: the next course, never its own lesson 1", () => {
    const f = facts({ done: new Set([C1]), lastPass: { courseId: C1, at: at(1) } });
    expect(target(f)).toEqual(lesson(C2, 1));
  });

  it("done by quiz after some lessons: still the next course", () => {
    const f = facts({
      done: new Set([C1]),
      rows: [row(C1, 4, "started", 1)],
      lastPass: { courseId: C1, at: at(2) },
    });
    expect(target(f)).toEqual(lesson(C2, 1));
  });

  it("the next course's first lesson that is not completed", () => {
    const f = facts({
      done: new Set([C1]),
      rows: [row(C2, 1, "completed", 1), row(C2, 3, "completed", 1)],
      lastPass: { courseId: C1, at: at(2) },
    });
    expect(target(f)).toEqual(lesson(C2, 2));
  });

  it("the next course with every lesson completed: rule 3, its course page", () => {
    const f = facts({
      done: new Set([C1]),
      rows: completed(C2, [1, 2, 3], 1),
      lastPass: { courseId: C1, at: at(2) },
    });
    expect(target(f)).toEqual(course(C2));
  });

  it("a next course without lessons: its course page", () => {
    const f = facts({
      done: new Set([C1]),
      lessons: new Map([[C1, ELEVEN]]),
      lastPass: { courseId: C1, at: at(2) },
    });
    expect(target(f)).toEqual(course(C2));
  });

  it("skips later courses that are done; with no later course left, the first of the track not done", () => {
    const skip = facts({ done: new Set([C1, C2]), lastPass: { courseId: C1, at: at(2) } });
    expect(target(skip)).toEqual(lesson(C3, 1));
    const wrap = facts({ done: new Set([C2, C3]), lastPass: { courseId: C3, at: at(2) } });
    expect(target(wrap)).toEqual(lesson(C1, 1));
  });

  it("every course done: the path", () => {
    const f = facts({ done: new Set([C1, C2, C3]), lastPass: { courseId: C2, at: at(2) } });
    expect(target(f)).toEqual(PATH);
  });

  it("a lesson row in a done course (revisited after the pass) still leads on, never back into it", () => {
    const f = facts({ done: new Set([C1]), rows: [row(C1, 2, "started", 9)] });
    expect(target(f)).toEqual(lesson(C2, 1));
  });

  it("a course in both tracks: rule 4 follows the first enrolled track that lists it, not the last", () => {
    const f = facts({
      tracks: [
        [C3, C1],
        [C1, C2],
      ],
      done: new Set([C1]),
      lastPass: { courseId: C1, at: at(1) },
    });
    // First track: nothing after C1, so the first course not done, C3. The last track gives C2.
    expect(target(f)).toEqual(lesson(C3, 1));
  });

  it("in two tracks, the track that lists the current course first in enrolment order", () => {
    const f = facts({
      tracks: [[C3], [C1, C2]],
      done: new Set([C1]),
      lastPass: { courseId: C1, at: at(1) },
    });
    expect(target(f)).toEqual(lesson(C2, 1));
  });

  it("a next course that is not open (a plan lock) leads to its course page", () => {
    const f = facts({
      open: new Set([C1, C3]),
      done: new Set([C1]),
      lastPass: { courseId: C1, at: at(1) },
    });
    expect(target(f)).toEqual(course(C2));
  });
});

describe("resumeTarget: the case behind the target, for the path page's box (#160, 8.2)", () => {
  it("no enrolment", () => {
    expect(because(facts({ tracks: [], open: new Set() }))).toEqual({ kind: "no-enrolment" });
  });

  it("no activity, also when no course has lessons", () => {
    expect(because(facts())).toEqual({ kind: "no-activity" });
    expect(because(facts({ lessons: new Map() }))).toEqual({ kind: "no-activity" });
  });

  it("mid-course", () => {
    expect(because(facts({ rows: [row(C1, 4, "started", 1)] }))).toEqual({ kind: "mid-course" });
  });

  it("every lesson completed and the course not done", () => {
    expect(because(facts({ rows: completed(C1, ELEVEN) }))).toEqual({
      kind: "lessons-completed",
    });
  });

  it("a course done and the next one opened: which was done, and whether the next is started", () => {
    const f = facts({ done: new Set([C1]), lastPass: { courseId: C1, at: at(5) } });
    expect(because(f)).toEqual({ kind: "next-course", doneCourseId: C1, started: false });
    const started = { ...f, rows: [row(C2, 2, "started", 1)] };
    expect(because(started)).toEqual({ kind: "next-course", doneCourseId: C1, started: true });
    // A row of a course that is not open is not "started".
    const closed = { ...started, open: new Set([C1, C3]) };
    expect(because(closed)).toEqual({ kind: "next-course", doneCourseId: C1, started: false });
  });

  it("every course done", () => {
    const f = facts({ done: new Set([C1, C2, C3]), lastPass: { courseId: C3, at: at(1) } });
    expect(because(f)).toEqual({ kind: "all-done" });
  });
});

describe("expandedParts: the current part and the next (decision 0011 Q20; ruling on #160, Q3)", () => {
  const parts = [[C1, C2], [C3], ["w04-d"], ["w05-e"]];

  it("the part holding the current course, and the one after it", () => {
    expect(expandedParts(parts, C3, new Set())).toEqual([1, 2]);
    expect(expandedParts(parts, "w05-e", new Set())).toEqual([3]);
  });

  it("current course not in this track: the part of the first course not done, and the next", () => {
    expect(expandedParts(parts, null, new Set())).toEqual([0, 1]);
    expect(expandedParts(parts, "w99-elsewhere", new Set([C1, C2]))).toEqual([1, 2]);
  });

  it("every course done: the track's last part only", () => {
    expect(expandedParts(parts, null, new Set([C1, C2, C3, "w04-d", "w05-e"]))).toEqual([3]);
  });

  it("no parts: nothing", () => {
    expect(expandedParts([], null, new Set())).toEqual([]);
  });

  it("empty parts are counted in order and can be the part after", () => {
    expect(expandedParts([[C1], [], [C2]], C1, new Set())).toEqual([0, 1]);
  });
});

describe("nextCourse: where a done course leads (rule 4; the project page's P5, plan item J1b-1)", () => {
  it("the next course of the track that is not done, skipping done ones", () => {
    expect(nextCourse([[C1, C2, C3]], C1, new Set([C1]))).toBe(C2);
    expect(nextCourse([[C1, C2, C3]], C1, new Set([C1, C2]))).toBe(C3);
  });

  it("with no later course left, the first of the track not done; every course done, null", () => {
    expect(nextCourse([[C1, C2, C3]], C3, new Set([C2, C3]))).toBe(C1);
    expect(nextCourse([[C1, C2, C3]], C2, new Set([C1, C2, C3]))).toBeNull();
  });

  it("the first enrolled track that lists the course; a course in no track, null", () => {
    expect(
      nextCourse(
        [
          [C3, C1],
          [C1, C2],
        ],
        C1,
        new Set([C1]),
      ),
    ).toBe(C3);
    expect(nextCourse([[C3], [C1, C2]], C1, new Set([C1]))).toBe(C2);
    expect(nextCourse([[C2, C3]], C1, new Set([C1]))).toBeNull();
    expect(nextCourse([], C1, new Set([C1]))).toBeNull();
  });
});
