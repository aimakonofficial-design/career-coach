import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { scratchDatabaseUrl } from "../../../tests/helpers/test-database";
import { reviewItemsRepo } from "./review-items";

// What the fake client in review-items.test.ts cannot prove: the enqueue requires a pass and
// is one statement under parallel calls, a double answer is counted once, decision 0012's
// "changed" holds on real rows, the CHECK constraints and unique key hold, one learner never
// sees another's queue, and deleting a user removes it. Run with `pnpm test:db`.
describe("reviewItemsRepo against a real database", () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: scratchDatabaseUrl(process.env.DATABASE_URL) }),
  });
  const tag = `d2-review-${crypto.randomUUID()}`;
  const course = "w01-course";
  const other = "w02-course";
  let content: Record<string, string[]>;
  const fingerprints = { quizItems: (id: string) => content[id] };
  let a = "";
  let b = "";
  const repo = (userId: string) => reviewItemsRepo(db, userId, fingerprints);
  const at = new Date("2026-11-23T12:00:00.000Z");
  const tomorrow = new Date("2026-11-24T00:00:00.000Z");
  const later = new Date("2026-11-30T00:00:00.000Z");
  const answered = (reviewedAt: Date) => ({
    dueAt: later,
    intervalDays: 6,
    ease: 2.5,
    repetitions: 2,
    reviewedAt,
  });
  const passQuiz = (userId: string, courseId: string) =>
    db.quizAttempt.create({
      data: { userId, courseId, answers: [0], score: 7, passed: true, takenAt: at },
    });
  const hashes = async (userId: string) =>
    (await db.reviewItem.findMany({ where: { userId }, orderBy: { questionRef: "asc" } })).map(
      (row) => row.itemHash,
    );

  beforeAll(async () => {
    a = (await db.user.create({ data: { email: `${tag}-a@example.test` } })).id;
    b = (await db.user.create({ data: { email: `${tag}-b@example.test` } })).id;
  });
  beforeEach(async () => {
    content = { [course]: ["q0", "q1", "q2"], [other]: ["o0", "o1"] };
    await db.reviewItem.deleteMany({ where: { userId: { in: [a, b] } } });
    await db.quizAttempt.deleteMany({ where: { userId: { in: [a, b] } } });
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { startsWith: tag } } });
    await db.$disconnect();
  });

  it("enqueues a quiz's questions only after a pass, once each, even in parallel", async () => {
    await db.quizAttempt.create({
      data: { userId: a, courseId: course, answers: [0], score: 2, passed: false, takenAt: at },
    });
    await expect(repo(a).enqueue(course, tomorrow)).rejects.toThrow(/not passed/);
    await passQuiz(b, course); // another learner's pass is not this learner's
    await expect(repo(a).enqueue(course, tomorrow)).rejects.toThrow(/not passed/);
    await passQuiz(a, other); // nor is a pass on another course
    await expect(repo(a).enqueue(course, tomorrow)).rejects.toThrow(/not passed/);
    expect(await db.reviewItem.count({ where: { userId: a } })).toBe(0);

    await passQuiz(a, course);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => repo(a).enqueue(course, tomorrow)),
    );
    expect(results.reduce((sum, r) => sum + r.added, 0)).toBe(3);
    expect(await hashes(a)).toEqual(["q0", "q1", "q2"]);
    const rows = await db.reviewItem.findMany({ where: { userId: a } });
    for (const row of rows) {
      expect(row).toMatchObject({
        dueAt: tomorrow,
        intervalDays: 0,
        ease: 2.5,
        repetitions: 0,
        lastReviewedAt: null,
      });
      expect(Math.abs(Date.now() - row.createdAt.getTime())).toBeLessThan(60_000);
    }
    // The unique key itself.
    await expect(
      db.reviewItem.create({
        data: { userId: a, questionRef: `${course}#0`, itemHash: "h", dueAt: at },
      }),
    ).rejects.toThrow();
  });

  it("a second pass keeps each schedule, except for a question that changed, which starts again", async () => {
    await passQuiz(a, course);
    await repo(a).enqueue(course, at);
    expect(await repo(a).reschedule(`${course}#0`, answered(at))).toBe(true);
    expect(await repo(a).reschedule(`${course}#1`, answered(at))).toBe(true);
    content[course] = ["q0", "q1-new", "q2"];
    expect(await repo(a).enqueue(course, tomorrow)).toEqual({ added: 1 });
    expect(await hashes(a)).toEqual(["q0", "q1-new", "q2"]);
    expect(await repo(a).get(`${course}#0`)).toMatchObject({ dueAt: later, repetitions: 2 });
    expect(await repo(a).get(`${course}#1`)).toMatchObject({
      dueAt: tomorrow,
      repetitions: 0,
      intervalDays: 0,
      lastReviewedAt: null,
      changed: false,
    });
    expect(await repo(a).get(`${course}#2`)).toMatchObject({ dueAt: at, changed: false });
  });

  it("lists what is due, in a fixed order, for this learner only, and says what changed", async () => {
    await passQuiz(a, course);
    await passQuiz(a, other);
    await passQuiz(b, course);
    await repo(a).enqueue(course, tomorrow);
    await repo(a).enqueue(other, at);
    await repo(b).enqueue(course, at);

    expect(await repo(a).due(at, 10)).toEqual([
      expect.objectContaining({ ref: `${other}#0`, courseId: other, index: 0, changed: false }),
      expect.objectContaining({ ref: `${other}#1`, courseId: other, index: 1, changed: false }),
    ]);
    const all = await repo(a).due(tomorrow, 10);
    expect(all.map((item) => item.ref)).toEqual([
      `${other}#0`,
      `${other}#1`,
      `${course}#0`,
      `${course}#1`,
      `${course}#2`,
    ]);
    expect((await repo(a).due(tomorrow, 2)).map((item) => item.ref)).toEqual([
      `${other}#0`,
      `${other}#1`,
    ]);
    expect(await repo(a).dueCount(tomorrow)).toBe(5);
    expect(await repo(b).dueCount(tomorrow)).toBe(3);

    // A question changes, and a course's quiz disappears: both read as changed, are not
    // counted as due, and can be neither rescheduled nor found by a fingerprint.
    content[course] = ["q0", "q1-new", "q2"];
    delete content[other];
    const changed = (await repo(a).due(tomorrow, 10)).filter((item) => item.changed);
    expect(changed.map((item) => item.ref)).toEqual([`${other}#0`, `${other}#1`, `${course}#1`]);
    expect(await repo(a).dueCount(tomorrow)).toBe(2);
    expect(await repo(a).reschedule(`${course}#1`, answered(tomorrow))).toBe(false);
    expect(await repo(a).reschedule(`${other}#0`, answered(tomorrow))).toBe(false);
    expect(JSON.stringify([all, changed])).not.toMatch(/"q[0-9]|"o[0-9]|[hH]ash/);

    // V1 removes a changed or gone question when the learner meets it; only this learner's.
    // A current question is not removed, so its schedule cannot be reset by remove and enqueue.
    expect(await repo(a).remove(`${course}#0`)).toBe(false);
    expect(await repo(a).get(`${course}#0`)).toMatchObject({ changed: false });
    expect(await repo(a).remove(`${other}#0`)).toBe(true);
    expect(await repo(a).remove(`${course}#1`)).toBe(true);
    expect(await repo(a).remove(`${course}#1`)).toBe(false);
    expect(await repo(a).get(`${course}#1`)).toBeNull();
    expect(await repo(b).get(`${course}#1`)).toMatchObject({ changed: true });
  });

  it("reschedules a due question once, even when the answer arrives twice in parallel", async () => {
    await passQuiz(a, course);
    await passQuiz(b, course);
    await repo(a).enqueue(course, tomorrow);
    await repo(b).enqueue(course, tomorrow);
    // Not due yet.
    expect(await repo(a).reschedule(`${course}#0`, answered(at))).toBe(false);
    const results = await Promise.all(
      Array.from({ length: 4 }, () => repo(a).reschedule(`${course}#0`, answered(tomorrow))),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await repo(a).get(`${course}#0`)).toMatchObject({
      dueAt: later,
      intervalDays: 6,
      repetitions: 2,
      lastReviewedAt: tomorrow,
    });
    // The other learner's row is untouched, and a reference this learner does not hold is refused.
    expect(await repo(b).get(`${course}#0`)).toMatchObject({ repetitions: 0, dueAt: tomorrow });
    await db.reviewItem.deleteMany({ where: { userId: a, questionRef: `${course}#1` } });
    expect(await repo(a).reschedule(`${course}#1`, answered(tomorrow))).toBe(false);
    expect(await repo(b).get(`${course}#1`)).toMatchObject({ repetitions: 0 });

    expect(await repo(a).reviewedSince(tomorrow)).toBe(1);
    expect(await repo(a).reviewedSince(new Date(tomorrow.getTime() + 1))).toBe(0);
    expect(await repo(b).reviewedSince(at)).toBe(0);
  });

  it("the migration's CHECK constraints, at and beyond each limit, and the cascade", async () => {
    const base = { userId: a, questionRef: `${course}#0`, itemHash: "h", dueAt: at };
    const create = (data: object) => db.reviewItem.create({ data: { ...base, ...data } });
    const longest = `w01-${"a".repeat(96)}#9`; // 102 characters
    const refused: object[] = [
      { questionRef: `${course}#10` },
      { questionRef: `${course}#a` },
      { questionRef: course },
      { questionRef: `W01-course#1` },
      { questionRef: `w01-course-#1` },
      { questionRef: `${course}#1 ` },
      { questionRef: `w01-${"a".repeat(97)}#9` },
      { itemHash: "" },
      { itemHash: "h".repeat(65) },
      { intervalDays: -1 },
      { intervalDays: 36_501 },
      { ease: 1.29 },
      { ease: 10.01 },
      { ease: Number.NaN },
      { repetitions: -1 },
      { repetitions: 10_001 },
    ];
    for (const data of refused) {
      await expect(create(data), JSON.stringify(data).slice(0, 60)).rejects.toThrow();
    }
    expect(await db.reviewItem.count({ where: { userId: a } })).toBe(0);
    await create({
      questionRef: longest,
      itemHash: "h".repeat(64),
      intervalDays: 36_500,
      ease: 10,
      repetitions: 10_000,
    });
    await create({ questionRef: `${course}#9`, intervalDays: 0, ease: 1.3, repetitions: 0 });
    expect(await db.reviewItem.count({ where: { userId: a } })).toBe(2);

    const gone = await db.user.create({ data: { email: `${tag}-gone@example.test` } });
    await passQuiz(gone.id, course);
    await reviewItemsRepo(db, gone.id, fingerprints).enqueue(course, at);
    await db.user.delete({ where: { id: gone.id } });
    expect(await db.reviewItem.count({ where: { userId: gone.id } })).toBe(0);
    expect(await db.reviewItem.count({ where: { userId: a } })).toBe(2);
  });
});
