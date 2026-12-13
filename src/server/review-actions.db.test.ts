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
  /** Questions whose fingerprint a test has changed, as a content edit would. */
  edited: [] as number[],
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
              itemHashes: items.map((_, n) =>
                wired.edited.includes(n) ? `fingerprint-edited-${n}` : `fingerprint-value-${n}`,
              ),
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
import { userTag } from "./user-tag";

describe("answerReview and the due selection against a real database", () => {
  const tag = `v1-review-${crypto.randomUUID()}`;
  let a = "";
  let b = "";
  const right = [0, 1, 2, 3, 0, 1, ...[6, 7, 8, 9].map((n) => `accepted-answer-${n}`)];
  const correct = (index: number) => right[index];
  const responses: string[] = [];
  /** Answered under `userId`'s session, from a page rendered for `user` (its own, unless set). */
  const answer = async (
    ref: string,
    given: unknown,
    userId = a,
    user: unknown = userTag(userId),
  ) => {
    wired.userId = userId;
    const result = await answerReview({ ref, locale: "en", answer: given, user });
    responses.push(JSON.stringify(result));
    return result;
  };
  const pass = async (courseId: string, userId = a) => {
    wired.userId = userId;
    const user = userTag(userId);
    expect(await submitQuiz({ courseId, locale: "en", answers: right, user })).toMatchObject({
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
    wired.edited = [];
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

  it("A's review page under B's session (plan item RV1; security's ruling of 2026-12-13, P3; issue #166): refused `other_user` while B holds a due row of the same reference; B's row, B's five a day and B's flood limit untouched; B's own page answers as before", async () => {
    // B passed the same course a day before A, so both hold w01-q#0, due when A's page asks.
    wired.now = new Date(PASSED.getTime() - DAY);
    await pass("w01-q", b);
    wired.now = PASSED;
    await pass("w01-q");
    wired.now = new Date(PASSED.getTime() + DAY);
    const before = { a: await row(a, "w01-q#0"), b: await row(b, "w01-q#0") };
    expect(before.b).toMatchObject({ repetitions: 0, intervalDays: 0, lastReviewedAt: null });
    expect(before.b!.dueAt.getTime()).toBeLessThanOrEqual(wired.now.getTime());
    expect(await refs(b)).toContain("w01-q#0");
    const reviewHits = (userId: string) =>
      db.rateLimit.count({ where: { userId, bucket: "answerReview" } });

    for (const user of [userTag(a), "A".repeat(16)]) {
      expect(await answer("w01-q#0", correct(0), b, user), user).toEqual({
        ok: false,
        error: "other_user",
      });
    }
    // Without the tag, or with one of another form: `invalid`, and nothing either.
    for (const user of [null, "", userTag(b).slice(1)]) {
      expect(await answer("w01-q#0", correct(0), b, user), String(user)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    wired.userId = b;
    expect(await answerReview({ ref: "w01-q#0", locale: "en", answer: correct(0) })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await row(b, "w01-q#0")).toEqual(before.b);
    expect(await row(a, "w01-q#0")).toEqual(before.a);
    expect(await db.reviewItem.count({ where: { userId: b } })).toBe(10);
    expect((await due(b)).answeredToday).toBe(0);
    expect(await reviewHits(b)).toBe(0);
    expect(await reviewHits(a)).toBe(0);
    expect(wired.captured).toEqual([]);

    // B's own page: graded and rescheduled for B, with one flood-limit count; A's row stays.
    expect(await answer("w01-q#0", correct(0), b)).toMatchObject({
      ok: true,
      data: { correct: true },
    });
    expect(await row(b, "w01-q#0")).toMatchObject({
      dueAt: new Date(wired.now.getTime() + DAY),
      intervalDays: 1,
      repetitions: 1,
      lastReviewedAt: wired.now,
    });
    expect(await row(a, "w01-q#0")).toEqual(before.a);
    expect((await due(b)).answeredToday).toBe(1);
    expect(await reviewHits(b)).toBe(1);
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

  // Known and accepted (issue #44, review of #98): the day's five are counted from the rows
  // whose last review falls in that UTC day. A content deploy that removes or re-queues a
  // row answered today lowers the count, so more than five are accepted that day. No
  // learner can cause it; a per-day counter is the fix if it ever matters. These two tests
  // pin today's behaviour, so a change to it is a decision, not an accident.
  it("known limit, by design for now: a course retired after three answers lets five more be answered the same UTC day (eight in all)", async () => {
    await pass("w01-q");
    await pass("w02-q");
    wired.now = new Date(PASSED.getTime() + DAY);
    for (const n of [0, 1, 2]) expect((await answer(`w01-q#${n}`, correct(n))).ok).toBe(true);
    expect((await due()).answeredToday).toBe(3);
    wired.courses = ["w02-q", "w03-closed"]; // a deploy retires w01-q
    expect(await due()).toMatchObject({ answeredToday: 0 }); // its rows, and their count, go
    for (const n of [0, 1, 2, 3, 4]) {
      expect((await answer(`w02-q#${n}`, correct(n))).ok, String(n)).toBe(true);
    }
    expect(await answer("w02-q#5", correct(5))).toEqual({
      ok: false,
      error: "rate_limited",
      retryAt: "2026-11-25T00:00:00.000Z",
    });
  });

  it("known limit, by design for now: questions answered today that change and are re-queued by a second pass the same day no longer count (seven in all)", async () => {
    await pass("w01-q");
    wired.now = new Date(PASSED.getTime() + DAY);
    for (const n of [0, 1, 2]) expect((await answer(`w01-q#${n}`, correct(n))).ok).toBe(true);
    // A deploy changes questions 0 and 1; a second pass the same day re-queues every changed
    // question as new: enqueue's update sets last_reviewed_at to null.
    wired.edited = [0, 1];
    await pass("w01-q");
    expect(await row(a, "w01-q#0")).toMatchObject({ lastReviewedAt: null, repetitions: 0 });
    expect(await row(a, "w01-q#2")).toMatchObject({ lastReviewedAt: wired.now });
    expect((await due()).answeredToday).toBe(1);
    for (const n of [3, 4, 5, 6]) {
      expect((await answer(`w01-q#${n}`, correct(n))).ok, String(n)).toBe(true);
    }
    expect(await answer("w01-q#7", correct(7))).toMatchObject({
      ok: false,
      error: "rate_limited",
    });
    // Removal when met cannot lower the count the same day: a question answered today is
    // not due again before tomorrow, so it is not met. Here question 2 changes too, and is
    // neither offered nor removed today.
    wired.edited = [0, 1, 2];
    await due();
    expect(await row(a, "w01-q#2")).toMatchObject({ lastReviewedAt: wired.now });
    expect(await answer("w01-q#2", correct(2))).toEqual({ ok: false, error: "not_found" });
    expect(await row(a, "w01-q#2")).not.toBeNull();
  });

  it("no answer holds a fingerprint; an accepted answer only in an answer to a held, due question", async () => {
    responses.length = 0; // this test makes its own, so it passes when run alone
    await pass("w01-q");
    expect((await answer("w01-q#0", 0)).ok).toBe(false); // not due yet
    wired.now = new Date(PASSED.getTime() + DAY);
    expect((await answer("w01-q#0", 0, b)).ok).toBe(false); // not held
    for (const n of [0, 1, 2, 3, 4])
      expect((await answer(`w01-q#${n}`, n === 0 ? 1 : correct(n))).ok).toBe(true);
    expect((await answer("w01-q#0", 0)).ok).toBe(false); // answered already
    expect((await answer("w01-q#5", 1)).ok).toBe(false); // the sixth
    expect((await answer("w01-q#6", 1)).ok).toBe(false); // the wrong kind of answer
    wired.edited = [7];
    expect((await answer("w01-q#7", correct(7))).ok).toBe(false); // changed
    expect(responses).toHaveLength(11);
    expect(responses.filter((text) => text.startsWith('{"ok":true'))).toHaveLength(5);
    for (const text of responses) {
      expect(text).not.toMatch(/fingerprint|itemHash|contentHash/);
      if (text.startsWith('{"ok":true')) continue;
      expect(text, text).not.toMatch(/correct|explanation|accepted|alpha|beta|gamma|delta/);
    }
  });
});
