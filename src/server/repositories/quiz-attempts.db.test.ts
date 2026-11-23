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
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: scratchDatabaseUrl(process.env.DATABASE_URL) }),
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
  });

  it("six parallel submits on one course store exactly five; the sixth is told when to retry", async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () => repo(a).createIfUnderLimit(courses[0]!, fail, at)),
    );
    expect(results.filter((r) => r.stored)).toHaveLength(5);
    expect(results.filter((r) => !r.stored)).toEqual([{ stored: false, retryAt: plus(60) }]);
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
    const results = await Promise.all(
      courses.flatMap((course) =>
        Array.from({ length: 5 }, () => repo(a).createIfUnderLimit(course, fail, at)),
      ),
    );
    expect(results.filter((r) => r.stored)).toHaveLength(20);
    expect(await count(a)).toBe(20);
    const refused = results.filter((r) => !r.stored);
    expect(refused).toHaveLength(5);
    for (const r of refused) expect(r).toEqual({ stored: false, retryAt: plus(60) });
    expect(await repo(b).createIfUnderLimit(courses[4]!, fail, at)).toEqual({ stored: true });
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
