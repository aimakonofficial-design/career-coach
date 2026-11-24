import { describe, expect, it, vi } from "vitest";
import { ProgressRefusal } from "./lesson-progress";
import { REVIEWS_PER_DAY, reviewItemsRepo, utcDayStart } from "./review-items";

type Db = Parameters<typeof reviewItemsRepo>[0];
type Row = Record<string, unknown>;

// The course has a quiz of three questions; w02-none has no quiz.
const course = "w01-course";
const fingerprints = {
  quizItems: (courseId: string) => (courseId === course ? ["q0", "q1", "q2"] : undefined),
};
const at = new Date("2026-11-23T12:00:00.000Z");
const tomorrow = new Date("2026-11-24T00:00:00.000Z");
const next = { dueAt: tomorrow, intervalDays: 1, ease: 2.5, repetitions: 1 };
const schedule = () => next;
const stored = (index: number, itemHash: string) => ({
  questionRef: `${course}#${index}`,
  itemHash,
  dueAt: at,
  intervalDays: 0,
  ease: 2.5,
  repetitions: 0,
  lastReviewedAt: null,
});

function fakeDb(
  answers: {
    raw?: Row[];
    many?: Row[];
    one?: Row | null;
    count?: number;
    updated?: number;
    user?: Row[];
  } = {},
) {
  const $queryRaw = vi.fn(async (...[strings]: [TemplateStringsArray, ...unknown[]]) =>
    strings.join("?").includes('"users"') ? (answers.user ?? [{ id: "u1" }]) : (answers.raw ?? []),
  );
  const reviewItem = {
    findMany: vi.fn(async (...[]: [Row]) => answers.many ?? []),
    findUnique: vi.fn(async (...[]: [Row]) => answers.one ?? null),
    // Under the locks the row read is the row written: one, unless a test says otherwise.
    updateMany: vi.fn(async (...[]: [Row]) => ({ count: answers.updated ?? 1 })),
    deleteMany: vi.fn(async (...[]: [Row]) => ({ count: answers.count ?? 0 })),
    count: vi.fn(async (...[]: [Row]) => answers.count ?? 0),
  };
  const tx = { $queryRaw, reviewItem };
  const $transaction = vi.fn(async (...[fn]: [(client: typeof tx) => Promise<unknown>, Row?]) =>
    fn(tx),
  );
  const db = { $queryRaw, $transaction, reviewItem } as unknown as Db;
  return { db, repo: reviewItemsRepo(db, "u1", fingerprints), $queryRaw, $transaction, reviewItem };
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
    const { repo, reviewItem, $transaction } = fakeDb({ count: 1 });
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
      expect(await repo.reschedule(ref, at, schedule), ref).toEqual({ outcome: "not_due" });
    }
    // Well formed, and the content has no such question: nothing to reschedule against.
    expect(await repo.reschedule(`${course}#3`, at, schedule)).toEqual({ outcome: "not_due" });
    expect(await repo.reschedule("w02-none#0", at, schedule)).toEqual({ outcome: "not_due" });
    expect(Object.values(reviewItem).every((fn) => fn.mock.calls.length === 0)).toBe(true);
    expect($transaction).not.toHaveBeenCalled();
  });

  it("reschedules in one transaction: the learner's row and the question's row locked, then read, counted and written, all for this learner", async () => {
    const seen: unknown[] = [];
    const { repo, reviewItem, $queryRaw, $transaction } = fakeDb({
      one: stored(2, "q2"),
      count: 4,
    });
    const result = await repo.reschedule(`${course}#2`, at, (state) => {
      seen.push(state);
      return next;
    });
    expect(result).toEqual({ outcome: "rescheduled", answeredToday: 5 });
    // The schedule is computed from the row as read under the lock, and from nothing else.
    expect(seen).toEqual([{ intervalDays: 0, ease: 2.5, repetitions: 0 }]);
    expect($transaction.mock.calls[0]?.[1]).toEqual({
      isolationLevel: "ReadCommitted",
      maxWait: 5000,
      timeout: 10_000,
    });
    const statements = $queryRaw.mock.calls.map(([strings, ...values]) => ({
      text: strings.join("?").replace(/\s+/g, " ").trim(),
      values,
    }));
    expect(statements).toEqual([
      { text: "SELECT set_config('lock_timeout', ?, true)", values: ["5s"] },
      {
        text: 'SELECT "id" FROM "users" WHERE "id" = ? FOR NO KEY UPDATE',
        values: ["u1"],
      },
      {
        text: 'SELECT 1 FROM "review_items" WHERE "user_id" = ? AND "question_ref" = ? FOR UPDATE',
        values: ["u1", `${course}#2`],
      },
    ]);
    expect(reviewItem.findUnique.mock.calls[0]?.[0]).toMatchObject({
      where: { userId_questionRef: { userId: "u1", questionRef: `${course}#2` } },
    });
    // Today's answers: this learner's, from 00:00 UTC of the answer's day.
    expect(reviewItem.count.mock.calls[0]?.[0]).toEqual({
      where: { userId: "u1", lastReviewedAt: { gte: new Date("2026-11-23T00:00:00.000Z") } },
    });
    expect(reviewItem.updateMany.mock.calls[0]?.[0]).toEqual({
      where: { userId: "u1", questionRef: `${course}#2`, itemHash: "q2", dueAt: { lte: at } },
      data: { dueAt: tomorrow, intervalDays: 1, ease: 2.5, repetitions: 1, lastReviewedAt: at },
    });
  });

  it("does not reschedule a row that is not there, not due yet, or whose question changed; nor once five were answered that UTC day", async () => {
    const write = (one: object | null, count = 0) => {
      const fake = fakeDb({ one: one as Row | null, count });
      return { fake, result: fake.repo.reschedule(`${course}#2`, at, schedule) };
    };
    for (const one of [
      null,
      { ...stored(2, "q2"), dueAt: new Date(at.getTime() + 1) },
      stored(2, "q2-before"),
    ]) {
      const { fake, result } = write(one);
      expect(await result, JSON.stringify(one)).toEqual({ outcome: "not_due" });
      expect(fake.reviewItem.updateMany).not.toHaveBeenCalled();
      expect(fake.reviewItem.count).not.toHaveBeenCalled();
    }
    // Due at exactly the answer's time is due.
    expect(await write({ ...stored(2, "q2"), dueAt: at }, 0).result).toMatchObject({
      outcome: "rescheduled",
    });
    // The sixth answer of the day: refused until 00:00 UTC of the next day, nothing written.
    const { fake, result } = write(stored(2, "q2"), REVIEWS_PER_DAY);
    expect(await result).toEqual({
      outcome: "limit",
      retryAt: new Date("2026-11-24T00:00:00.000Z"),
    });
    expect(fake.reviewItem.updateMany).not.toHaveBeenCalled();
    expect(REVIEWS_PER_DAY).toBe(5);
  });

  it("the write itself finds no row to update (its where clause did not match): not_due, never rescheduled", async () => {
    const { repo, reviewItem } = fakeDb({ one: stored(2, "q2"), count: 0, updated: 0 });
    expect(await repo.reschedule(`${course}#2`, at, schedule)).toEqual({ outcome: "not_due" });
    expect(reviewItem.updateMany).toHaveBeenCalledTimes(1);
    // Two rows would mean the where clause no longer names one question of one learner.
    const two = fakeDb({ one: stored(2, "q2"), count: 0, updated: 2 });
    expect(await two.repo.reschedule(`${course}#2`, at, schedule)).toEqual({ outcome: "not_due" });
  });

  it("a day is a UTC calendar day", () => {
    expect(utcDayStart(new Date("2026-11-23T00:00:00.000Z"))).toEqual(
      new Date("2026-11-23T00:00:00.000Z"),
    );
    expect(utcDayStart(new Date("2026-11-23T23:59:59.999Z"))).toEqual(
      new Date("2026-11-23T00:00:00.000Z"),
    );
    expect(utcDayStart(new Date("2026-11-24T00:00:00.000Z"))).toEqual(
      new Date("2026-11-24T00:00:00.000Z"),
    );
    // A learner at UTC+5 answering at 03:00 local time is still on the previous UTC day.
    expect(utcDayStart(new Date("2026-11-24T03:00:00.000+05:00"))).toEqual(
      new Date("2026-11-23T00:00:00.000Z"),
    );
  });

  it("refuses a schedule out of bounds, and writes nothing", async () => {
    const { repo, reviewItem } = fakeDb({ one: stored(0, "q0"), count: 0 });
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
        .reschedule(`${course}#0`, at, () => ({ ...next, ...change }))
        .catch((e: unknown) => e);
      expect(error, JSON.stringify(change)).toBeInstanceOf(ProgressRefusal);
      expect((error as ProgressRefusal).outcome).toBe("invalid");
    }
    await expect(
      repo.reschedule(`${course}#0`, at, () => ({ ...next, dueAt: new Date(NaN) })),
    ).rejects.toThrow(/date/);
    await expect(repo.reschedule(`${course}#0`, new Date(NaN), schedule)).rejects.toThrow(/date/);
    for (const time of [Date.UTC(-10000, 0, 1), Date.UTC(1999, 11, 31), Date.UTC(3000, 0, 1)]) {
      const far = new Date(time);
      await expect(repo.reschedule(`${course}#0`, far, schedule)).rejects.toThrow(/date/);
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
      expect(
        await repo.reschedule(`${course}#0`, at, () => ({ ...next, ...change })),
      ).toMatchObject({ outcome: "rescheduled" });
    }
  });

  it("a learner whose row is gone is a fault, not a refusal", async () => {
    const { repo } = fakeDb({ one: stored(0, "q0"), user: [] });
    await expect(repo.reschedule(`${course}#0`, at, schedule)).rejects.toThrow(/no such user/);
  });

  it("lists the courses this learner holds questions of, and removes a course's questions only when its quiz is gone", async () => {
    const { repo, reviewItem } = fakeDb({
      many: [stored(0, "q0"), stored(1, "q1"), { ...stored(0, "x"), questionRef: "w02-none#0" }],
      count: 2,
    });
    expect(await repo.courseIds()).toEqual([course, "w02-none"]);
    expect(reviewItem.findMany.mock.calls[0]?.[0]).toEqual({
      where: { userId: "u1" },
      select: { questionRef: true },
    });
    // The content still has this course's quiz: nothing is asked, nothing removed.
    expect(await repo.removeGone(course)).toBe(0);
    expect(await repo.removeGone("not a course")).toBe(0);
    expect(reviewItem.deleteMany).not.toHaveBeenCalled();
    expect(await repo.removeGone("w02-none")).toBe(2);
    expect(reviewItem.deleteMany.mock.calls[0]?.[0]).toEqual({
      where: { userId: "u1", questionRef: { startsWith: "w02-none#" } },
    });
  });

  it("lists what is due only of the courses named, when named", async () => {
    const { repo, reviewItem } = fakeDb({ many: [stored(0, "q0")] });
    expect(await repo.due(at, 50, [])).toEqual([]);
    expect(reviewItem.findMany).not.toHaveBeenCalled();
    await repo.due(at, 50, [course, "w02-none"]);
    expect(reviewItem.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        userId: "u1",
        dueAt: { lte: at },
        OR: [
          { questionRef: { startsWith: `${course}#` } },
          { questionRef: { startsWith: "w02-none#" } },
        ],
      },
      take: 50,
    });
    await expect(repo.due(at, 50, ["w01-a%"])).rejects.toThrow(/course id/);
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
