import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Plan item T2a against a real Postgres (the architect's ruling on #160, section 4): the
// path page's reader, `courseAccess(userId).pathState()`, over the real access layer, lock
// rule and repositories. Rows are written straight into the database, as no page or action
// would write them, including rows of a locked course and of a course the learner is not
// enrolled for. Stand-ins are only the flags and the compiled content.
const wired = vi.hoisted(() => ({ flags: [] as string[] }));

vi.mock("./env", async () => {
  const { scratchDatabaseUrl } = await import("../../tests/helpers/test-database");
  const DATABASE_URL = scratchDatabaseUrl(process.env.DATABASE_URL);
  return {
    getEnv: () => ({
      DATABASE_URL,
      APP_ORIGIN: "https://app.example.test",
      get FEATURE_FLAGS() {
        return wired.flags;
      },
    }),
  };
});
vi.mock("./content", () => {
  // One track of three courses in two phases, w01-p with lessons 1 to 8 and the others 1 to 3
  // (an exercise in each); a fourth course in a track nobody here is enrolled in.
  const courses = ["w01-p", "w02-p", "w03-p", "w09-other"];
  const has = (id: string) => courses.includes(id);
  const lessonsOf = (id: string) => (id === "w01-p" ? [1, 2, 3, 4, 5, 6, 7, 8] : [1, 2, 3]);
  return {
    content: () => ({
      getCourse: (_locale: string, id: string) =>
        has(id)
          ? {
              id,
              week: courses.indexOf(id) + 1,
              title: `Title ${id}`,
              fieldLocales: { title: "en" },
              lessons: lessonsOf(id).map((n) => ({ n, title: `Lesson ${n}`, hasExercise: true })),
            }
          : null,
      getScreens: (locale: string, id: string) =>
        has(id) ? { locale, sourceLocale: "en", screens: [] } : null,
      getScreen: (_locale: string, id: string, n: string | number) =>
        has(id) && lessonsOf(id).includes(Number(n))
          ? {
              screen: { contentHash: `hash-${n}` },
              total: lessonsOf(id).length,
              sourceLocale: "en",
            }
          : null,
      getPractice: () => null,
      getQuiz: () => null,
      getTrack: (id: string) =>
        id === "t2a-track"
          ? {
              id,
              name: "Track",
              visibility: "internal",
              phases: [
                { id: "a", name: "A", blurb: "", courses: ["w01-p", "w02-p"] },
                { id: "b", name: "B", blurb: "", courses: ["w03-p"] },
              ],
            }
          : null,
    }),
  };
});

import { courseAccess } from "./course-access";
import { db } from "./db";
import { contentFingerprints } from "./fingerprints";
import { lessonProgressRepo } from "./repositories/lesson-progress";
import { quizAttemptsRepo } from "./repositories/quiz-attempts";

describe("pathState against a real database, with two learners (plan item T2a)", () => {
  const tag = `t2a-path-${crypto.randomUUID()}`;
  let a = "";
  let b = "";
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 7, 9, minute));
  const lessonRow = (
    userId: string,
    courseId: string,
    n: number,
    status: "started" | "completed",
    minute: number,
  ) =>
    db.lessonProgress.create({
      data: {
        userId,
        courseId,
        screenIndex: n,
        status,
        contentHash: `hash-${n}`,
        completedAt: status === "completed" ? at(minute) : null,
        updatedAt: at(minute),
        activityAt: at(minute),
      },
    });
  const pass = (userId: string, courseId: string, minute: number) =>
    db.quizAttempt.create({
      data: { userId, courseId, answers: [0], score: 10, passed: true, takenAt: at(minute) },
    });
  const stateOf = async (userId: string) => (await courseAccess(userId)).pathState("en");
  // A pass and a lesson's activity are both the database's time, stored to the millisecond,
  // and a tie goes to the pass (rule 1): a test that means "later" waits until the database's
  // clock, rounded as the columns round it, has passed the first write's time (item CK1). A
  // time the database's clock does not pass within a second was not the database's.
  const afterDatabaseTime = async (than: Date) => {
    for (let tries = 0; tries < 200; tries++) {
      const [clock] = await db.$queryRaw<{ now: Date }[]>`
        SELECT timezone('UTC', now())::timestamp(3) AS now`;
      if (clock!.now.getTime() > than.getTime()) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`the database's clock did not pass ${than.toISOString()}`);
  };
  const rows = (state: Awaited<ReturnType<typeof stateOf>>) =>
    state.tracks.flatMap((t) => t.parts.flatMap((p) => p.courses));

  beforeAll(async () => {
    expect(
      (await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`)[0]!.name,
    ).toMatch(/_(test|ci)$/);
    a = (await db.user.create({ data: { email: `${tag}-a@example.test` } })).id;
    b = (await db.user.create({ data: { email: `${tag}-b@example.test` } })).id;
    for (const userId of [a, b]) {
      await db.enrollment.create({ data: { userId, trackId: "t2a-track" } });
    }
  });
  beforeEach(async () => {
    await db.lessonProgress.deleteMany({ where: { userId: { in: [a, b] } } });
    await db.quizAttempt.deleteMany({ where: { userId: { in: [a, b] } } });
    wired.flags = ["course-locks"];
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { startsWith: tag } } });
    await db.$disconnect();
  });

  it("a locked course with rows written into the database shows no count and is never current", async () => {
    // A has rows in the locked w02-p, newer than any other, and in a course of no track of A's.
    await lessonRow(a, "w01-p", 1, "completed", 1);
    await lessonRow(a, "w02-p", 2, "started", 9);
    await lessonRow(a, "w09-other", 1, "started", 10);
    const state = await stateOf(a);
    expect(
      rows(state).map(({ id, lock, done, started, current }) => [
        id,
        !!lock,
        done,
        started,
        current,
      ]),
    ).toEqual([
      ["w01-p", false, 1, true, true],
      ["w02-p", true, null, false, false],
      ["w03-p", true, null, false, false],
    ]);
    expect(state.target).toMatchObject({ kind: "lesson", courseId: "w01-p", n: 2 });
    expect(state.because).toEqual({ kind: "mid-course" });
    expect(JSON.stringify(state)).not.toMatch(/w09-other|hash-/);
  });

  it("a second learner's rows and passes never appear", async () => {
    await lessonRow(b, "w01-p", 1, "completed", 1);
    await lessonRow(b, "w01-p", 2, "completed", 2);
    await pass(b, "w01-p", 3);
    await lessonRow(b, "w02-p", 1, "started", 4);
    const mine = await stateOf(a);
    expect(rows(mine).map(({ done, started, finished }) => [done, started, finished])).toEqual([
      [0, false, null],
      [null, false, null],
      [null, false, null],
    ]);
    expect(mine.target).toMatchObject({ kind: "lesson", courseId: "w01-p", n: 1 });
    expect(mine.because).toEqual({ kind: "no-activity" });
    // B's own state is B's: w01-p done by quiz, w02-p open and current.
    const theirs = await stateOf(b);
    expect(
      rows(theirs).map(({ id, finished, done, current }) => [id, finished, done, current]),
    ).toEqual([
      ["w01-p", "by-quiz", 2, false],
      ["w02-p", null, 0, true],
      ["w03-p", null, null, false],
    ]);
    expect(theirs.target).toMatchObject({ kind: "lesson", courseId: "w02-p", n: 1 });
  });

  it("the newest pass leads to the next course; its rows count once it is open", async () => {
    await lessonRow(a, "w01-p", 1, "started", 1);
    await pass(a, "w01-p", 2);
    const state = await stateOf(a);
    expect(state.because).toEqual({ kind: "next-course", doneCourseId: "w01-p", started: false });
    expect(state.target).toMatchObject({ kind: "lesson", courseId: "w02-p", n: 1 });
    expect(state.tracks[0]?.parts.map((p) => p.open)).toEqual([true, true]);
    // The track's and the parts' names carry their language (the track file's, English).
    expect(state.tracks.map(({ title, titleLocale }) => [title, titleLocale])).toEqual([
      ["Track", "en"],
    ]);
    expect(state.tracks[0]?.parts.map(({ title, titleLocale }) => [title, titleLocale])).toEqual([
      ["A", "en"],
      ["B", "en"],
    ]);
  });

  it("with the flag off nothing is locked and every course's rows count", async () => {
    wired.flags = [];
    await lessonRow(a, "w03-p", 3, "completed", 5);
    const state = await stateOf(a);
    expect(rows(state).map((r) => r.done)).toEqual([0, 0, 1]);
    expect(state.target).toMatchObject({ kind: "lesson", courseId: "w03-p", n: 1 });
  });

  it("rule 4 enters the next course from its own newest row, as that course's Continue does (reviewer M1)", async () => {
    // w02-p: lesson 3 started, lesson 1 not completed. Then w01-p is passed, the newest activity.
    await lessonRow(a, "w02-p", 3, "started", 1);
    await pass(a, "w01-p", 2);
    const access = await courseAccess(a);
    const state = await access.pathState("en");
    expect(state.target).toMatchObject({ kind: "lesson", courseId: "w02-p", n: 3 });
    expect(state.because).toEqual({ kind: "next-course", doneCourseId: "w01-p", started: true });
    expect((await access.courseState("w02-p"))?.next).toBe(3);
  });

  it("a pass is compared by the database's time, not taken_at, the app's clock (qa S1)", async () => {
    // As on the fixture server: the action stores taken_at from TEST_NOW, in 2099.
    await db.quizAttempt.create({
      data: {
        userId: a,
        courseId: "w01-p",
        answers: [0],
        score: 10,
        passed: true,
        takenAt: new Date("2099-11-24T09:00:00.000Z"),
      },
    });
    const [clock] = await db.$queryRaw<{ now: Date }[]>`SELECT timezone('UTC', now()) AS now`;
    const stored = await db.quizAttempt.findFirstOrThrow({ where: { userId: a } });
    expect(Math.abs(stored.createdAt.getTime() - clock!.now.getTime())).toBeLessThan(60_000);
    // Then, through the repository, lesson 2 of w02-p passed and lesson 3 failed.
    await afterDatabaseTime(stored.createdAt);
    const lessons = lessonProgressRepo(db, a, contentFingerprints());
    const when = new Date("2099-11-24T09:05:00.000Z");
    await lessons.recordRun("w02-p", 2, { passed: true, total: 1, failedCheck: null }, when);
    await lessons.recordRun("w02-p", 3, { passed: false, total: 1, failedCheck: 1 }, when);
    const state = await stateOf(a);
    expect(state.target).toMatchObject({ kind: "lesson", courseId: "w02-p", n: 3 });
    expect(state.because).toEqual({ kind: "mid-course" });
  });

  it("qa's scenario (item ACT1; the owner, 2026-12-08): typing in a lesson never run makes it current; a draft in a completed lesson is stored and moves nothing; a Run of it does", async () => {
    const place = async (userId: string) => {
      const access = await courseAccess(userId);
      const { target, because } = await access.pathState("en");
      return { target, because, next: (await access.courseState("w01-p"))?.next };
    };
    const mine = lessonProgressRepo(db, a, contentFingerprints());
    // B, a new learner, typed in lesson 5 only.
    await lessonProgressRepo(db, b, contentFingerprints()).saveCode("w01-p", 5, "b = 1", 0);
    const theirs = async () => {
      const state = await stateOf(b);
      expect(state.target).toMatchObject({ kind: "lesson", courseId: "w01-p", n: 5 });
      expect(state.because).toEqual({ kind: "mid-course" });
      expect(rows(state).find((c) => c.id === "w01-p")).toMatchObject({ started: true, done: 0 });
    };
    await theirs();

    // A: lessons 2 and 3 completed, then lesson 7 typed in and never run.
    await lessonRow(a, "w01-p", 2, "completed", 1);
    await lessonRow(a, "w01-p", 3, "completed", 2);
    expect(await place(a)).toMatchObject({ target: { n: 4 }, next: 4 });
    await mine.saveCode("w01-p", 7, "a = 7", 0);
    expect(await place(a)).toMatchObject({
      target: { kind: "lesson", courseId: "w01-p", n: 7 },
      because: { kind: "mid-course" },
      next: 7,
    });
    // Typing in completed lesson 2: the draft is stored, the place stays.
    expect(await mine.saveCode("w01-p", 2, "a = 2", 0)).toEqual({ saved: true, version: 1 });
    expect(await place(a)).toMatchObject({ target: { n: 7 }, next: 7 });
    expect(await mine.get("w01-p", 2)).toMatchObject({
      status: "completed",
      code: "a = 2",
      codeVersion: 1,
    });
    await theirs();
    // A Run of lesson 2 (a fail): it is the newest activity, so rule 2 leads past it.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await mine.recordRun("w01-p", 2, { passed: false, total: 1, failedCheck: 1 }, at(30));
    expect(await place(a)).toMatchObject({
      target: { kind: "lesson", courseId: "w01-p", n: 4 },
      because: { kind: "mid-course" },
      next: 4,
    });
    expect((await mine.get("w01-p", 2))?.status).toBe("completed");
    await theirs();
  });

  it("with a session in another time zone, a pass and a later lesson still compare in order (reviewer F1)", async () => {
    const { PrismaClient } = await import("@/generated/prisma/client");
    const { PrismaPg } = await import("@prisma/adapter-pg");
    const connectionString = process.env.DATABASE_URL;
    const tashkent = new PrismaClient({
      adapter: new PrismaPg({ connectionString, options: "-c TimeZone=Asia/Tashkent" }),
    });
    try {
      const [zone] = await tashkent.$queryRaw<{ TimeZone: string }[]>`SHOW TimeZone`;
      expect(zone?.TimeZone).toBe("Asia/Tashkent");
      // The pass first, as the quiz action stores it, then a lesson of the next course.
      await tashkent.quizAttempt.create({
        data: {
          userId: a,
          courseId: "w01-p",
          answers: [0],
          score: 10,
          passed: true,
          takenAt: at(0),
        },
      });
      const lessons = lessonProgressRepo(tashkent, a, contentFingerprints());
      await afterDatabaseTime(
        (await db.quizAttempt.findFirstOrThrow({ where: { userId: a } })).createdAt,
      );
      await lessons.recordRun("w02-p", 2, { passed: false, total: 1, failedCheck: 1 }, at(1));
      const stored = await db.quizAttempt.findFirstOrThrow({ where: { userId: a } });
      const row = await db.lessonProgress.findFirstOrThrow({ where: { userId: a } });
      // Both in UTC: a few seconds apart at most, never the zone's five hours; the lesson's
      // activity too, written by a Run and by a save (item ACT1).
      expect(Math.abs(row.updatedAt.getTime() - stored.createdAt.getTime())).toBeLessThan(60_000);
      expect(Math.abs(row.activityAt.getTime() - stored.createdAt.getTime())).toBeLessThan(60_000);
      const state = await stateOf(a);
      expect(state.target).toMatchObject({ kind: "lesson", courseId: "w02-p", n: 2 });
      expect(state.because).toEqual({ kind: "mid-course" });
      // A save through the same session: its activity is UTC as well, and leads to lesson 3.
      await lessons.saveCode("w02-p", 3, "x = 1", 0);
      const saved = await db.lessonProgress.findFirstOrThrow({
        where: { userId: a, screenIndex: 3 },
      });
      expect(Math.abs(saved.activityAt.getTime() - stored.createdAt.getTime())).toBeLessThan(
        60_000,
      );
      expect((await stateOf(a)).target).toMatchObject({ courseId: "w02-p", n: 3 });
    } finally {
      await tashkent.$disconnect();
    }
  });

  it("with the app's clock ten minutes ahead, then behind, a pass and a lesson keep their true order (item CK1, #176)", async () => {
    // Through the repositories, as the quiz action and a Run's report write them. Only Date is
    // faked: the app's clock, which Prisma would read for a default it sends itself.
    const quizzes = quizAttemptsRepo(db, a, { quizItems: () => ["item"] });
    const lessons = lessonProgressRepo(db, a, contentFingerprints());
    const passed = { answers: [0], score: 1, passed: true };
    const failed = { passed: false, total: 1, failedCheck: 1 };
    const storedPass = async () =>
      (await db.quizAttempt.findFirstOrThrow({ where: { userId: a } })).createdAt;
    const real = Date.now();
    try {
      for (const skew of [10 * 60_000, -10 * 60_000]) {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(real + skew);
        // A pass of w01-p, then a lesson of w02-p: the learner is in the middle of w02-p.
        await db.quizAttempt.deleteMany({ where: { userId: a } });
        await db.lessonProgress.deleteMany({ where: { userId: a } });
        expect(await quizzes.createIfUnderLimit("w01-p", passed, new Date())).toEqual({
          stored: true,
        });
        const [clock] = await db.$queryRaw<{ now: Date }[]>`SELECT timezone('UTC', now()) AS now`;
        expect(Math.abs((await storedPass()).getTime() - clock!.now.getTime())).toBeLessThan(
          60_000,
        );
        await afterDatabaseTime(await storedPass());
        await lessons.recordRun("w02-p", 2, failed, new Date());
        let state = await stateOf(a);
        expect(state.target).toMatchObject({ kind: "lesson", courseId: "w02-p", n: 2 });
        expect(state.because).toEqual({ kind: "mid-course" });

        // The same two writes the other way round: a lesson of w02-p, then the pass of w01-p.
        // The pass is the newest: the next course, already started, from its own row.
        await db.quizAttempt.deleteMany({ where: { userId: a } });
        await db.lessonProgress.deleteMany({ where: { userId: a } });
        await lessons.recordRun("w02-p", 2, failed, new Date());
        const row = await db.lessonProgress.findFirstOrThrow({ where: { userId: a } });
        await afterDatabaseTime(row.activityAt);
        await quizzes.createIfUnderLimit("w01-p", passed, new Date());
        state = await stateOf(a);
        expect(state.target).toMatchObject({ kind: "lesson", courseId: "w02-p", n: 2 });
        expect(state.because).toEqual({
          kind: "next-course",
          doneCourseId: "w01-p",
          started: true,
        });
        vi.useRealTimers();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("a lesson written while the pass waits on the learner's row is older than the pass, which is inserted after it (item CK2)", async () => {
    const quizzes = quizAttemptsRepo(db, a, { quizItems: () => ["item"] });
    const lessons = lessonProgressRepo(db, a, contentFingerprints());
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked: (pid: number) => void = () => {};
    const granted = new Promise<number>((resolve) => (locked = resolve));
    // A second request of the same learner holds the row, as a parallel submit would.
    const holder = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "users" WHERE "id" = ${a} FOR NO KEY UPDATE`;
        const [me] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        locked(me!.pid);
        await released;
      },
      { timeout: 20_000 },
    );
    try {
      const pid = await granted;
      const submit = quizzes.createIfUnderLimit(
        "w01-p",
        { answers: [0], score: 1, passed: true },
        new Date(),
      );
      const blocked = async () => {
        for (let tries = 0; tries < 400; tries++) {
          const [row] = await db.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
          if (row!.n > 0) return;
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        throw new Error("the pass was never seen waiting on the learner's row");
      };
      await blocked();
      // The lesson lands during the wait: a key share on the row does not wait.
      await lessons.recordRun("w02-p", 2, { passed: false, total: 1, failedCheck: 1 }, new Date());
      const row = await db.lessonProgress.findFirstOrThrow({ where: { userId: a } });
      await afterDatabaseTime(row.activityAt);
      release();
      await holder;
      expect(await submit).toEqual({ stored: true });
    } finally {
      release();
      await holder.catch(() => {});
    }
    // The pass is the newest: the next course, already started, from its own row.
    const state = await stateOf(a);
    expect(state.target).toMatchObject({ kind: "lesson", courseId: "w02-p", n: 2 });
    expect(state.because).toEqual({ kind: "next-course", doneCourseId: "w01-p", started: true });
  });
});
