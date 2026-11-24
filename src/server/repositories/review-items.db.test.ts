import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { scratchDatabaseUrl } from "../../../tests/helpers/test-database";
import { reviewItemsRepo, utcDayStart } from "./review-items";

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
  /** Every state the scheduler was handed: only rows that were then written. */
  let planned: unknown[] = [];
  const plan = (state: unknown) => {
    planned.push(state);
    return { dueAt: later, intervalDays: 6, ease: 2.5, repetitions: 2 };
  };
  /** Whether an answer at `reviewedAt` was stored. */
  const answer = async (userId: string, ref: string, reviewedAt: Date) =>
    (await repo(userId).reschedule(ref, reviewedAt, plan)).outcome === "rescheduled";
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
    planned = [];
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
    expect(await answer(a, `${course}#0`, at)).toBe(true);
    expect(await answer(a, `${course}#1`, at)).toBe(true);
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
    expect(await answer(a, `${course}#1`, tomorrow)).toBe(false);
    expect(await answer(a, `${other}#0`, tomorrow)).toBe(false);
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
    expect(await answer(a, `${course}#0`, at)).toBe(false);
    const results = await Promise.all(
      Array.from({ length: 4 }, () => answer(a, `${course}#0`, tomorrow)),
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
    planned = [];
    expect(await answer(a, `${course}#1`, tomorrow)).toBe(false);
    expect(await repo(b).get(`${course}#1`)).toMatchObject({ repetitions: 0 });
    // The other learner's row is not even read into a schedule.
    expect(planned).toEqual([]);

    expect(await repo(a).reviewedSince(tomorrow)).toBe(1);
    expect(await repo(a).reviewedSince(new Date(tomorrow.getTime() + 1))).toBe(0);
    expect(await repo(b).reviewedSince(at)).toBe(0);
  });

  it("the schedule is computed from the row as stored, and stored as computed", async () => {
    await passQuiz(a, course);
    await repo(a).enqueue(course, at);
    await db.reviewItem.updateMany({
      where: { userId: a, questionRef: `${course}#0` },
      data: { intervalDays: 6, ease: 2.18, repetitions: 2 },
    });
    const seen: unknown[] = [];
    const result = await repo(a).reschedule(`${course}#0`, tomorrow, (state) => {
      seen.push(state);
      return { dueAt: later, intervalDays: 13, ease: 2.18, repetitions: 3 };
    });
    expect(result).toEqual({ outcome: "rescheduled", answeredToday: 1 });
    expect(seen).toEqual([{ intervalDays: 6, ease: 2.18, repetitions: 2 }]);
    expect(await repo(a).get(`${course}#0`)).toMatchObject({
      dueAt: later,
      intervalDays: 13,
      ease: 2.18,
      repetitions: 3,
      lastReviewedAt: tomorrow,
    });
  });

  it("five answers a UTC day, also when seven arrive in parallel; the sixth is told 00:00 UTC of the next day; another learner is not held back", async () => {
    const many = "w03-many";
    content[many] = Array.from({ length: 10 }, (_, n) => `m${n}`);
    await passQuiz(a, many);
    await passQuiz(b, many);
    await repo(a).enqueue(many, at);
    await repo(b).enqueue(many, at);
    const late = new Date("2026-11-23T23:59:59.999Z");
    const results = await Promise.all(
      Array.from({ length: 7 }, (_, n) => repo(a).reschedule(`${many}#${n}`, late, plan)),
    );
    const outcomes = results.map((result) => result.outcome).sort();
    expect(outcomes, JSON.stringify(results)).toEqual([
      "limit",
      "limit",
      "rescheduled",
      "rescheduled",
      "rescheduled",
      "rescheduled",
      "rescheduled",
    ]);
    expect(results.filter((result) => result.outcome === "limit")).toEqual([
      { outcome: "limit", retryAt: tomorrow },
      { outcome: "limit", retryAt: tomorrow },
    ]);
    expect(
      results.flatMap((result) => (result.outcome === "rescheduled" ? [result.answeredToday] : [])),
    ).toEqual(expect.arrayContaining([1, 2, 3, 4, 5]));
    expect(await repo(a).reviewedSince(utcDayStart(late))).toBe(5);
    // The two refused rows are still due and unchanged.
    const refused = (await repo(a).due(late, 10)).map((row) => row.repetitions);
    expect(refused).toEqual([0, 0, 0, 0, 0]); // the two refused, and #7 to #9
    // The other learner answers as usual on the same day.
    expect(await answer(b, `${many}#0`, late)).toBe(true);
    // At 00:00 UTC the next day the count starts again.
    expect(await answer(a, `${many}#7`, tomorrow)).toBe(true);
    expect(await repo(a).reviewedSince(tomorrow)).toBe(1);
  });

  it("the due boundary: due at exactly the answer's time, and a second before; not a second after", async () => {
    await passQuiz(a, course);
    await repo(a).enqueue(course, tomorrow);
    const second = 1000;
    expect(await answer(a, `${course}#0`, new Date(tomorrow.getTime() - second))).toBe(false);
    expect(await answer(a, `${course}#0`, new Date(tomorrow.getTime() - 1))).toBe(false);
    // A row not due yet is not read into a schedule either.
    expect(planned).toEqual([]);
    expect(await repo(a).due(new Date(tomorrow.getTime() - second), 10)).toEqual([]);
    expect(await answer(a, `${course}#0`, tomorrow)).toBe(true);
    expect(await answer(a, `${course}#1`, new Date(tomorrow.getTime() + second))).toBe(true);
    expect((await repo(a).due(tomorrow, 10)).map((row) => row.ref)).toEqual([`${course}#2`]);
  });

  it("courses held, a retired course's questions removed and a closed one's kept; due lists only the courses named", async () => {
    await passQuiz(a, course);
    await passQuiz(a, other);
    await passQuiz(b, other);
    await repo(a).enqueue(course, at);
    await repo(a).enqueue(other, at);
    await repo(b).enqueue(other, at);
    expect(await repo(a).courseIds()).toEqual([course, other]);
    expect((await repo(a).due(at, 10, [course])).map((row) => row.ref)).toEqual([
      `${course}#0`,
      `${course}#1`,
      `${course}#2`,
    ]);
    expect(await repo(a).due(at, 10, [])).toEqual([]);
    // Still in the content: kept.
    expect(await repo(a).removeGone(other)).toBe(0);
    // Retired: this learner's rows of it go, another learner's stay until they meet them.
    delete content[other];
    expect(await repo(a).removeGone(other)).toBe(2);
    expect(await repo(a).courseIds()).toEqual([course]);
    expect(await repo(b).courseIds()).toEqual([other]);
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
