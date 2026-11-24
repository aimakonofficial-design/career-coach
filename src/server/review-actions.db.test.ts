import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Plan item V1 against a real Postgres: the real answerReview and due selection, over the
// real guard, limiter, access layer, grader, SM-2, fingerprint reader and repositories.
// Stand-ins are only what a test cannot have: the request's headers, the session, the
// clock (TEST_NOW), the compiled content and Sentry. The database is the one `pnpm test:db`
// allows (its name ends in _test or _ci).
const ORIGIN = "https://app.example.test";
const PASSED = new Date("2026-11-23T12:00:00.000Z");
const DAY = 86_400_000;

const wired = vi.hoisted(() => ({
  headers: {} as Record<string, string>,
  userId: "" as string | null,
  now: new Date("2026-11-23T12:00:00.000Z"),
  captured: [] as unknown[],
  /** Courses whose quiz the content has; a test retires one by removing it. */
  courses: ["w01-q", "w02-q", "w03-closed"],
}));

vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => wired.headers[name.toLowerCase()] ?? null }),
}));
vi.mock("./auth", () => ({
  auth: async () => (wired.userId ? { user: { id: wired.userId } } : null),
}));
vi.mock("./env", async () => {
  const { scratchDatabaseUrl } = await import("../../tests/helpers/test-database");
  const DATABASE_URL = scratchDatabaseUrl(process.env.DATABASE_URL);
  return {
    getEnv: () => ({ DATABASE_URL, APP_ORIGIN: "https://app.example.test", TEST_NOW: wired.now }),
  };
});
vi.mock("@sentry/nextjs", () => ({
  captureException: (error: unknown) => void wired.captured.push(error),
}));
vi.mock("./content", () => {
  const items = [
    ...[0, 1, 2, 3, 0, 1].map((correctIndex, n) => ({
      kind: "choice",
      question: `Question ${n}?`,
      options: ["alpha", "beta", "gamma", "delta"],
      correctIndex,
      explanation: `explanation-${n}`,
    })),
    ...[6, 7, 8, 9].map((n) => ({
      kind: "output",
      code: `print(${n})`,
      answers: [`accepted-answer-${n}`],
      explanation: `explanation-${n}`,
    })),
  ];
  const has = (id: string) => wired.courses.includes(id);
  return {
    content: () => ({
      getCourse: (_locale: string, id: string) => (has(id) ? { id } : null),
      getScreens: () => null,
      getScreen: () => null,
      getPractice: () => null,
      getQuiz: (locale: string, id: string) =>
        has(id)
          ? {
              locale,
              sourceLocale: "en",
              items,
              itemHashes: items.map((_, n) => `fingerprint-value-${n}`),
            }
          : null,
      // w03-closed is in the content but in no track of these learners.
      getTrack: (id: string) =>
        id === "v1-track" ? { phases: [{ courses: ["w01-q", "w02-q", "w09-gone"] }] } : null,
    }),
  };
});

import { answerReview } from "./actions/review";
import { submitQuiz } from "./actions/quiz";
import { courseAccess } from "./course-access";
import { db } from "./db";
import { contentFingerprints } from "./fingerprints";
import { quizAttemptsRepo } from "./repositories/quiz-attempts";
import { reviewItemsRepo } from "./repositories/review-items";
import { dueReviews } from "./review";

describe("answerReview and the due selection against a real database", () => {
  const tag = `v1-review-${crypto.randomUUID()}`;
  let a = "";
  let b = "";
  const right = [0, 1, 2, 3, 0, 1, ...[6, 7, 8, 9].map((n) => `accepted-answer-${n}`)];
  const correct = (index: number) => right[index];
  const responses: string[] = [];
  const answer = async (ref: string, given: unknown, userId = a) => {
    wired.userId = userId;
    const result = await answerReview({ ref, locale: "en", answer: given });
    responses.push(JSON.stringify(result));
    return result;
  };
  const pass = async (courseId: string, userId = a) => {
    wired.userId = userId;
    expect(await submitQuiz({ courseId, locale: "en", answers: right })).toMatchObject({
      ok: true,
      data: { passed: true },
    });
  };
  const due = async (userId = a) => {
    const fingerprints = contentFingerprints();
    return dueReviews(
      {
        reviewItems: reviewItemsRepo(db, userId, fingerprints),
        quizAttempts: quizAttemptsRepo(db, userId, fingerprints),
        access: await courseAccess(userId),
      },
      wired.now,
    );
  };
  const refs = async (userId = a) => (await due(userId)).questions.map((q) => q.ref);
  const row = (userId: string, ref: string) =>
    db.reviewItem.findUnique({ where: { userId_questionRef: { userId, questionRef: ref } } });

  beforeAll(async () => {
    expect(
      (await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`)[0]!.name,
    ).toMatch(/_(test|ci)$/);
    a = (await db.user.create({ data: { email: `${tag}-a@example.test` } })).id;
    b = (await db.user.create({ data: { email: `${tag}-b@example.test` } })).id;
    await db.enrollment.createMany({
      data: [
        { userId: a, trackId: "v1-track" },
        { userId: b, trackId: "v1-track" },
      ],
    });
  });
  beforeEach(async () => {
    for (const table of [db.quizAttempt, db.reviewItem, db.rateLimit] as const) {
      await (table as typeof db.reviewItem).deleteMany({ where: { userId: { in: [a, b] } } });
    }
    wired.courses = ["w01-q", "w02-q", "w03-closed"];
    Object.assign(wired, { headers: { origin: ORIGIN }, userId: a, now: PASSED, captured: [] });
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { startsWith: tag } } });
    await db.$disconnect();
  });

  it("a day of review: due a day after the pass, five offered in order, each answered once, the sixth refused until 00:00 UTC", async () => {
    await pass("w01-q");
    wired.now = new Date(PASSED.getTime() + DAY - 1000);
    expect(await refs()).toEqual([]);
    expect(await answer("w01-q#0", 0)).toEqual({ ok: false, error: "not_found" });
    wired.now = new Date(PASSED.getTime() + DAY);
    expect(await refs()).toEqual([0, 1, 2, 3, 4].map((n) => `w01-q#${n}`));

    expect(await answer("w01-q#0", 0)).toEqual({
      ok: true,
      data: { correct: true, correctAnswer: 0, explanation: "explanation-0", done: false },
    });
    expect(await row(a, "w01-q#0")).toMatchObject({
      dueAt: new Date(wired.now.getTime() + DAY),
      intervalDays: 1,
      ease: 2.5,
      repetitions: 1,
      lastReviewedAt: wired.now,
    });
    // Answered twice: the second is not_found and changes nothing.
    expect(await answer("w01-q#0", 1)).toEqual({ ok: false, error: "not_found" });
    expect(await row(a, "w01-q#0")).toMatchObject({ repetitions: 1, ease: 2.5 });

    // Four parallel answers to one question: exactly one is counted.
    const parallel = await Promise.all([0, 1, 2, 3].map(() => answer("w01-q#1", 1)));
    expect(parallel.filter((result) => result.ok)).toHaveLength(1);
    expect(parallel.filter((result) => !result.ok)).toEqual(
      Array(3).fill({ ok: false, error: "not_found" }),
    );
    expect(await refs()).toEqual([2, 3, 4].map((n) => `w01-q#${n}`));

    // A wrong answer: the right one is shown, and the question is due again a day later.
    expect(await answer("w01-q#2", 0)).toMatchObject({
      ok: true,
      data: { correct: false, correctAnswer: 2, done: false },
    });
    expect(await row(a, "w01-q#2")).toMatchObject({ intervalDays: 1, ease: 2.18, repetitions: 0 });
    expect((await answer("w01-q#3", 3)).ok).toBe(true);
    expect(await answer("w01-q#4", 0)).toMatchObject({
      ok: true,
      data: { correct: true, correctAnswer: 0, done: true }, // the fifth: done for today
    });
    expect(await due()).toEqual({ questions: [], answeredToday: 5 });
    expect(await answer("w01-q#5", 1)).toEqual({
      ok: false,
      error: "rate_limited",
      retryAt: "2026-11-25T00:00:00.000Z",
    });
    expect(await row(a, "w01-q#5")).toMatchObject({ repetitions: 0, lastReviewedAt: null });
    wired.now = new Date("2026-11-24T23:59:59.999Z");
    expect((await answer("w01-q#5", 1)).ok).toBe(false);
    wired.now = new Date("2026-11-25T00:00:00.000Z");
    expect(await refs()).toEqual(["w01-q#5", "w01-q#6", "w01-q#7", "w01-q#8", "w01-q#9"]);
    // The quiz's normaliser: surrounding spaces do not matter.
    expect(await answer("w01-q#6", `  ${String(correct(6))} `)).toMatchObject({
      ok: true,
      data: { correct: true, correctAnswer: "accepted-answer-6" },
    });
  });

  it("another learner cannot answer, or learn anything from, a question only this learner holds", async () => {
    await pass("w01-q");
    wired.now = new Date(PASSED.getTime() + DAY);
    expect(await answer("w01-q#0", 0, b)).toEqual({ ok: false, error: "not_found" });
    expect(await row(a, "w01-q#0")).toMatchObject({ repetitions: 0, lastReviewedAt: null });
    expect(await refs(b)).toEqual([]);
    // Once B passes too, B answers B's own row and A's is untouched.
    wired.now = PASSED;
    await pass("w01-q", b);
    wired.now = new Date(PASSED.getTime() + DAY + 1000);
    expect((await answer("w01-q#0", 0, b)).ok).toBe(true);
    expect(await row(b, "w01-q#0")).toMatchObject({ repetitions: 1 });
    expect(await row(a, "w01-q#0")).toMatchObject({ repetitions: 0 });
  });

  it("backfill: a pass whose questions were never queued is queued by the selection, due a day later, once", async () => {
    // The pass is stored and the enqueue never ran (plan section 6, "As built (QZ1)").
    await db.quizAttempt.create({
      data: {
        userId: a,
        courseId: "w02-q",
        answers: right,
        score: 10,
        passed: true,
        takenAt: PASSED,
      },
    });
    // A failed attempt on another course queues nothing.
    await db.quizAttempt.create({
      data: {
        userId: a,
        courseId: "w01-q",
        answers: right,
        score: 6,
        passed: false,
        takenAt: PASSED,
      },
    });
    wired.now = new Date(PASSED.getTime() + 3 * DAY);
    expect(await due()).toEqual({ questions: [], answeredToday: 0 });
    const queued = await db.reviewItem.findMany({ where: { userId: a } });
    expect(queued.map((r) => r.questionRef).sort()).toEqual(
      Array.from({ length: 10 }, (_, n) => `w02-q#${n}`),
    );
    for (const r of queued) expect(r.dueAt).toEqual(new Date(wired.now.getTime() + DAY));
    await due();
    expect(await db.reviewItem.count({ where: { userId: a } })).toBe(10);
    expect(await db.reviewItem.count({ where: { userId: b } })).toBe(0);
  });

  it("a retired course's questions are removed without being offered; a closed course's are kept and not offered; a changed question is removed when met", async () => {
    await pass("w01-q");
    await pass("w02-q");
    // Questions of a course these learners may not open (a track left), written as the
    // enqueue writes them.
    await db.reviewItem.create({
      data: {
        userId: a,
        questionRef: "w03-closed#0",
        itemHash: "fingerprint-value-0",
        dueAt: PASSED,
      },
    });
    wired.courses = ["w01-q", "w03-closed"]; // w02-q is retired
    wired.now = new Date(PASSED.getTime() + DAY);
    expect(await refs()).toEqual([0, 1, 2, 3, 4].map((n) => `w01-q#${n}`));
    expect(
      await db.reviewItem.count({ where: { userId: a, questionRef: { startsWith: "w02-q#" } } }),
    ).toBe(0);
    expect(await row(a, "w03-closed#0")).not.toBeNull();
    expect(await answer("w02-q#0", 0)).toEqual({ ok: false, error: "not_found" });
    expect(await answer("w03-closed#0", 0)).toEqual({ ok: false, error: "not_found" });
    expect(await row(a, "w03-closed#0")).toMatchObject({ repetitions: 0 });

    // A question whose fingerprint changed: removed when answered, and when selected.
    await db.reviewItem.updateMany({
      where: { userId: a, questionRef: { in: ["w01-q#0", "w01-q#1"] } },
      data: { itemHash: "an-older-fingerprint" },
    });
    expect(await answer("w01-q#0", 0)).toEqual({ ok: false, error: "not_found" });
    expect(await row(a, "w01-q#0")).toBeNull();
    expect(await refs()).toEqual([2, 3, 4, 5, 6].map((n) => `w01-q#${n}`));
    expect(await row(a, "w01-q#1")).toBeNull();
  });

  it("no answer of this file holds a fingerprint; an accepted answer only in an answer to a held, due question", () => {
    expect(responses.length).toBeGreaterThanOrEqual(18);
    for (const text of responses) {
      expect(text).not.toMatch(/fingerprint|itemHash|contentHash/);
      if (text.startsWith('{"ok":true')) continue;
      expect(text, text).not.toMatch(/correct|explanation|accepted/);
    }
  });
});
