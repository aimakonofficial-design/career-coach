import { describe, expect, it, vi } from "vitest";
import { lessonProgressRepo, ProgressRefusal } from "./lesson-progress";

type Db = Parameters<typeof lessonProgressRepo>[0];
type Row = Record<string, unknown>;

// Lesson 1 has an exercise, lesson 2 has none, and there is no lesson 3.
const fingerprints = {
  lesson: (courseId: string, n: number) =>
    courseId === "c1" ? (["print-now", null] as const)[n - 1] : undefined,
};
const at = new Date("2026-11-22T09:00:00.000Z");
/** A row's last activity, unlike its last change (item ACT1). */
const later = new Date("2026-11-22T09:30:00.000Z");

/** A client that records every call and answers what it is given. */
function fakeDb(answers: { raw?: Row[]; one?: Row | null; many?: Row[] } = {}) {
  const $queryRaw = vi.fn(async (...[]: [TemplateStringsArray, ...unknown[]]) => answers.raw ?? []);
  const lessonProgress = {
    findUnique: vi.fn(async (...[]: [{ where: Row }]) => answers.one ?? null),
    findMany: vi.fn(async (...[]: [{ where: Row }]) => answers.many ?? []),
    findFirst: vi.fn(async (...[]: [{ where: Row }]) => answers.one ?? null),
  };
  const db = { $queryRaw, lessonProgress } as unknown as Db;
  const sql = () => {
    const [strings, ...values] = $queryRaw.mock.calls[0]!;
    return { text: strings.join("?"), values };
  };
  return { db, repo: lessonProgressRepo(db, "u1", fingerprints), $queryRaw, lessonProgress, sql };
}

const stored = (over: Row = {}): Row => ({
  id: "row-id",
  userId: "u1",
  courseId: "c1",
  screenIndex: 1,
  contentHash: "print-now",
  status: "started",
  attempts: 2,
  lastCode: "x = 1",
  codeVersion: 4,
  lastRun: null,
  firstRunAt: at,
  completedAt: null,
  createdAt: at,
  updatedAt: at,
  activityAt: later,
  ...over,
});

describe("lessonProgressRepo", () => {
  it("refuses to run without a user id", () => {
    expect(() => lessonProgressRepo(fakeDb().db, "", fingerprints)).toThrow(/user id/);
  });

  it("every read names the user, and a row is answered field by field, without its fingerprint", async () => {
    const { repo, lessonProgress } = fakeDb({ one: stored(), many: [stored()] });
    const one = await repo.get("c1", 1);
    await repo.forCourse("c1");
    await repo.completedCounts(["c1"]);
    await repo.latest();
    expect(lessonProgress.findUnique.mock.calls[0]?.[0].where).toEqual({
      userId_courseId_screenIndex: { userId: "u1", courseId: "c1", screenIndex: 1 },
    });
    expect(lessonProgress.findMany.mock.calls[0]?.[0].where).toEqual({
      userId: "u1",
      courseId: "c1",
    });
    expect(lessonProgress.findMany.mock.calls[1]?.[0].where).toEqual({
      userId: "u1",
      courseId: { in: ["c1"] },
      status: "completed",
    });
    expect(lessonProgress.findFirst.mock.calls[0]?.[0].where).toEqual({ userId: "u1" });
    // The readers of a learner's place answer and order by activity, never the last change
    // (item ACT1); `get` keeps the row's own `updatedAt`.
    expect(lessonProgress.findMany.mock.calls[0]?.[0]).toMatchObject({
      select: { screenIndex: true, status: true, contentHash: true, activityAt: true },
    });
    expect(lessonProgress.findFirst.mock.calls[0]?.[0]).toEqual({
      where: { userId: "u1" },
      select: { courseId: true, screenIndex: true, status: true, activityAt: true },
      orderBy: { activityAt: "desc" },
    });
    expect(one).toEqual({
      n: 1,
      status: "started",
      attempts: 2,
      code: "x = 1",
      codeVersion: 4,
      lastRun: null,
      firstRunAt: at,
      completedAt: null,
      updatedAt: at,
      needsRecheck: false,
      changedSinceStarted: false,
    });
  });

  it("compares the stored fingerprint with the content's and answers only booleans", async () => {
    const flags = async (row: Row, n = 1) => {
      const found = await fakeDb({ one: stored(row) }).repo.get("c1", n);
      return [found?.needsRecheck, found?.changedSinceStarted];
    };
    const done = { status: "completed", completedAt: at };
    expect(await flags({ contentHash: "print-before" })).toEqual([false, true]);
    expect(await flags({ contentHash: "print-before", ...done })).toEqual([true, false]);
    expect(await flags({ contentHash: null, ...done })).toEqual([true, false]);
    expect(await flags(done)).toEqual([false, false]);
    // A lesson without an exercise has nothing that counts as a change.
    expect(await flags({ contentHash: "print-before", screenIndex: 2, ...done }, 2)).toEqual([
      false,
      false,
    ]);

    const list = fakeDb({
      many: [
        stored({ contentHash: "print-before", ...done }),
        stored({ screenIndex: 2, contentHash: null, ...done }),
        stored({ screenIndex: 3, ...done }),
      ],
    });
    expect(await list.repo.forCourse("c1")).toEqual([
      { n: 1, status: "completed", needsRecheck: true, activityAt: later },
      { n: 2, status: "completed", needsRecheck: false, activityAt: later },
    ]);
    expect(await list.repo.completedCounts(["c1", "c2"])).toEqual({ c1: 2, c2: 0 });
    expect(await fakeDb({ one: stored() }).repo.latest()).toEqual({
      courseId: "c1",
      n: 1,
      status: "started",
      activityAt: later,
    });
  });

  it("asks the database nothing for a lesson the content does not have, or for no courses", async () => {
    const { repo, lessonProgress, $queryRaw } = fakeDb({ one: stored() });
    for (const n of [3, 0, 1.5, 10_000, Number.NaN]) expect(await repo.get("c1", n)).toBeNull();
    expect(await repo.get("c2", 1)).toBeNull();
    expect(await repo.completedCounts([])).toEqual({});
    expect(await repo.latest()).not.toBeNull();
    for (const write of [
      () => repo.saveCode("c1", 3, "x", 0),
      () => repo.saveCode("c2", 1, "x", 0),
      () => repo.recordRun("c1", 0, { passed: true, total: 1, failedCheck: null }, at),
      () => repo.markRead("c1", 1.5, at),
    ]) {
      await expect(write()).rejects.toThrow(/no such lesson/);
    }
    expect(lessonProgress.findUnique).not.toHaveBeenCalled();
    expect(lessonProgress.findMany).not.toHaveBeenCalled();
    expect($queryRaw).not.toHaveBeenCalled();
  });

  it("saves code in one statement whose every value is a bound parameter; the fingerprint is the content's", async () => {
    const { repo, sql, lessonProgress } = fakeDb({ raw: [{ code_version: 5 }] });
    expect(await repo.saveCode("c1", 1, "print('mine')", 4)).toEqual({ saved: true, version: 5 });
    const { text, values } = sql();
    expect(text).toMatch(/INSERT INTO "lesson_progress"/);
    expect(text).toMatch(/ON CONFLICT \("user_id", "course_id", "screen_index"\) DO UPDATE/);
    expect(text).toMatch(/"code_version" = p\."code_version" \+ 1/);
    expect(text).toMatch(/CASE WHEN p\."status" = 'completed'\s+THEN p\."content_hash"/);
    // Only from the row's own version (issue #166, S4): a version above it is refused too.
    expect(text).toMatch(/WHERE p\."code_version" = \?/);
    // Activity (item ACT1): set when the row is created or not completed, never on a
    // completed one, decided from the row's own status in the same statement.
    expect(text).toMatch(/"created_at", "updated_at", "activity_at"\)/);
    expect(text).toMatch(
      /"activity_at" = CASE WHEN p\."status" = 'completed'\s+THEN p\."activity_at" ELSE EXCLUDED\."activity_at" END/,
    );
    for (const part of ["u1", "c1", "mine", "print-now"]) expect(text).not.toContain(part);
    expect(values.slice(1)).toEqual(["u1", "c1", 1, "print-now", "print('mine')", 4]);
    expect(lessonProgress.findUnique).not.toHaveBeenCalled();
  });

  it("a refused save reads the newer code of this user's row", async () => {
    const newer = fakeDb({ raw: [], one: { lastCode: "newer", codeVersion: 7 } });
    expect(await newer.repo.saveCode("c1", 1, "old", 4)).toEqual({
      saved: false,
      version: 7,
      code: "newer",
    });
    expect(newer.lessonProgress.findUnique.mock.calls[0]?.[0].where).toEqual({
      userId_courseId_screenIndex: { userId: "u1", courseId: "c1", screenIndex: 1 },
    });
    // A row made by a Run alone has no code yet.
    const none = fakeDb({ raw: [], one: { lastCode: null, codeVersion: 1 } });
    expect(await none.repo.saveCode("c1", 1, "old", 0)).toMatchObject({ saved: false, code: "" });
    await expect(fakeDb({ raw: [] }).repo.saveCode("c1", 1, "x", 0)).rejects.toThrow(/neither/);
  });

  it("refuses a save for a lesson without an exercise and a version that is not one", async () => {
    const { repo, $queryRaw } = fakeDb();
    await expect(repo.saveCode("c1", 2, "x", 0)).rejects.toThrow(/no exercise/);
    for (const version of [-1, 1.5, Number.NaN, 2 ** 31]) {
      await expect(repo.saveCode("c1", 1, "x", version)).rejects.toThrow(/not a version/);
    }
    expect($queryRaw).not.toHaveBeenCalled();
  });

  it("records a run in one statement: the time is the caller's clock and the report is rebuilt", async () => {
    const answer = { status: "completed", completed_at: at, content_hash: "print-now" };
    const { repo, sql } = fakeDb({ raw: [answer] });
    const report = { passed: true, total: 3, failedCheck: null, extra: "print-forged" };
    expect(await repo.recordRun("c1", 1, report, at)).toEqual({
      status: "completed",
      completedAt: at,
      needsRecheck: false,
    });
    const { text, values } = sql();
    expect(text).toMatch(/"attempts" = p\."attempts" \+ EXCLUDED\."attempts"/);
    expect(text).toMatch(
      /"completed_at" = COALESCE\(p\."completed_at", EXCLUDED\."completed_at"\)/,
    );
    expect(text).toMatch(
      /CASE WHEN EXCLUDED\."status" = 'completed' OR p\."status" <> 'completed'\s+THEN EXCLUDED\."content_hash" ELSE p\."content_hash" END/,
    );
    // A Run (and a reading) is always activity, on the database's clock (item ACT1).
    expect(text).toMatch(/"created_at", "updated_at", "activity_at"\)/);
    expect(text).toMatch(/"activity_at" = EXCLUDED\."activity_at"/);
    expect(text).not.toMatch(/CASE WHEN p\."status" = 'completed'\s+THEN p\."activity_at"/);
    for (const part of ["u1", "c1", "print-now", "2026"]) expect(text).not.toContain(part);
    const lastRun = JSON.stringify({
      passed: true,
      total: 3,
      failedCheck: null,
      at: at.toISOString(),
    });
    expect(values.slice(1)).toEqual(["u1", "c1", 1, "print-now", "completed", 1, lastRun, at, at]);

    // A failed run of a completed lesson whose exercise changed: still done, with the note.
    const kept = fakeDb({ raw: [{ ...answer, content_hash: "print-before" }] });
    const fail = { passed: false, total: 3, failedCheck: 2 };
    expect(await kept.repo.recordRun("c1", 1, fail, at)).toMatchObject({ needsRecheck: true });
    expect(kept.sql().values.slice(5)).toEqual([
      "started",
      1,
      JSON.stringify({ ...fail, at: at.toISOString() }),
      at,
      null,
    ]);
    await expect(fakeDb().repo.recordRun("c1", 1, fail, at)).rejects.toThrow(/not returned/);
  });

  it("refuses a run report outside its bounds, a bad date, and a run of a lesson without an exercise", async () => {
    const { repo, $queryRaw } = fakeDb();
    const bad = [
      { passed: true, total: 0, failedCheck: null },
      { passed: true, total: 201, failedCheck: null },
      { passed: true, total: 1.5, failedCheck: null },
      { passed: true, total: 3, failedCheck: 1 },
      { passed: false, total: 3, failedCheck: 0 },
      { passed: false, total: 3, failedCheck: 4 },
      { passed: false, total: 3, failedCheck: 1.5 },
      { passed: "yes" as unknown as boolean, total: 3, failedCheck: null },
      // A run that did not reach the checks is a fail with no failed check, never a pass.
      { passed: true, total: null, failedCheck: null },
      { passed: false, total: null, failedCheck: 1 },
    ];
    for (const report of bad) {
      await expect(repo.recordRun("c1", 1, report, at), JSON.stringify(report)).rejects.toThrow(
        /not a valid run report/,
      );
    }
    const pass = { passed: true, total: 200, failedCheck: null };
    await expect(repo.recordRun("c1", 1, pass, new Date(Number.NaN))).rejects.toThrow();
    await expect(repo.recordRun("c1", 2, pass, at)).rejects.toThrow(/no exercise/);
    expect($queryRaw).not.toHaveBeenCalled();
  });

  it("marks a lesson without an exercise read, with no fingerprint, no run and no attempt", async () => {
    const answer = { status: "completed", completed_at: at, content_hash: null };
    const { repo, sql } = fakeDb({ raw: [answer] });
    expect(await repo.markRead("c1", 2, at)).toEqual({ status: "completed", completedAt: at });
    expect(sql().values.slice(1)).toEqual(["u1", "c1", 2, null, "completed", 0, null, null, at]);
    await expect(repo.markRead("c1", 1, at)).rejects.toThrow(/has an exercise/);
    await expect(repo.markRead("c1", 2, new Date(Number.NaN))).rejects.toThrow(/valid date/);
  });
});

describe("what the repository refuses has a type, so no caller reads a message (plan item A1)", () => {
  const outcome = (call: Promise<unknown>) =>
    call.then(
      () => "resolved",
      (error: unknown) => (error instanceof ProgressRefusal ? error.outcome : error),
    );
  const pass = { passed: true, total: 1, failedCheck: null };

  it("a lesson that is not there is not_found; the wrong kind of lesson, a bad version and a bad report are invalid", async () => {
    const { repo, $queryRaw } = fakeDb();
    expect(await outcome(repo.saveCode("c1", 3, "x", 0))).toBe("not_found");
    expect(await outcome(repo.recordRun("c2", 1, pass, at))).toBe("not_found");
    expect(await outcome(repo.markRead("c1", 0, at))).toBe("not_found");
    expect(await outcome(repo.saveCode("c1", 2, "x", 0))).toBe("invalid");
    expect(await outcome(repo.recordRun("c1", 2, pass, at))).toBe("invalid");
    expect(await outcome(repo.markRead("c1", 1, at))).toBe("invalid");
    expect(await outcome(repo.saveCode("c1", 1, "x", -1))).toBe("invalid");
    expect(await outcome(repo.recordRun("c1", 1, { ...pass, total: 0 }, at))).toBe("invalid");
    expect($queryRaw).not.toHaveBeenCalled();
  });

  it("something that broke is not a refusal: a bad clock, a statement that returned nothing", async () => {
    const { repo } = fakeDb({ raw: [] });
    for (const call of [
      repo.markRead("c1", 2, new Date(Number.NaN)),
      repo.recordRun("c1", 1, pass, at),
      repo.saveCode("c1", 1, "x", 0),
    ]) {
      const thrown = await outcome(call);
      expect(thrown).toBeInstanceOf(Error);
      expect(thrown).not.toBeInstanceOf(ProgressRefusal);
    }
  });

  it("a refusal's message is fixed text: nothing of the code, the course id or the report is in it", async () => {
    const { repo } = fakeDb();
    const secret = "learner-code-marker";
    for (const call of [
      repo.saveCode(secret, 1, secret, 0),
      repo.saveCode("c1", 2, secret, 0),
      repo.saveCode("c1", 1, secret, -1),
    ]) {
      const thrown = await call.catch((error: unknown) => error);
      expect(thrown).toBeInstanceOf(ProgressRefusal);
      expect((thrown as Error).message).not.toContain(secret);
    }
  });

  it("forCourses: this learner's rows in the named courses only, without a fingerprint; none named, no query", async () => {
    const { repo, lessonProgress } = fakeDb({
      many: [
        stored({ status: "completed", contentHash: "print-before" }),
        stored({ screenIndex: 3 }),
        stored({ courseId: "c9", screenIndex: 1 }),
      ],
    });
    expect(await repo.forCourses([])).toEqual([]);
    expect(lessonProgress.findMany).not.toHaveBeenCalled();
    // A re-check is a completed row; a lesson or course the content lacks is left out.
    expect(await repo.forCourses(["c1", "c9"])).toEqual([
      { courseId: "c1", n: 1, status: "completed", activityAt: later },
    ]);
    expect(lessonProgress.findMany.mock.calls[0]?.[0]).toEqual({
      where: { userId: "u1", courseId: { in: ["c1", "c9"] } },
      select: { courseId: true, screenIndex: true, status: true, activityAt: true },
    });
  });
});
