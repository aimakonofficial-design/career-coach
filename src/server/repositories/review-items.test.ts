import { describe, expect, it, vi } from "vitest";
import { ProgressRefusal } from "./lesson-progress";
import { reviewItemsRepo } from "./review-items";

type Db = Parameters<typeof reviewItemsRepo>[0];
type Row = Record<string, unknown>;

// The course has a quiz of three questions; w02-none has no quiz.
const course = "w01-course";
const fingerprints = {
  quizItems: (courseId: string) => (courseId === course ? ["q0", "q1", "q2"] : undefined),
};
const at = new Date("2026-11-23T12:00:00.000Z");
const tomorrow = new Date("2026-11-24T00:00:00.000Z");
const next = { dueAt: tomorrow, intervalDays: 1, ease: 2.5, repetitions: 1, reviewedAt: at };
const stored = (index: number, itemHash: string) => ({
  questionRef: `${course}#${index}`,
  itemHash,
  dueAt: at,
  intervalDays: 0,
  ease: 2.5,
  repetitions: 0,
  lastReviewedAt: null,
});

function fakeDb(answers: { raw?: Row[]; many?: Row[]; one?: Row | null; count?: number } = {}) {
  const $queryRaw = vi.fn(async (...[]: [TemplateStringsArray, ...unknown[]]) => answers.raw ?? []);
  const reviewItem = {
    findMany: vi.fn(async (...[]: [Row]) => answers.many ?? []),
    findUnique: vi.fn(async (...[]: [Row]) => answers.one ?? null),
    updateMany: vi.fn(async (...[]: [Row]) => ({ count: answers.count ?? 0 })),
    deleteMany: vi.fn(async (...[]: [Row]) => ({ count: answers.count ?? 0 })),
    count: vi.fn(async (...[]: [Row]) => answers.count ?? 0),
  };
  const db = { $queryRaw, reviewItem } as unknown as Db;
  return { db, repo: reviewItemsRepo(db, "u1", fingerprints), $queryRaw, reviewItem };
}

describe("reviewItemsRepo", () => {
  it("refuses to run without a user id", () => {
    expect(() => reviewItemsRepo(fakeDb().db, "", fingerprints)).toThrow(/user id/);
  });

  it("enqueues every question in one statement that requires a pass; the fingerprints are the content's", async () => {
    const { repo, $queryRaw } = fakeDb({ raw: [{ passed: true, added: 3 }] });
    expect(await repo.enqueue(course, tomorrow)).toEqual({ added: 3 });
    const [strings, ...values] = $queryRaw.mock.calls[0]!;
    const text = strings.join("?");
    expect(text).toMatch(/"user_id" = \? AND "course_id" = \? AND "passed"/);
    expect(text).toMatch(/WHERE \(SELECT "ok" FROM passed\)/);
    expect(text).toMatch(/ON CONFLICT \("user_id", "question_ref"\) DO UPDATE/);
    expect(text).toMatch(/WHERE r\."item_hash" <> EXCLUDED\."item_hash"/);
    for (const part of ["u1", course, "q0"]) expect(text).not.toContain(part);
    expect(values.slice(0, 3)).toEqual(["u1", course, "u1"]);
    expect(values[3]).toBe(tomorrow);
    expect((values[4] as string[]).every((id) => /^[0-9a-f-]{36}$/.test(id))).toBe(true);
    expect(values.slice(5)).toEqual([
      [`${course}#0`, `${course}#1`, `${course}#2`],
      ["q0", "q1", "q2"],
    ]);
  });

  it("refuses to enqueue without a pass, a quiz or a valid date", async () => {
    const notPassed = fakeDb({ raw: [{ passed: false, added: 0 }] });
    const error = await notPassed.repo.enqueue(course, tomorrow).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProgressRefusal);
    expect((error as ProgressRefusal).outcome).toBe("invalid");
    await expect(fakeDb().repo.enqueue(course, tomorrow)).rejects.toThrow(/not returned/);

    const { repo, $queryRaw } = fakeDb();
    const missing = await repo.enqueue("w02-none", tomorrow).catch((e: unknown) => e);
    expect((missing as ProgressRefusal).outcome).toBe("not_found");
    await expect(repo.enqueue(course, new Date(NaN))).rejects.toThrow(/date/);
    expect($queryRaw).not.toHaveBeenCalled();
  });

  it("reads this learner's rows field by field, with a boolean where the question changed", async () => {
    const rows = [
      stored(0, "q0"),
      stored(1, "q1-before"),
      { ...stored(2, "q2"), questionRef: "w02-none#2" },
    ];
    const { repo, reviewItem } = fakeDb({ many: rows });
    const due = await repo.due(at, 5);
    expect(due.map((item) => [item.ref, item.courseId, item.index, item.changed])).toEqual([
      [`${course}#0`, course, 0, false],
      [`${course}#1`, course, 1, true],
      ["w02-none#2", "w02-none", 2, true],
    ]);
    expect(Object.keys(due[0]!).sort()).toEqual([
      "changed",
      "courseId",
      "dueAt",
      "ease",
      "index",
      "intervalDays",
      "lastReviewedAt",
      "ref",
      "repetitions",
    ]);
    expect(JSON.stringify(due)).not.toMatch(/"q[0-9]|[hH]ash/);
    expect(reviewItem.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { userId: "u1", dueAt: { lte: at } },
      orderBy: [{ dueAt: "asc" }, { questionRef: "asc" }],
      take: 5,
    });
    for (const limit of [0, 101, 1.5]) await expect(repo.due(at, limit)).rejects.toThrow(/limit/);
    await expect(repo.due(new Date(NaN), 5)).rejects.toThrow(/date/);

    const one = fakeDb({ one: stored(1, "q1") });
    expect(await one.repo.get(`${course}#1`)).toMatchObject({ index: 1, changed: false });
    expect(one.reviewItem.findUnique.mock.calls[0]?.[0]).toMatchObject({
      where: { userId_questionRef: { userId: "u1", questionRef: `${course}#1` } },
    });
    expect(await fakeDb().repo.get(`${course}#1`)).toBeNull();
  });

  it("asks the database nothing for a malformed reference", async () => {
    const { repo, reviewItem } = fakeDb({ count: 1 });
    const malformed = [
      `${course}#10`,
      `${course}#-1`,
      `${course}`,
      `W01-course#1`,
      ` ${course}#1`,
      `${course}#1\n`,
      `w01-${"a".repeat(98)}#1`,
      "",
    ];
    for (const ref of malformed) {
      expect(await repo.get(ref), ref).toBeNull();
      expect(await repo.remove(ref), ref).toBe(false);
      expect(await repo.reschedule(ref, next), ref).toBe(false);
    }
    // Well formed, and the content has no such question: nothing to reschedule against.
    expect(await repo.reschedule(`${course}#3`, next)).toBe(false);
    expect(await repo.reschedule("w02-none#0", next)).toBe(false);
    expect(Object.values(reviewItem).every((fn) => fn.mock.calls.length === 0)).toBe(true);
  });

  it("reschedules only a due, unchanged question of this learner, in one statement", async () => {
    const { repo, reviewItem } = fakeDb({ count: 1 });
    expect(await repo.reschedule(`${course}#2`, next)).toBe(true);
    expect(reviewItem.updateMany.mock.calls[0]?.[0]).toEqual({
      where: { userId: "u1", questionRef: `${course}#2`, itemHash: "q2", dueAt: { lte: at } },
      data: { dueAt: tomorrow, intervalDays: 1, ease: 2.5, repetitions: 1, lastReviewedAt: at },
    });
    expect(await fakeDb({ count: 0 }).repo.reschedule(`${course}#2`, next)).toBe(false);
  });

  it("refuses a schedule out of bounds before asking the database", async () => {
    const { repo, reviewItem } = fakeDb({ count: 1 });
    const refused = [
      { dueAt: at },
      { dueAt: new Date(at.getTime() - 1) },
      { dueAt: new Date(at.getTime() + 59_999) },
      { dueAt: new Date(at.getTime() + 36500 * 86_400_000 + 1) },
      { intervalDays: -1 },
      { intervalDays: 36501 },
      { intervalDays: 1.5 },
      { ease: 1.29 },
      { ease: 10.01 },
      { ease: Number.NaN },
      { ease: Number.POSITIVE_INFINITY },
      { repetitions: -1 },
      { repetitions: 10001 },
    ];
    for (const change of refused) {
      const error = await repo
        .reschedule(`${course}#0`, { ...next, ...change })
        .catch((e: unknown) => e);
      expect(error, JSON.stringify(change)).toBeInstanceOf(ProgressRefusal);
      expect((error as ProgressRefusal).outcome).toBe("invalid");
    }
    await expect(repo.reschedule(`${course}#0`, { ...next, dueAt: new Date(NaN) })).rejects.toThrow(
      /date/,
    );
    await expect(
      repo.reschedule(`${course}#0`, { ...next, reviewedAt: new Date(NaN) }),
    ).rejects.toThrow(/date/);
    for (const time of [Date.UTC(-10000, 0, 1), Date.UTC(1999, 11, 31), Date.UTC(3000, 0, 1)]) {
      const far = new Date(time);
      await expect(repo.reschedule(`${course}#0`, { ...next, reviewedAt: far })).rejects.toThrow(
        /date/,
      );
      await expect(repo.enqueue(course, far)).rejects.toThrow(/date/);
      await expect(repo.due(far, 5)).rejects.toThrow(/date/);
    }
    expect(reviewItem.updateMany).not.toHaveBeenCalled();
    // The bounds themselves are allowed.
    for (const change of [
      { intervalDays: 36500, ease: 10, repetitions: 10000 },
      { intervalDays: 0, ease: 1.3, repetitions: 0 },
      { dueAt: new Date(at.getTime() + 60_000) },
      { dueAt: new Date(at.getTime() + 36500 * 86_400_000) },
    ]) {
      expect(await repo.reschedule(`${course}#0`, { ...next, ...change })).toBe(true);
    }
  });

  it("removes, counts what is due without changed questions, and counts today's reviews, for this learner", async () => {
    const { repo, reviewItem } = fakeDb({
      count: 1,
      many: [stored(0, "q0"), stored(1, "q1-before"), stored(2, "q2")],
    });
    // Only a row whose question changed (its fingerprint is not the content's) or is gone.
    expect(await repo.remove(`${course}#1`)).toBe(true);
    expect(reviewItem.deleteMany.mock.calls[0]?.[0]).toEqual({
      where: { userId: "u1", questionRef: `${course}#1`, NOT: { itemHash: "q1" } },
    });
    expect(await repo.remove(`w02-none#4`)).toBe(true);
    expect(reviewItem.deleteMany.mock.calls[1]?.[0]).toEqual({
      where: { userId: "u1", questionRef: `w02-none#4` },
    });
    expect(await fakeDb({ count: 0 }).repo.remove(`${course}#1`)).toBe(false);

    expect(await repo.dueCount(at)).toBe(2);
    expect(reviewItem.findMany.mock.calls[0]?.[0]).toEqual({
      where: { userId: "u1", dueAt: { lte: at } },
      select: { questionRef: true, itemHash: true },
    });
    expect(await repo.reviewedSince(tomorrow)).toBe(1);
    expect(reviewItem.count.mock.calls[0]?.[0]).toEqual({
      where: { userId: "u1", lastReviewedAt: { gte: tomorrow } },
    });
    await expect(repo.dueCount(new Date(NaN))).rejects.toThrow(/date/);
    await expect(repo.reviewedSince(new Date(NaN))).rejects.toThrow(/date/);
  });
});
