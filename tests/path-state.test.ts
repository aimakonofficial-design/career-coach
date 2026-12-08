import { describe, expect, it, vi } from "vitest";

// The access layer's default wiring opens the database; these tests give it fakes instead.
vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("@/server/content", () => ({ content: () => ({}) }));

import { buildCourseAccess } from "@/server/course-access";
import type { ResumeRow } from "@/server/progress";

// Plan item T2a; the architect's ruling on #160, sections 4 and 8.2: the path page's reader.
type Deps = Parameters<typeof buildCourseAccess>[0];
type Store = Deps["store"];

const at = (minute: number) => new Date(Date.UTC(2026, 11, 7, 9, minute));
const COURSES: Record<string, { week: number; lessons: number[]; ru: boolean }> = {
  "w01-a": { week: 1, lessons: [1, 2, 3], ru: true },
  "w02-b": { week: 2, lessons: [1, 2], ru: false },
  "w03-c": { week: 3, lessons: [], ru: false },
  "w04-d": { week: 4, lessons: [1], ru: false },
  "w05-e": { week: 5, lessons: [1], ru: false },
};

function store() {
  const tracks: Record<string, unknown> = {
    frontier: {
      id: "frontier",
      name: "Frontier Research Engineer",
      visibility: "internal",
      phases: [
        { id: "p0", name: "Phase 0", blurb: "b", courses: ["w01-a", "w02-b", "w09-gone"] },
        { id: "p1", name: "Phase 1", blurb: "b", courses: ["w03-c"] },
        { id: "p2", name: "Phase 2", blurb: "b", courses: ["w04-d"] },
      ],
    },
    // Not enrolled in the tests unless named: its course w05-e is closed to the learner.
    other: {
      id: "other",
      name: "Other",
      visibility: "public",
      phases: [{ id: "q0", name: "Q0", blurb: "b", courses: ["w05-e", "w01-a"] }],
    },
  };
  const course = (locale: string, id: string) => {
    const c = COURSES[id];
    if (!c) return null;
    const lang = locale === "ru" && c.ru ? "ru" : "en";
    return {
      id,
      week: c.week,
      title: `${id} title ${lang}`,
      fieldLocales: { title: lang },
      lessons: c.lessons.map((n) => ({ n, title: `${id} lesson ${n} ${lang}`, hasExercise: true })),
    };
  };
  const fake = {
    getCourse: vi.fn(course),
    getScreens: vi.fn((locale: string, id: string) => {
      const c = course(locale, id);
      return c && c.lessons.length > 0
        ? { locale, sourceLocale: c.fieldLocales.title, screens: [] }
        : null;
    }),
    getScreen: vi.fn(() => null),
    getTrack: vi.fn((id: string) => tracks[id] ?? null),
    getQuiz: vi.fn(() => null),
  };
  return fake as unknown as Store & typeof fake;
}

/** A learner whose reads are all spies, logged in the order they happen. */
function learner({
  role = "learner" as "learner" | "admin" | null,
  trackIds = ["frontier"],
  passed = [] as string[],
  rows = [] as ResumeRow[],
  lastPass = null as { courseId: string; at: Date } | null,
  locksOn = true,
} = {}) {
  const log: string[] = [];
  const forCourses = vi.fn(async (ids: readonly string[]) => {
    log.push(`rows:${[...ids].sort().join(",")}`);
    // Answers rows of every course asked for, and of a locked one too: the reader must
    // never have asked, and must ignore them if they came.
    return rows;
  });
  const latestPass = vi.fn(async (ids: readonly string[]) => {
    log.push(`pass:${[...ids].sort().join(",")}`);
    return lastPass;
  });
  const deps = {
    role: vi.fn(async () => (log.push("role"), role)),
    trackIds: vi.fn(async () => (log.push("tracks"), trackIds)),
    store: store(),
    passedCourseIds: vi.fn(async () => (log.push("passes"), passed)),
    locksOn: () => locksOn,
    progress: () => ({
      get: vi.fn(),
      completedCounts: vi.fn(),
      forCourse: vi.fn(),
      forCourses,
    }),
    latestPass,
  };
  return { deps: deps as unknown as Deps, log, forCourses, latestPass, spies: deps };
}

const row = (courseId: string, n: number, status: ResumeRow["status"], minute: number) => ({
  courseId,
  n,
  status,
  activityAt: at(minute),
});

describe("pathState: the order of reads (ruling on #160, section 4)", () => {
  it("works out the open set first; the rows and the newest pass are read for open courses only", async () => {
    const l = learner({ rows: [row("w02-b", 1, "completed", 1)] });
    await (await buildCourseAccess(l.deps)).pathState("en");
    // w02-b, w03-c and w04-d are locked (nothing passed); w09-gone is not in the content;
    // w05-e is in a track the learner is not enrolled for.
    expect(l.log).toEqual(["role", "tracks", "passes", "rows:w01-a", "pass:w01-a"]);
    expect(l.forCourses).toHaveBeenCalledTimes(1);
    expect(l.forCourses).toHaveBeenCalledWith(["w01-a"]);
    expect(l.latestPass).toHaveBeenCalledWith(["w01-a"]);
  });

  it("five reads a call, however many courses; with nothing open, neither rows nor passes of a course are read", async () => {
    const l = learner({ passed: ["w01-a", "w02-b"] });
    const access = await buildCourseAccess(l.deps);
    await access.pathState("en");
    expect(l.log).toHaveLength(5);
    expect(l.forCourses).toHaveBeenCalledWith(["w01-a", "w02-b", "w03-c"]);

    const none = learner({ trackIds: [] });
    const state = await (await buildCourseAccess(none.deps)).pathState("en");
    expect(none.log).toEqual(["role", "tracks"]);
    expect(state).toEqual({
      tracks: [],
      target: { kind: "path" },
      because: { kind: "no-enrolment" },
    });
  });

  it("a signed-in user that no longer exists gets nothing and nothing is read", async () => {
    const l = learner({ role: null });
    const state = await (await buildCourseAccess(l.deps)).pathState("en");
    expect(state.tracks).toEqual([]);
    expect(l.log).toEqual(["role"]);
  });

  it("an admin's path is their enrolled tracks, nothing locked", async () => {
    const l = learner({ role: "admin" });
    const state = await (await buildCourseAccess(l.deps)).pathState("en");
    expect(state.tracks.map((t) => t.id)).toEqual(["frontier"]);
    expect(state.tracks[0]?.parts.flatMap((p) => p.courses).every((c) => c.lock === null)).toBe(
      true,
    );
    expect(l.forCourses).toHaveBeenCalledWith(["w01-a", "w02-b", "w03-c", "w04-d"]);
  });
});

describe("pathState: what it returns (ruling on #160, 8.2)", () => {
  it("per track its parts in order with their counts and which are open; per row the facts, and nothing else", async () => {
    const l = learner({ rows: [row("w01-a", 1, "completed", 1), row("w01-a", 2, "started", 2)] });
    const state = await (await buildCourseAccess(l.deps)).pathState("en");
    const [track] = state.tracks;
    expect(track?.id).toBe("frontier");
    expect(track?.title).toBe("Frontier Research Engineer");
    // Track files have one language, the content's base language (designer on #160, T2c).
    expect(track?.titleLocale).toBe("en");
    expect(Object.keys(track ?? {}).sort()).toEqual(["id", "parts", "title", "titleLocale"]);
    expect(
      track?.parts.map(({ id, title, titleLocale, courseCount, open }) => [
        id,
        title,
        titleLocale,
        courseCount,
        open,
      ]),
    ).toEqual([
      ["p0", "Phase 0", "en", 2, true],
      ["p1", "Phase 1", "en", 1, true],
      ["p2", "Phase 2", "en", 1, false],
    ]);
    for (const part of track?.parts ?? []) {
      expect(Object.keys(part).sort()).toEqual([
        "courseCount",
        "courses",
        "id",
        "open",
        "title",
        "titleLocale",
      ]);
    }
    expect(track?.parts.flatMap((p) => p.courses)).toEqual([
      {
        id: "w01-a",
        week: 1,
        title: "w01-a title en",
        titleLocale: "en",
        lock: null,
        finished: null,
        total: 3,
        done: 1,
        started: true,
        current: true,
      },
      {
        id: "w02-b",
        week: 2,
        title: "w02-b title en",
        titleLocale: "en",
        lock: { kind: "previous-course", courseId: "w01-a" },
        finished: null,
        total: 2,
        done: null,
        started: false,
        current: false,
      },
      {
        id: "w03-c",
        week: 3,
        title: "w03-c title en",
        titleLocale: "en",
        lock: { kind: "previous-course", courseId: "w02-b" },
        finished: null,
        total: 0,
        done: null,
        started: false,
        current: false,
      },
      {
        id: "w04-d",
        week: 4,
        title: "w04-d title en",
        titleLocale: "en",
        lock: { kind: "previous-course", courseId: "w03-c" },
        finished: null,
        total: 1,
        done: null,
        started: false,
        current: false,
      },
    ]);
    expect(state.target).toEqual({
      kind: "lesson",
      courseId: "w01-a",
      n: 2,
      title: "w01-a lesson 2 en",
      titleLocale: "en",
    });
    expect(state.because).toEqual({ kind: "mid-course" });
    expect(Object.keys(state).sort()).toEqual(["because", "target", "tracks"]);
    expect(JSON.stringify(state)).not.toMatch(/contentHash|fingerprint|needsRecheck|blurb/);
  });

  it("titles in the page's language, each with the language it is really in", async () => {
    const l = learner();
    const state = await (await buildCourseAccess(l.deps)).pathState("ru");
    const [first, second] = state.tracks[0]?.parts[0]?.courses ?? [];
    // The track's and the parts' names are the track file's, in English, on a Russian page too.
    expect(state.tracks.map((t) => t.titleLocale)).toEqual(["en"]);
    expect(state.tracks[0]?.parts.map((p) => p.titleLocale)).toEqual(["en", "en", "en"]);
    expect([first?.title, first?.titleLocale]).toEqual(["w01-a title ru", "ru"]);
    expect([second?.title, second?.titleLocale]).toEqual(["w02-b title en", "en"]);
    expect(state.target).toMatchObject({ title: "w01-a lesson 1 ru", titleLocale: "ru" });
    expect(state.because).toEqual({ kind: "no-activity" });
  });

  it("a locked course with rows shows no count and is never current; its rows are ignored", async () => {
    // The fake answers w02-b's rows although w02-b is locked and was not asked for.
    const l = learner({ rows: [row("w02-b", 1, "started", 9)] });
    const state = await (await buildCourseAccess(l.deps)).pathState("en");
    const locked = state.tracks[0]?.parts[0]?.courses[1];
    expect(locked).toMatchObject({ id: "w02-b", done: null, started: false, current: false });
    expect(state.target).toMatchObject({ kind: "lesson", courseId: "w01-a", n: 1 });
  });

  it("rows of a course the learner is not enrolled for are ignored", async () => {
    const l = learner({ rows: [row("w05-e", 1, "started", 9)] });
    const state = await (await buildCourseAccess(l.deps)).pathState("en");
    expect(state.target).toMatchObject({ courseId: "w01-a", n: 1 });
    expect(JSON.stringify(state)).not.toContain("w05-e");
  });

  it("a course done by quiz, then the next: done counts, 'by-quiz', and the case names the course that was done", async () => {
    const l = learner({
      passed: ["w01-a"],
      rows: [row("w01-a", 1, "completed", 1)],
      lastPass: { courseId: "w01-a", at: at(2) },
    });
    const state = await (await buildCourseAccess(l.deps)).pathState("en");
    const [first, second] = state.tracks[0]?.parts[0]?.courses ?? [];
    expect(first).toMatchObject({ finished: "by-quiz", done: 1, total: 3, current: false });
    expect(second).toMatchObject({ lock: null, done: 0, started: false, current: true });
    expect(state.target).toMatchObject({ kind: "lesson", courseId: "w02-b", n: 1 });
    expect(state.because).toEqual({ kind: "next-course", doneCourseId: "w01-a", started: false });
  });

  it("every course done: the path, its last part open, no current row", async () => {
    const all = ["w01-a", "w02-b", "w03-c", "w04-d"];
    const l = learner({ passed: all, lastPass: { courseId: "w04-d", at: at(1) } });
    const state = await (await buildCourseAccess(l.deps)).pathState("en");
    expect(state.target).toEqual({ kind: "path" });
    expect(state.because).toEqual({ kind: "all-done" });
    expect(state.tracks[0]?.parts.map((p) => p.open)).toEqual([false, false, true]);
    const courses = state.tracks[0]?.parts.flatMap((p) => p.courses) ?? [];
    expect(courses.map((c) => c.finished)).toEqual(["by-quiz", "by-quiz", "done", "by-quiz"]);
    expect(courses.some((c) => c.current)).toBe(false);
  });

  it("every lesson completed, not done: the course page", async () => {
    const rows = [1, 2, 3].map((n) => row("w01-a", n, "completed", n));
    const state = await (await buildCourseAccess(learner({ rows }).deps)).pathState("en");
    expect(state.target).toEqual({ kind: "course", courseId: "w01-a" });
    expect(state.because).toEqual({ kind: "lessons-completed" });
    expect(state.tracks[0]?.parts[0]?.courses[0]).toMatchObject({ done: 3, current: true });
  });

  it("a course in two tracks is current on one row only; each track has its own open parts", async () => {
    const l = learner({ trackIds: ["frontier", "other"], locksOn: false });
    const state = await (await buildCourseAccess(l.deps)).pathState("en");
    const current = state.tracks
      .flatMap((t) => t.parts.flatMap((p) => p.courses))
      .filter((c) => c.current);
    expect(current.map((c) => c.id)).toEqual(["w01-a"]);
    expect(state.tracks[1]?.parts.map((p) => p.open)).toEqual([true]);
  });

  it("with the flag off nothing is locked and every course's rows are read", async () => {
    const l = learner({ locksOn: false });
    const state = await (await buildCourseAccess(l.deps)).pathState("en");
    expect(state.tracks[0]?.parts.flatMap((p) => p.courses).map((c) => c.done)).toEqual([
      0, 0, 0, 0,
    ]);
  });

  it("a failure to read the passes fails the call before any row is read", async () => {
    const l = learner();
    l.spies.passedCourseIds.mockRejectedValueOnce(new Error("database down"));
    await expect((await buildCourseAccess(l.deps)).pathState("en")).rejects.toThrow(
      "database down",
    );
    expect(l.forCourses).not.toHaveBeenCalled();
    expect(l.latestPass).not.toHaveBeenCalled();
  });
});

describe("pathState: work per call is linear in the number of courses (security S1 on #161)", () => {
  /** A track of `n` courses in parts of ten, each course with two lessons; every lookup counted. */
  async function lookups(n: number, role: "learner" | "admin" = "learner") {
    const ids = Array.from({ length: n }, (_, i) => `w${String(i + 1).padStart(2, "0")}-x${i}`);
    let calls = 0;
    const course = (_locale: string, id: string) =>
      ids.includes(id)
        ? {
            id,
            week: 1,
            title: id,
            fieldLocales: { title: "en" },
            lessons: [1, 2].map((m) => ({ n: m, title: `L${m}`, hasExercise: true })),
          }
        : null;
    const parts = Array.from({ length: Math.ceil(n / 10) }, (_, p) => ({
      id: `p${p}`,
      name: `P${p}`,
      blurb: "",
      courses: ids.slice(p * 10, p * 10 + 10),
    }));
    const count =
      <A extends unknown[], R>(f: (...args: A) => R) =>
      (...args: A) => {
        calls += 1;
        return f(...args);
      };
    const s = {
      getCourse: count(course),
      getScreens: count((locale: string, id: string) => ({
        locale,
        sourceLocale: "en",
        screens: [id],
      })),
      getScreen: count(() => null),
      getTrack: count(() => ({ id: "big", name: "Big", visibility: "internal", phases: parts })),
      getQuiz: count(() => null),
    } as unknown as Store;
    const access = await buildCourseAccess({
      ...learner({ role, trackIds: ["big"], passed: ids.slice(0, n / 2) }).deps,
      store: s,
    });
    calls = 0;
    await access.pathState("en");
    return calls;
  }

  it("at most five store lookups per course and five more, for a learner and an admin", async () => {
    for (const role of ["learner", "admin"] as const) {
      for (const n of [10, 60])
        expect(await lookups(n, role), `${role} ${n}`).toBeLessThanOrEqual(5 * n + 5);
    }
  });
});
