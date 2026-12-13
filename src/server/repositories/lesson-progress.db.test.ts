import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { scratchDatabaseUrl } from "../../../tests/helpers/test-database";
import { lessonProgressRepo } from "./lesson-progress";

// What the fake client in lesson-progress.test.ts cannot prove: each write is one atomic
// statement under parallel writes, the rules of decision 0012 hold on real rows, the
// migration's CHECK constraints and unique key hold, one learner never sees another's
// rows, and deleting a user removes them. Run with `pnpm test:db` (a database whose name
// ends in _test or _ci; any other is refused, see tests/helpers/test-database.ts).
describe("lessonProgressRepo against a real database", () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: scratchDatabaseUrl(process.env.DATABASE_URL) }),
  });
  const tag = `d1-lessons-${crypto.randomUUID()}`;
  const course = "w01-course";
  const other = "w02-course";
  // The compiled content, as the repository sees it. Lesson 2 of the course has no exercise.
  let content: Record<string, (string | null)[]>;
  const fingerprints = { lesson: (id: string, n: number) => content[id]?.[n - 1] };
  let a = "";
  let b = "";
  const repo = (userId: string) => lessonProgressRepo(db, userId, fingerprints);
  const row = (userId: string, n: number, courseId = course) =>
    db.lessonProgress.findUniqueOrThrow({
      where: { userId_courseId_screenIndex: { userId, courseId, screenIndex: n } },
    });
  const at = new Date("2026-11-22T09:00:00.000Z");
  const later = new Date("2026-11-22T10:30:00.000Z");
  const pass = { passed: true, total: 3, failedCheck: null };
  const fail = { passed: false, total: 3, failedCheck: 2 };

  beforeAll(async () => {
    a = (await db.user.create({ data: { email: `${tag}-a@example.test` } })).id;
    b = (await db.user.create({ data: { email: `${tag}-b@example.test` } })).id;
  });
  beforeEach(async () => {
    content = { [course]: ["print-one", null, "print-three"], [other]: ["other-one"] };
    await db.lessonProgress.deleteMany({ where: { userId: { in: [a, b] } } });
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { startsWith: tag } } });
    await db.$disconnect();
  });

  it("saves code with a version the server raises, and refuses a stale save with the newer code", async () => {
    expect(await repo(a).get(course, 1)).toBeNull();
    expect(await repo(a).saveCode(course, 1, "x = 1", 0)).toEqual({ saved: true, version: 1 });
    expect(await repo(a).saveCode(course, 1, "x = 2", 1)).toEqual({ saved: true, version: 2 });
    // Another device still holds version 1.
    expect(await repo(a).saveCode(course, 1, "stale", 1)).toEqual({
      saved: false,
      version: 2,
      code: "x = 2",
    });
    const mine = await repo(a).get(course, 1);
    expect(mine).toMatchObject({
      n: 1,
      status: "started",
      attempts: 0,
      code: "x = 2",
      codeVersion: 2,
      lastRun: null,
      firstRunAt: null,
      completedAt: null,
      needsRecheck: false,
      changedSinceStarted: false,
    });
    expect(Math.abs(Date.now() - (mine?.updatedAt.getTime() ?? 0))).toBeLessThan(60_000);
    expect(Math.abs(Date.now() - (await row(a, 1)).createdAt.getTime())).toBeLessThan(60_000);
    expect((await row(a, 1)).contentHash).toBe("print-one");

    // The other learner has no row, and their save is their own.
    expect(await repo(b).get(course, 1)).toBeNull();
    expect(await repo(b).saveCode(course, 1, "theirs", 0)).toEqual({ saved: true, version: 1 });
    expect((await repo(a).get(course, 1))?.code).toBe("x = 2");
    expect((await repo(b).get(course, 1))?.code).toBe("theirs");
  });

  it("parallel first saves store one row and one of them; parallel runs are all counted", async () => {
    const saves = await Promise.all(
      Array.from({ length: 8 }, (_, i) => repo(a).saveCode(course, 1, `code ${i}`, 0)),
    );
    const saved = saves.filter((s) => s.saved);
    expect(saved).toHaveLength(1);
    const stored = await row(a, 1);
    expect(stored.codeVersion).toBe(1);
    for (const s of saves) {
      if (!s.saved) expect(s).toEqual({ saved: false, version: 1, code: stored.lastCode });
    }

    await Promise.all(Array.from({ length: 10 }, () => repo(a).recordRun(course, 3, fail, at)));
    expect(await db.lessonProgress.count({ where: { userId: a } })).toBe(2);
    expect((await row(a, 3)).attempts).toBe(10);
    // The unique key itself.
    await expect(
      db.lessonProgress.create({ data: { userId: a, courseId: course, screenIndex: 3 } }),
    ).rejects.toThrow();
  });

  it("records runs: a fail leaves the lesson started, a pass completes it, and it stays completed", async () => {
    expect(await repo(a).recordRun(course, 1, fail, at)).toEqual({
      status: "started",
      completedAt: null,
      needsRecheck: false,
    });
    expect(await repo(a).get(course, 1)).toMatchObject({
      status: "started",
      attempts: 1,
      code: null,
      codeVersion: 0,
      lastRun: { ...fail, at: at.toISOString() },
      firstRunAt: at,
      completedAt: null,
    });
    expect(await repo(a).recordRun(course, 1, pass, later)).toEqual({
      status: "completed",
      completedAt: later,
      needsRecheck: false,
    });
    const afterFail = await repo(a).recordRun(course, 1, fail, new Date(later.getTime() + 1000));
    expect(afterFail).toEqual({ status: "completed", completedAt: later, needsRecheck: false });
    expect(await repo(a).get(course, 1)).toMatchObject({
      status: "completed",
      attempts: 3,
      lastRun: { ...fail, at: new Date(later.getTime() + 1000).toISOString() },
      firstRunAt: at,
      completedAt: later,
    });
    // A first run that passes.
    expect(await repo(a).recordRun(course, 3, pass, at)).toMatchObject({ completedAt: at });
    expect(await repo(a).get(course, 3)).toMatchObject({ attempts: 1, firstRunAt: at });
  });

  it("decision 0012: a completed lesson whose exercise changed needs a re-check, stays done, and only a pass clears it", async () => {
    await repo(a).saveCode(course, 1, "mine", 0);
    await repo(a).recordRun(course, 1, pass, at);
    content[course]![0] = "print-one-changed";

    expect(await repo(a).get(course, 1)).toMatchObject({
      status: "completed",
      needsRecheck: true,
      changedSinceStarted: false,
      code: "mine",
    });
    expect(await repo(a).forCourse(course)).toEqual([
      { n: 1, status: "completed", needsRecheck: true, activityAt: expect.any(Date) as Date },
    ]);
    expect(await repo(a).completedCounts([course])).toEqual({ [course]: 1 });

    // A save and a failed Run keep the stored fingerprint and the completion.
    expect(await repo(a).saveCode(course, 1, "again", 1)).toEqual({ saved: true, version: 2 });
    expect(await repo(a).recordRun(course, 1, fail, later)).toEqual({
      status: "completed",
      completedAt: at,
      needsRecheck: true,
    });
    expect(await row(a, 1)).toMatchObject({ contentHash: "print-one", status: "completed" });
    expect((await repo(a).get(course, 1))?.needsRecheck).toBe(true);

    // A pass stores the new one; the lesson was first completed when it was.
    expect(await repo(a).recordRun(course, 1, pass, later)).toEqual({
      status: "completed",
      completedAt: at,
      needsRecheck: false,
    });
    expect((await row(a, 1)).contentHash).toBe("print-one-changed");
    expect((await repo(a).get(course, 1))?.needsRecheck).toBe(false);
  });

  it("a started lesson whose exercise changed says so until the first save or Run", async () => {
    await repo(a).saveCode(course, 1, "mine", 0);
    await repo(a).recordRun(course, 3, fail, at);
    content[course] = ["print-one-changed", null, "print-three-changed"];
    for (const n of [1, 3]) {
      expect(await repo(a).get(course, n)).toMatchObject({
        status: "started",
        needsRecheck: false,
        changedSinceStarted: true,
      });
    }
    await repo(a).saveCode(course, 1, "mine again", 1);
    await repo(a).recordRun(course, 3, fail, later);
    expect((await row(a, 1)).contentHash).toBe("print-one-changed");
    expect((await row(a, 3)).contentHash).toBe("print-three-changed");
    for (const n of [1, 3]) {
      expect((await repo(a).get(course, n))?.changedSinceStarted).toBe(false);
    }
  });

  it("marks a lesson without an exercise read, once, and keeps each kind of lesson to its own writes", async () => {
    expect(await repo(a).markRead(course, 2, at)).toEqual({ status: "completed", completedAt: at });
    expect(await repo(a).markRead(course, 2, later)).toEqual({
      status: "completed",
      completedAt: at,
    });
    expect(await row(a, 2)).toMatchObject({ contentHash: null, attempts: 0, lastRun: null });
    expect(await repo(a).get(course, 2)).toMatchObject({
      status: "completed",
      needsRecheck: false,
    });

    await expect(repo(a).markRead(course, 1, at)).rejects.toThrow(/has an exercise/);
    await expect(repo(a).recordRun(course, 2, pass, at)).rejects.toThrow(/no exercise/);
    await expect(repo(a).saveCode(course, 2, "x", 0)).rejects.toThrow(/no exercise/);
    // A lesson that is not in the content is never written.
    await expect(repo(a).markRead(course, 4, at)).rejects.toThrow(/no such lesson/);
    await expect(repo(a).recordRun("w99-none", 1, pass, at)).rejects.toThrow(/no such lesson/);
    await expect(repo(a).saveCode(course, 4, "x", 0)).rejects.toThrow(/no such lesson/);
    expect(await db.lessonProgress.count({ where: { userId: a } })).toBe(1);

    // The lesson gains an exercise: the reading is still a completion, with the note.
    content[course]![1] = "print-two";
    expect(await repo(a).get(course, 2)).toMatchObject({ status: "completed", needsRecheck: true });
    // It loses it again: nothing in it counts as a change.
    content[course]![1] = null;
    expect((await repo(a).get(course, 2))?.needsRecheck).toBe(false);
  });

  it("lists, counts and finds the latest for this learner only, and never returns a fingerprint", async () => {
    await repo(a).recordRun(course, 3, pass, at);
    await repo(a).markRead(course, 2, at);
    await repo(a).saveCode(course, 1, "mine", 0);
    await repo(a).recordRun(other, 1, fail, at);
    await repo(b).recordRun(other, 1, pass, at);
    await repo(b).recordRun(course, 1, pass, at);
    await db.lessonProgress.updateMany({
      where: { userId: b },
      data: { activityAt: new Date(Date.now() + 3_600_000) },
    });
    await db.lessonProgress.updateMany({
      where: { userId: a, courseId: course, screenIndex: 2 },
      data: { activityAt: new Date(Date.now() + 60_000) },
    });

    const list = await repo(a).forCourse(course);
    expect(list.map(({ n, status, needsRecheck }) => ({ n, status, needsRecheck }))).toEqual([
      { n: 1, status: "started", needsRecheck: false },
      { n: 2, status: "completed", needsRecheck: false },
      { n: 3, status: "completed", needsRecheck: false },
    ]);
    // Each with its row's last activity, for the course page's Continue (items K1, ACT1).
    for (const lesson of list) {
      expect(lesson.activityAt).toEqual((await row(a, lesson.n))?.activityAt);
    }
    expect(Object.keys(list[0] ?? {}).sort()).toEqual([
      "activityAt",
      "n",
      "needsRecheck",
      "status",
    ]);
    const counts = await repo(a).completedCounts([course, other, "w03-untouched"]);
    expect(counts).toEqual({ [course]: 2, [other]: 0, "w03-untouched": 0 });
    expect(await repo(b).completedCounts([course, other])).toEqual({ [course]: 1, [other]: 1 });
    expect(await repo(a).completedCounts([])).toEqual({});
    // Only the courses asked for.
    expect(await repo(a).completedCounts([other])).toEqual({ [other]: 0 });
    const latest = await repo(a).latest();
    expect(latest).toMatchObject({ courseId: course, n: 2, status: "completed" });
    expect(await lessonProgressRepo(db, "nobody", fingerprints).latest()).toBeNull();
    expect(await lessonProgressRepo(db, "nobody", fingerprints).forCourse(course)).toEqual([]);

    const one = await repo(a).get(course, 3);
    expect(Object.keys(one ?? {}).sort()).toEqual([
      "attempts",
      "changedSinceStarted",
      "code",
      "codeVersion",
      "completedAt",
      "firstRunAt",
      "lastRun",
      "n",
      "needsRecheck",
      "status",
      "updatedAt",
    ]);
    expect(Object.keys(latest ?? {}).sort()).toEqual(["activityAt", "courseId", "n", "status"]);
    const both = await repo(a).forCourses([course, other]);
    expect(both.map((r) => Object.keys(r).sort())).toEqual(
      both.map(() => ["activityAt", "courseId", "n", "status"]),
    );
    const everything = JSON.stringify([one, list, counts, latest, await repo(a).get(course, 1)]);
    expect(everything).not.toMatch(/print-|other-one|[hH]ash/);

    // A lesson that left the content is neither listed nor counted.
    content[course] = ["print-one", null];
    expect((await repo(a).forCourse(course)).map((l) => l.n)).toEqual([1, 2]);
    expect(await repo(a).completedCounts([course])).toEqual({ [course]: 1 });
    expect(await repo(a).get(course, 3)).toBeNull();
  });

  describe("which writes are activity (item ACT1; the owner, 2026-12-08)", () => {
    const old = new Date("2026-01-01T00:00:00.000Z");
    /** The database's clock, which every write uses. */
    const clock = async () =>
      (await db.$queryRaw<{ now: Date }[]>`SELECT timezone('UTC', now()) AS now`)[0]!.now;
    /** Puts a row's activity and last change back to a known old time. */
    const age = (userId: string, n: number) =>
      db.lessonProgress.updateMany({
        where: { userId, courseId: course, screenIndex: n },
        data: { activityAt: old, updatedAt: old },
      });
    const near = async (date: Date) =>
      expect(Math.abs(date.getTime() - (await clock()).getTime())).toBeLessThan(60_000);

    it("a save with no row creates it, started, with its activity", async () => {
      await repo(a).saveCode(course, 1, "x = 1", 0);
      const created = await row(a, 1);
      expect(created.status).toBe("started");
      await near(created.activityAt);
      expect(created.activityAt).toEqual(created.updatedAt);
    });

    it("a save to a started lesson advances its activity", async () => {
      await repo(a).saveCode(course, 1, "x = 1", 0);
      await repo(a).recordRun(course, 3, fail, at);
      await age(a, 1);
      await age(a, 3);
      await repo(a).saveCode(course, 1, "x = 2", 1);
      await repo(a).saveCode(course, 3, "y = 2", 0);
      for (const n of [1, 3]) await near((await row(a, n)).activityAt);
    });

    it("a save to a completed lesson, also one that needs a re-check, stores the draft and leaves its activity", async () => {
      await repo(a).recordRun(course, 1, pass, at);
      await age(a, 1);
      expect(await repo(a).saveCode(course, 1, "draft", 0)).toEqual({ saved: true, version: 1 });
      let stored = await row(a, 1);
      expect(stored).toMatchObject({ lastCode: "draft", codeVersion: 1, activityAt: old });
      await near(stored.updatedAt);

      content[course]![0] = "print-one-changed";
      expect((await repo(a).get(course, 1))?.needsRecheck).toBe(true);
      await age(a, 1);
      expect(await repo(a).saveCode(course, 1, "draft 2", 1)).toEqual({ saved: true, version: 2 });
      stored = await row(a, 1);
      expect(stored).toMatchObject({ lastCode: "draft 2", codeVersion: 2, activityAt: old });
      await near(stored.updatedAt);
      expect(await repo(a).latest()).toMatchObject({ n: 1, activityAt: old });
    });

    it("a refused save writes nothing", async () => {
      for (const status of ["started", "completed"]) {
        await db.lessonProgress.deleteMany({ where: { userId: a } });
        await repo(a).saveCode(course, 1, "x = 1", 0);
        await repo(a).saveCode(course, 1, "x = 2", 1);
        if (status === "completed") await repo(a).recordRun(course, 1, pass, at);
        await age(a, 1);
        const before = await row(a, 1);
        expect((await repo(a).saveCode(course, 1, "stale", 1)).saved).toBe(false);
        expect(await row(a, 1)).toEqual(before);
      }
    });

    it("a Run's report on a completed lesson, failing, not reaching the checks or passing, advances it each time, and the lesson stays completed", async () => {
      await repo(a).recordRun(course, 1, pass, at);
      const reports = [fail, { passed: false, total: null, failedCheck: null }, pass];
      for (const report of reports) {
        await age(a, 1);
        await repo(a).recordRun(course, 1, report, later);
        const stored = await row(a, 1);
        expect(stored.status, JSON.stringify(report)).toBe("completed");
        await near(stored.activityAt);
      }
    });

    it("marking a lesson read sets it, also a second time", async () => {
      await repo(a).markRead(course, 2, at);
      await near((await row(a, 2)).activityAt);
      await age(a, 2);
      await repo(a).markRead(course, 2, later);
      await near((await row(a, 2)).activityAt);
    });

    it("a save and a report, in both orders and in parallel: on a started lesson both count; on a completed one the report always does and the save never", async () => {
      const orders: [string, (v: number) => Promise<unknown>][] = [
        ["save, then report", async (v) => [await save(v), await report()]],
        ["report, then save", async (v) => [await report(), await save(v)]],
        ["together", (v) => Promise.all([save(v), report()])],
        ["together, report first", (v) => Promise.all([report(), save(v)])],
      ];
      let reported = old;
      const save = (v: number) => repo(a).saveCode(course, 1, `x = ${v}`, v);
      const report = async () => {
        await repo(a).recordRun(course, 1, fail, later);
        reported = (await row(a, 1)).activityAt;
      };
      for (const completed of [false, true]) {
        for (const [name, order] of orders) {
          for (let round = 0; round < (name.startsWith("together") ? 10 : 1); round += 1) {
            await db.lessonProgress.deleteMany({ where: { userId: a } });
            await repo(a).saveCode(course, 1, "x = 0", 0);
            if (completed) await repo(a).recordRun(course, 1, pass, at);
            await age(a, 1);
            const start = await clock();
            await order(1);
            const stored = await row(a, 1);
            const label = `${completed ? "completed" : "started"}, ${name}`;
            expect(stored.codeVersion, label).toBe(2);
            expect(stored.activityAt.getTime(), label).toBeGreaterThanOrEqual(start.getTime());
            // The save that came after the report did not move a completed lesson's activity.
            if (completed && name === "report, then save") {
              expect(stored.activityAt, label).toEqual(reported);
            }
          }
        }
      }
    });

    it("a row created through Prisma with no activity takes the database's clock, with the app's ten minutes ahead or behind (item CK2)", async () => {
      // No production path writes the row this way; a future Prisma `create` would. Only Date
      // is faked: the app's clock, which Prisma would read for a default it sends itself.
      const real = Date.now();
      try {
        for (const skew of [10 * 60_000, -10 * 60_000]) {
          await db.lessonProgress.deleteMany({ where: { userId: a } });
          vi.useFakeTimers({ toFake: ["Date"] });
          vi.setSystemTime(real + skew);
          await db.lessonProgress.create({
            data: { userId: a, courseId: course, screenIndex: 1, status: "started" },
          });
          vi.useRealTimers();
          await near((await row(a, 1)).activityAt);
        }
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("the migration's CHECK constraints", async () => {
    const base = { userId: a, courseId: course, screenIndex: 1 };
    const create = (data: object) => db.lessonProgress.create({ data: { ...base, ...data } });
    const completed = { status: "completed", completedAt: at } as const;
    const refused: object[] = [
      { screenIndex: 0 },
      { screenIndex: 10_000 },
      { courseId: "" },
      { courseId: "c".repeat(101) },
      { contentHash: "" },
      { contentHash: "h".repeat(65) },
      { attempts: -1 },
      { codeVersion: -1 },
      { lastCode: "x".repeat(50_001) },
      { lastRun: [1] },
      { lastRun: "text" },
      { lastRun: { padding: "x".repeat(500) } },
      { status: "completed" },
      { completedAt: at },
    ];
    for (const data of refused) {
      await expect(create(data), JSON.stringify(data).slice(0, 60)).rejects.toThrow();
    }
    expect(await db.lessonProgress.count({ where: { userId: a } })).toBe(0);
    // The limits themselves are allowed.
    await create({ screenIndex: 9999, lastCode: "x".repeat(50_000), ...completed });
    await create({ courseId: "c".repeat(100), contentHash: "h".repeat(64), lastRun: fail });
    // The repository's own writes meet the same limits.
    await expect(repo(a).saveCode(course, 1, "x".repeat(50_001), 0)).rejects.toThrow();
    expect(await repo(a).get(course, 1)).toBeNull();
  });

  it("deleting a user removes their rows and nobody else's", async () => {
    const gone = await db.user.create({ data: { email: `${tag}-gone@example.test` } });
    await repo(gone.id).recordRun(course, 1, pass, at);
    await repo(a).recordRun(course, 1, pass, at);
    await db.user.delete({ where: { id: gone.id } });
    expect(await db.lessonProgress.count({ where: { userId: gone.id } })).toBe(0);
    expect(await db.lessonProgress.count({ where: { userId: a } })).toBe(1);
  });
});
