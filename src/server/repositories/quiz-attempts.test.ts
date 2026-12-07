import { describe, expect, it, vi } from "vitest";
import { ProgressRefusal } from "./lesson-progress";
import { QUIZ_ATTEMPT_LIMITS, quizAttemptsRepo } from "./quiz-attempts";

type Db = Parameters<typeof quizAttemptsRepo>[0];
type Row = Record<string, unknown>;

// The course c1 has a quiz of three items; c2 has none.
const fingerprints = {
  quizItems: (courseId: string) => (courseId === "c1" ? ["h0", "h1", "h2"] : undefined),
};
const at = new Date("2026-11-23T12:00:00.000Z");
const minutesBefore = (m: number) => new Date(at.getTime() - m * 60_000);
const hour = 3_600_000;
const attempt = { answers: [1, "printed\ntext", null], score: 1, passed: false };

function fakeDb(recent: { courseId: string; takenAt: Date }[] = [], locked = true) {
  const tx = {
    $queryRaw: vi.fn(async (...[]: [TemplateStringsArray, ...unknown[]]) =>
      locked ? [{ id: "u1" }] : [],
    ),
    quizAttempt: {
      findMany: vi.fn(async (...[]: [Row]) => recent),
      create: vi.fn(async (...[]: [Row]) => ({})),
    },
  };
  const quizAttempt = {
    findMany: vi.fn(async (...[]: [Row]) => [] as Row[]),
    findFirst: vi.fn(async (...[]: [Row]) => null as Row | null),
  };
  const $transaction = vi.fn(async (fn: (client: typeof tx) => Promise<unknown>, ...[]: [object]) =>
    fn(tx),
  );
  const db = { $transaction, quizAttempt } as unknown as Db;
  return { db, repo: quizAttemptsRepo(db, "u1", fingerprints), tx, quizAttempt, $transaction };
}

describe("quizAttemptsRepo", () => {
  it("refuses to run without a user id", () => {
    expect(() => quizAttemptsRepo(fakeDb().db, "", fingerprints)).toThrow(/user id/);
  });

  it("the limits are N4's: five an hour per course, twenty an hour in all", () => {
    expect(QUIZ_ATTEMPT_LIMITS).toEqual({
      perCourse: 5,
      perLearner: 20,
      windowMs: hour,
      skewMs: 300_000,
    });
  });

  it("stores an attempt under both limits, in a transaction that first locks this learner", async () => {
    const { repo, tx, $transaction } = fakeDb([{ courseId: "c1", takenAt: minutesBefore(10) }]);
    expect(await repo.createIfUnderLimit("c1", attempt, at)).toEqual({ stored: true });

    // Read committed whatever the connection's default, and every wait bounded.
    expect($transaction.mock.calls[0]?.[1]).toEqual({
      isolationLevel: "ReadCommitted",
      maxWait: 5000,
      timeout: 10_000,
    });
    const [timeout, ...limit] = tx.$queryRaw.mock.calls[0]!;
    expect(timeout.join("?")).toMatch(/set_config\('lock_timeout', \?, true\)/);
    expect(limit).toEqual(["5s"]);
    const [strings, ...values] = tx.$queryRaw.mock.calls[1]!;
    expect(strings.join("?")).toMatch(/SELECT "id" FROM "users" WHERE "id" = \? FOR NO KEY UPDATE/);
    expect(values).toEqual(["u1"]);
    expect(tx.quizAttempt.findMany.mock.calls[0]?.[0]).toEqual({
      // Only attempts up to five minutes after `at` count: one stored with a later time
      // (which the action never writes) cannot hold the learner back until then.
      where: {
        userId: "u1",
        takenAt: { gt: new Date(at.getTime() - hour), lte: new Date(at.getTime() + 300_000) },
      },
      select: { courseId: true, takenAt: true },
      orderBy: { takenAt: "desc" },
      take: 20,
    });
    expect(tx.quizAttempt.create.mock.calls[0]?.[0]).toEqual({
      data: { userId: "u1", courseId: "c1", ...attempt, takenAt: at },
    });
    // The lock comes before the count, and the count before the insert.
    const order = [tx.$queryRaw, tx.quizAttempt.findMany, tx.quizAttempt.create].map((fn) =>
      fn.mock.invocationCallOrder.at(-1)!,
    );
    expect(order).toEqual([...order].sort((x, y) => x - y));
  });

  it("refuses the sixth attempt on a course within the hour, with the time the next is allowed", async () => {
    const five = [5, 15, 25, 35, 45].map((m) => ({ courseId: "c1", takenAt: minutesBefore(m) }));
    const others = [1, 2].map((m) => ({ courseId: "c9", takenAt: minutesBefore(m) }));
    const { repo, tx } = fakeDb([...others, ...five]);
    expect(await repo.createIfUnderLimit("c1", attempt, at)).toEqual({
      stored: false,
      retryAt: new Date(minutesBefore(45).getTime() + hour),
    });
    expect(tx.quizAttempt.create).not.toHaveBeenCalled();
    // Four on this course and the rest elsewhere is still allowed.
    const four = fakeDb([...others, ...five.slice(0, 4)]);
    expect(await four.repo.createIfUnderLimit("c1", attempt, at)).toEqual({ stored: true });
  });

  it("refuses the twenty-first attempt in all, and answers the later of the two times", async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => ({
      courseId: `c${10 + (i % 4)}`,
      takenAt: minutesBefore(2 * i + 1),
    }));
    const { repo, tx } = fakeDb(twenty);
    expect(await repo.createIfUnderLimit("c1", attempt, at)).toEqual({
      stored: false,
      retryAt: new Date(minutesBefore(39).getTime() + hour),
    });
    expect(tx.quizAttempt.create).not.toHaveBeenCalled();
    expect(await fakeDb(twenty.slice(0, 19)).repo.createIfUnderLimit("c1", attempt, at)).toEqual({
      stored: true,
    });
    // Both limits reached: the course's five are the newest, the learner's twentieth is older,
    // so the course's time is the later one.
    const both = twenty.map((row, i) => (i < 5 ? { ...row, courseId: "c1" } : row));
    expect(await fakeDb(both).repo.createIfUnderLimit("c1", attempt, at)).toEqual({
      stored: false,
      retryAt: new Date(minutesBefore(9).getTime() + hour),
    });
  });

  it("a learner whose row is gone stores nothing", async () => {
    const { repo, tx } = fakeDb([], false);
    await expect(repo.createIfUnderLimit("c1", attempt, at)).rejects.toThrow(/no such user/);
    expect(tx.quizAttempt.create).not.toHaveBeenCalled();
  });

  it("asks the database nothing for a course without a quiz or an attempt out of shape", async () => {
    const { repo, $transaction } = fakeDb();
    const marker = "learner-answer-marker";
    const refused: [string, unknown, unknown][] = [
      ["c2", attempt, "not_found"],
      ["../c1", attempt, "not_found"],
      ["c1", { ...attempt, answers: [1, 2] }, "invalid"],
      ["c1", { ...attempt, answers: [1, 2, 3, 4] }, "invalid"],
      ["c1", { ...attempt, answers: "1,2,3" }, "invalid"],
      ["c1", { ...attempt, answers: [4, null, null] }, "invalid"],
      ["c1", { ...attempt, answers: [-1, null, null] }, "invalid"],
      ["c1", { ...attempt, answers: [1.5, null, null] }, "invalid"],
      ["c1", { ...attempt, answers: [1, , null] }, "invalid"],
      ["c1", { ...attempt, answers: [true, null, null] }, "invalid"],
      ["c1", { ...attempt, answers: [{ a: marker }, null, null] }, "invalid"],
      ["c1", { ...attempt, answers: ["x".repeat(2001), null, null] }, "invalid"],
      ["c1", { ...attempt, answers: [`${marker}\u0000`, null, null] }, "invalid"],
      ["c1", { ...attempt, answers: [`${marker}\ud800`, null, null] }, "invalid"],
      ["c1", { ...attempt, answers: [`${marker}\udc00x`, null, null] }, "invalid"],
      ["c1", { ...attempt, score: -1 }, "invalid"],
      ["c1", { ...attempt, score: 4 }, "invalid"],
      ["c1", { ...attempt, score: 1.5 }, "invalid"],
      ["c1", { ...attempt, passed: "yes" }, "invalid"],
    ];
    for (const [course, input, outcome] of refused) {
      const error = await repo
        .createIfUnderLimit(course, input as typeof attempt, at)
        .catch((e: unknown) => e);
      expect(error, JSON.stringify(input).slice(0, 80)).toBeInstanceOf(ProgressRefusal);
      expect((error as ProgressRefusal).outcome).toBe(outcome);
      expect(String(error)).not.toContain(marker);
    }
    for (const time of [
      NaN,
      Date.UTC(-10000, 0, 1),
      Date.UTC(1999, 11, 31, 23, 59),
      Date.UTC(3000, 0, 1),
    ]) {
      await expect(repo.createIfUnderLimit("c1", attempt, new Date(time))).rejects.toThrow(/date/);
    }
    expect($transaction).not.toHaveBeenCalled();
    // At the limits: three answers of 2,000 characters, a pair of surrogates, every index.
    for (const answers of [
      ["x".repeat(2000), "😀", 0],
      [3, 0, null],
    ]) {
      const ok = fakeDb();
      expect(await ok.repo.createIfUnderLimit("c1", { ...attempt, answers }, at)).toEqual({
        stored: true,
      });
    }
    const full = fakeDb();
    expect(await full.repo.createIfUnderLimit("c1", { ...attempt, score: 3 }, at)).toEqual({
      stored: true,
    });
  });

  it("lists the courses whose quiz this learner passed, each once", async () => {
    const { repo, quizAttempt } = fakeDb();
    quizAttempt.findMany.mockResolvedValueOnce([{ courseId: "c1" }, { courseId: "c3" }]);
    expect(await repo.passedCourseIds()).toEqual(["c1", "c3"]);
    expect(quizAttempt.findMany.mock.calls[0]?.[0]).toEqual({
      where: { userId: "u1", passed: true },
      select: { courseId: true },
      distinct: ["courseId"],
      orderBy: { courseId: "asc" },
    });
  });

  it("finds this learner's latest attempt on a course, and lists attempts since a time", async () => {
    const { repo, quizAttempt } = fakeDb();
    expect(await repo.latest("c1")).toBeNull();
    const row = { answers: [1, "x", null], score: 1, passed: false, takenAt: at };
    quizAttempt.findFirst.mockResolvedValueOnce(row);
    expect(await repo.latest("c1")).toEqual(row);
    expect(quizAttempt.findFirst.mock.calls[1]?.[0]).toEqual({
      where: { userId: "u1", courseId: "c1" },
      select: { answers: true, score: true, passed: true, takenAt: true },
      orderBy: [{ takenAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    });

    const listed = [{ courseId: "c1", score: 8, passed: true, takenAt: at }];
    quizAttempt.findMany.mockResolvedValueOnce(listed);
    expect(await repo.since(minutesBefore(60))).toEqual(listed);
    expect(quizAttempt.findMany.mock.calls[0]?.[0]).toEqual({
      where: { userId: "u1", takenAt: { gte: minutesBefore(60) } },
      select: { courseId: true, score: true, passed: true, takenAt: true },
      orderBy: { takenAt: "asc" },
    });
    await expect(repo.since(new Date(NaN))).rejects.toThrow(/date/);
    await expect(repo.since(new Date(Date.UTC(-10000, 0, 1)))).rejects.toThrow(/date/);
    expect(await repo.since(new Date(Date.UTC(2000, 0, 1)))).toEqual([]);
  });

  it("latestPass: this learner's newest pass among the named courses; none named, no query", async () => {
    const { repo, quizAttempt } = fakeDb();
    expect(await repo.latestPass([])).toBeNull();
    expect(quizAttempt.findFirst).not.toHaveBeenCalled();
    expect(await repo.latestPass(["c1"])).toBeNull();
    quizAttempt.findFirst.mockResolvedValueOnce({ courseId: "c2", createdAt: at });
    expect(await repo.latestPass(["c1", "c2"])).toEqual({ courseId: "c2", at });
    // The database's time of the row, never `taken_at`, the app's clock (qa S1 on #161).
    expect(quizAttempt.findFirst.mock.calls[1]?.[0]).toEqual({
      where: { userId: "u1", passed: true, courseId: { in: ["c1", "c2"] } },
      select: { courseId: true, createdAt: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
  });
});
