import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { scratchDatabaseUrl } from "../../../tests/helpers/test-database";
import { quizAttemptsRepo } from "./quiz-attempts";

// What the fake client in quiz-attempts.test.ts cannot prove: the attempt limits hold under
// parallel submits (the lock per learner), the migration's CHECK constraints hold, one
// learner's attempts never count against or show to another, and deleting a user removes
// them. Run with `pnpm test:db` (a database whose name ends in _test or _ci).
describe("quizAttemptsRepo against a real database", () => {
  const url = scratchDatabaseUrl(process.env.DATABASE_URL);
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  // A client whose transactions default to repeatable read: the repository must not
  // depend on the connection's default isolation level.
  const repeatable = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: url,
      options: "-c default_transaction_isolation=repeatable\\ read",
    }),
  });
  const tag = `d2-quiz-${crypto.randomUUID()}`;
  const courses = ["w01-one", "w02-two", "w03-three", "w04-four", "w05-five"];
  const fingerprints = {
    quizItems: (id: string) => (courses.includes(id) ? ["h0", "h1", "h2"] : undefined),
  };
  let a = "";
  let b = "";
  const repo = (userId: string) => quizAttemptsRepo(db, userId, fingerprints);
  const at = new Date("2026-11-23T12:00:00.000Z");
  const plus = (minutes: number) => new Date(at.getTime() + minutes * 60_000);
  const fail = { answers: [1, "text", null], score: 1, passed: false };
  const pass = { answers: [0, "printed\nline", 3], score: 3, passed: true };
  const count = (userId: string) => db.quizAttempt.count({ where: { userId } });
  /** Why a submit was rejected, in a line: what a failure must print (issue #85). */
  const reason = (error: unknown) => {
    if (!(error instanceof Error)) return `a thrown ${typeof error}`;
    const code = (error as { code?: unknown }).code;
    const message = error.message.replace(/\s+/g, " ").trim();
    return `${error.name}${typeof code === "string" ? ` ${code}` : ""}: ${message}`;
  };
  /**
   * Every submit finishes before the test goes on, and every one must have succeeded. When
   * one did not, the failure says how many rows were stored and why each was rejected.
   */
  const settled = async <T>(submits: Promise<T>[], userId = a) => {
    const outcomes = await Promise.allSettled(submits);
    const rejected = outcomes.flatMap((outcome) =>
      outcome.status === "rejected" ? [reason(outcome.reason)] : [],
    );
    if (rejected.length > 0) {
      expect.fail(
        `${rejected.length} of ${outcomes.length} submits were rejected; ` +
          `${await count(userId)} stored. Reasons:\n${rejected.join("\n")}`,
      );
    }
    return outcomes.map((outcome) => (outcome as PromiseFulfilledResult<T>).value);
  };
  /** The message of a failed count: the rows stored and what every submit answered. */
  const explain = async (results: unknown[], userId = a) =>
    `${await count(userId)} stored; answers: ${JSON.stringify(results)}`;

  beforeAll(async () => {
    a = (await db.user.create({ data: { email: `${tag}-a@example.test` } })).id;
    b = (await db.user.create({ data: { email: `${tag}-b@example.test` } })).id;
  });
  beforeEach(async () => {
    await db.quizAttempt.deleteMany({ where: { userId: { in: [a, b] } } });
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { startsWith: tag } } });
    await db.$disconnect();
    await repeatable.$disconnect();
  });

  /** Holds the learner's row in another connection, as a parallel submit would, until released. */
  const hold = async (userId: string) => {
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked = () => {};
    const granted = new Promise<void>((resolve) => (locked = resolve));
    const done = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "users" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
        locked();
        await released;
      },
      { timeout: 20_000 },
    );
    await granted;
    return async () => {
      release();
      await done;
    };
  };

  it("six parallel submits on one course store exactly five; the sixth is told when to retry", async () => {
    const results = await settled(
      Array.from({ length: 6 }, () => repo(a).createIfUnderLimit(courses[0]!, fail, at)),
    );
    const why = await explain(results);
    expect(
      results.filter((r) => r.stored),
      why,
    ).toHaveLength(5);
    expect(
      results.filter((r) => !r.stored),
      why,
    ).toEqual([{ stored: false, retryAt: plus(60) }]);
    expect(await count(a)).toBe(5);
    // Another course, and another learner, are not held back by these five.
    expect(await repo(a).createIfUnderLimit(courses[1]!, fail, at)).toEqual({ stored: true });
    expect(await repo(b).createIfUnderLimit(courses[0]!, fail, at)).toEqual({ stored: true });
    // The window rolls: an hour after the first five, the course is open again.
    expect(await repo(a).createIfUnderLimit(courses[0]!, fail, plus(59))).toMatchObject({
      stored: false,
    });
    expect(await repo(a).createIfUnderLimit(courses[0]!, fail, plus(60))).toEqual({
      stored: true,
    });
  });

  it("the twenty-first attempt in all is refused, also when twenty-five arrive at once", async () => {
    const results = await settled(
      courses.flatMap((course) =>
        Array.from({ length: 5 }, () => repo(a).createIfUnderLimit(course, fail, at)),
      ),
    );
    const why = await explain(results);
    expect(
      results.filter((r) => r.stored),
      why,
    ).toHaveLength(20);
    expect(await count(a), why).toBe(20);
    const refused = results.filter((r) => !r.stored);
    expect(refused).toHaveLength(5);
    for (const r of refused) expect(r).toEqual({ stored: false, retryAt: plus(60) });
    expect(await repo(b).createIfUnderLimit(courses[4]!, fail, at)).toEqual({ stored: true });
  });

  it("the limits hold on a client whose transactions default to repeatable read", async () => {
    const [{ level }] = await repeatable.$queryRaw<[{ level: string }]>`
      SELECT current_setting('default_transaction_isolation') AS "level"`;
    expect(level).toBe("repeatable read");
    const results = await settled(
      courses.flatMap((course) =>
        Array.from({ length: 5 }, () =>
          quizAttemptsRepo(repeatable, a, fingerprints).createIfUnderLimit(course, fail, at),
        ),
      ),
    );
    const why = await explain(results);
    expect(
      results.filter((r) => r.stored),
      why,
    ).toHaveLength(20);
    expect(await count(a), why).toBe(20);
  });

  it("the lock timeout ends with the transaction: the pooled connection is back to none", async () => {
    // One connection, so the read below runs on the connection the submit used.
    const single = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: 1 }) });
    try {
      expect(
        await quizAttemptsRepo(single, a, fingerprints).createIfUnderLimit(courses[0]!, fail, at),
      ).toEqual({
        stored: true,
      });
      const [{ setting }] = await single.$queryRaw<[{ setting: string }]>`
        SELECT current_setting('lock_timeout') AS "setting"`;
      expect(setting).toBe("0");
    } finally {
      await single.$disconnect();
    }
  });

  it("a submit waits while the learner's row is held, and goes on when it is released", async () => {
    const release = await hold(a);
    let settled = false;
    const submit = repo(a)
      .createIfUnderLimit(courses[0]!, fail, at)
      .finally(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(settled).toBe(false);
    expect(await count(a)).toBe(0);
    // Another learner is not held back.
    expect(await repo(b).createIfUnderLimit(courses[0]!, fail, at)).toEqual({ stored: true });
    await release();
    expect(await submit).toEqual({ stored: true });
    expect(await count(a)).toBe(1);
  });

  it("a pass that waited on the learner's row is stamped when it is inserted, not when its transaction began (item CK2)", async () => {
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked: (pid: number) => void = () => {};
    const granted = new Promise<number>((resolve) => (locked = resolve));
    // Another connection holds the row, and reads the database's clock, rounded as the column
    // rounds it, just before it lets go.
    const holder = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "users" WHERE "id" = ${a} FOR NO KEY UPDATE`;
        const [me] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        locked(me!.pid);
        await released;
        const [clock] = await tx.$queryRaw<{ at: Date }[]>`
          SELECT timezone('UTC', clock_timestamp())::timestamp(3) AS at`;
        return clock!.at;
      },
      { timeout: 20_000 },
    );
    try {
      const pid = await granted;
      const submit = repo(a).createIfUnderLimit(courses[0]!, pass, at);
      // The submit's transaction has begun once its backend is seen waiting on the holder.
      const blocked = async () => {
        for (let tries = 0; tries < 400; tries++) {
          const [row] = await db.$queryRaw<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
          if (row!.n > 0) return;
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        throw new Error("the submit was never seen waiting on the learner's row");
      };
      await blocked();
      await new Promise((resolve) => setTimeout(resolve, 200));
      release();
      const releasedAt = await holder;
      expect(await submit).toEqual({ stored: true });
      const stored = await db.quizAttempt.findFirstOrThrow({ where: { userId: a } });
      // Not earlier; the two can round to the same millisecond.
      expect(stored.createdAt.getTime()).toBeGreaterThanOrEqual(releasedAt.getTime());
    } finally {
      release();
      await holder.catch(() => {});
    }
  });

  it("a row held longer than the lock timeout fails the submit within seconds and stores nothing", async () => {
    const release = await hold(a);
    // Released whatever happens: a failed assertion must not leave the row held for the
    // next tests (issue #85).
    try {
      const started = Date.now();
      await expect(repo(a).createIfUnderLimit(courses[0]!, fail, at)).rejects.toThrow(
        /lock timeout/,
      );
      expect(Date.now() - started).toBeLessThan(7_000);
      expect(Date.now() - started).toBeGreaterThanOrEqual(4_900);
    } finally {
      await release();
    }
    expect(await count(a)).toBe(0);
  });

  it("an attempt stored with a later time than `at` (which the action never writes) does not hold the learner back (plan item QZ1)", async () => {
    // Five on one course and twenty in all, every one six minutes or more in the future.
    await db.quizAttempt.createMany({
      data: Array.from({ length: 20 }, (_, i) => ({
        userId: a,
        courseId: courses[i % 5]!,
        answers: [null, null, null],
        score: 0,
        passed: false,
        takenAt: plus(6 + i),
      })),
    });
    expect(await repo(a).createIfUnderLimit(courses[0]!, fail, at)).toEqual({ stored: true });
    // Within the five minutes of skew they count: parallel submits read `at` before the lock.
    await db.quizAttempt.deleteMany({ where: { userId: a } });
    await db.quizAttempt.createMany({
      data: Array.from({ length: 5 }, () => ({
        userId: a,
        courseId: courses[0]!,
        answers: [null, null, null],
        score: 0,
        passed: false,
        takenAt: plus(5),
      })),
    });
    expect(await repo(a).createIfUnderLimit(courses[0]!, fail, at)).toEqual({
      stored: false,
      retryAt: plus(65),
    });
  });

  it("twenty in sequence, spread over the hour: the twenty-first waits for the oldest to leave", async () => {
    for (let i = 0; i < 20; i += 1) {
      const result = await repo(a).createIfUnderLimit(courses[i % 5]!, fail, plus(i));
      expect(result, String(i)).toEqual({ stored: true });
    }
    expect(await repo(a).createIfUnderLimit(courses[0]!, fail, plus(30))).toEqual({
      stored: false,
      retryAt: plus(60),
    });
    expect(await repo(a).createIfUnderLimit(courses[1]!, fail, plus(60))).toEqual({
      stored: true,
    });
  });

  it("passed courses, the latest attempt and attempts since a time, for this learner only", async () => {
    expect(await repo(a).passedCourseIds()).toEqual([]);
    expect(await repo(a).latest(courses[0]!)).toBeNull();
    await repo(a).createIfUnderLimit(courses[1]!, fail, at);
    await repo(a).createIfUnderLimit(courses[1]!, pass, plus(1));
    await repo(a).createIfUnderLimit(courses[1]!, fail, plus(2));
    await repo(a).createIfUnderLimit(courses[0]!, pass, plus(3));
    await repo(b).createIfUnderLimit(courses[2]!, pass, plus(4));

    // A pass stays a pass, whatever came after it.
    expect(await repo(a).passedCourseIds()).toEqual([courses[0], courses[1]]);
    expect(await repo(b).passedCourseIds()).toEqual([courses[2]]);
    expect(await repo(a).latest(courses[1]!)).toEqual({ ...fail, takenAt: plus(2) });
    expect(await repo(a).latest(courses[2]!)).toBeNull();
    expect(await repo(a).since(plus(2))).toEqual([
      { courseId: courses[1], score: 1, passed: false, takenAt: plus(2) },
      { courseId: courses[0], score: 3, passed: true, takenAt: plus(3) },
    ]);
    const row = await db.quizAttempt.findFirstOrThrow({ where: { userId: a } });
    expect(Math.abs(Date.now() - row.createdAt.getTime())).toBeLessThan(60_000);
    expect(Math.abs(Date.now() - row.updatedAt.getTime())).toBeLessThan(60_000);
  });

  it("the migration's CHECK constraints, at and beyond each limit, and the cascade", async () => {
    const base = { userId: a, courseId: courses[0]!, answers: [1], score: 0, passed: false };
    const create = (data: object) =>
      db.quizAttempt.create({ data: { ...base, takenAt: at, ...data } });
    // `["x…x"]` is the string's length plus four characters as jsonb text.
    const refused: object[] = [
      { score: -1 },
      { score: 11 },
      { courseId: "" },
      { courseId: "c".repeat(101) },
      { answers: {} },
      { answers: "text" },
      { answers: [] },
      { answers: Array.from({ length: 11 }, () => null) },
      { answers: ["x".repeat(129_997)] },
    ];
    for (const data of refused) {
      await expect(create(data), JSON.stringify(data).slice(0, 60)).rejects.toThrow();
    }
    expect(await count(a)).toBe(0);
    await create({ score: 10, courseId: "c".repeat(100), answers: ["x".repeat(129_996)] });
    await create({ score: 0, answers: Array.from({ length: 10 }, () => null) });
    expect(await count(a)).toBe(2);

    const gone = await db.user.create({ data: { email: `${tag}-gone@example.test` } });
    await repo(gone.id).createIfUnderLimit(courses[0]!, pass, at);
    await db.user.delete({ where: { id: gone.id } });
    expect(await count(gone.id)).toBe(0);
    expect(await count(a)).toBe(2);
  });
});
