import { beforeEach, describe, expect, it, vi } from "vitest";

// Plan item V1: answerReview as application code reaches it, over the real guard, the real
// access layer and grader, SM-2, the real fingerprint reader and the real repositories.
// Only the edges are stand-ins: the request's headers, the session, the database client,
// the compiled content and Sentry. What a real database adds is in
// src/server/review-actions.db.test.ts. Security's conditions are on issue #44.
const ORIGIN = "https://app.example.test";
const COURSE = "w01-a";
const NOW = new Date("2026-11-24T09:00:30.000Z");
const DAY = 86_400_000;

type Row = {
  questionRef: string;
  itemHash: string;
  dueAt: Date;
  intervalDays: number;
  ease: number;
  repetitions: number;
  lastReviewedAt: Date | null;
};

const wired = vi.hoisted(() => ({
  headers: {} as Record<string, string>,
  session: { user: { id: "u1" } } as { user?: { id?: string } } | null,
  tracks: ["frontier"],
  hits: 1,
  /** The learner's row as `get` reads it, and as the transaction reads it under the lock. */
  row: null as Row | null,
  txRow: undefined as Row | null | undefined,
  /** Answers stored this UTC day. */
  today: 0,
  /** What is due after the answer, for `done`. */
  dueAfter: [] as Row[],
  /** How many rows the transaction's update finds: one, unless a test says otherwise. */
  updated: 1,
  transactionFails: null as Error | null,
  updates: [] as Record<string, unknown>[],
  deletes: [] as Record<string, unknown>[],
  sql: [] as { text: string; values: unknown[] }[],
  captured: [] as { error: unknown; hint: unknown }[],
  getQuiz: [] as string[],
  reads: 0,
  /** FEATURE_FLAGS, and the courses whose quiz was passed (plan item T1). */
  flags: [] as string[],
  passed: ["w01-a"],
}));

vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => wired.headers[name.toLowerCase()] ?? null }),
}));
vi.mock("@/server/auth", () => ({ auth: async () => wired.session }));
vi.mock("@/server/env", () => ({
  getEnv: () => ({
    APP_ORIGIN: "https://app.example.test",
    TEST_NOW: new Date("2026-11-24T09:00:30.000Z"),
    FEATURE_FLAGS: wired.flags,
  }),
}));
vi.mock("@sentry/nextjs", () => ({
  captureException: (error: unknown, hint: unknown) => void wired.captured.push({ error, hint }),
}));
vi.mock("@/server/db", () => {
  const raw = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    wired.sql.push({ text, values });
    if (text.includes('"rate_limits"')) return [{ count: wired.hits }];
    if (text.includes('"users"')) return [{ id: "u1" }];
    if (text.includes("INSERT INTO")) return [{ passed: true, added: 0 }];
    return [];
  };
  type Args = { where: Record<string, unknown>; data?: Record<string, unknown> };
  const reviewItem = (inTransaction: boolean) => ({
    findUnique: async () => {
      wired.reads += 1;
      return inTransaction && wired.txRow !== undefined ? wired.txRow : wired.row;
    },
    findMany: async ({ where }: Args) => {
      wired.reads += 1;
      // `due` asks for due rows; `courseIds` for every row's reference.
      if ("dueAt" in where) return wired.dueAfter;
      return [{ questionRef: `${COURSE}#0` }];
    },
    // Today's answers: those before the test, and each one this test stored.
    count: async () => wired.today + wired.updates.length,
    updateMany: async (args: Args) => {
      wired.updates.push(args);
      return { count: wired.updated };
    },
    deleteMany: async (args: Args) => {
      wired.deletes.push(args);
      return { count: 1 };
    },
  });
  const tx = { $queryRaw: raw, reviewItem: reviewItem(true) };
  return {
    db: {
      user: { findUnique: async () => ({ role: "learner" }) },
      enrollment: { findMany: async () => wired.tracks.map((trackId) => ({ trackId })) },
      rateLimit: { deleteMany: async () => ({ count: 0 }) },
      quizAttempt: {
        findMany: async () => wired.passed.map((courseId) => ({ courseId })),
      },
      reviewItem: reviewItem(false),
      $queryRaw: raw,
      $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => {
        if (wired.transactionFails) throw wired.transactionFails;
        return fn(tx);
      },
    },
  };
});
vi.mock("@/server/content", () => {
  // Six choice items (correct 0, 1, 2, 3, 0, 1) and four output items.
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
      answers: [`accepted "answer" ${n}`, `alternative-answer-${n}`],
      explanation: `explanation-${n}`,
    })),
  ];
  const itemHashes = items.map((_, n) => `fingerprint-value-${n}`);
  const has = (id: string) => ["w01-a", "w02-b"].includes(id);
  return {
    content: () => ({
      getCourse: (_locale: string, id: string) => (has(id) ? { id } : null),
      getScreens: () => null,
      getScreen: () => null,
      getPractice: () => null,
      getQuiz: (locale: string, id: string) => {
        wired.getQuiz.push(`${locale} ${id}`);
        return has(id) ? { locale, sourceLocale: "en", items, itemHashes } : null;
      },
      // In "chain", w01-a follows w02-b: locked while w02-b is not passed (plan item T1).
      getTrack: (id: string) =>
        id === "frontier"
          ? { phases: [{ courses: ["w01-a"] }] }
          : id === "chain"
            ? { phases: [{ courses: ["w02-b"] }, { courses: ["w01-a"] }] }
            : null,
    }),
  };
});

import * as actions from "@/server/actions/review";
import { answerReview } from "@/server/actions/review";
import { userTag } from "@/server/user-tag";

const held = (index: number, change: Partial<Row> = {}): Row => ({
  questionRef: `${COURSE}#${index}`,
  itemHash: `fingerprint-value-${index}`,
  dueAt: new Date(NOW.getTime() - DAY),
  intervalDays: 0,
  ease: 2.5,
  repetitions: 0,
  lastReviewedAt: null,
  ...change,
});
/** The review page's user tag for u1, the session's user (plan item RV1, issue #166). */
const ME = userTag("u1");
// In Russian, so that grading shows as a read of the Russian quiz: the fingerprint reader
// reads only the English one.
const answer = (index: number, given: unknown, extra: object = {}, course = COURSE) =>
  answerReview({ ref: `${course}#${index}`, locale: "ru", answer: given, user: ME, ...extra });
const graded = () => wired.getQuiz.filter((call) => !call.startsWith("en "));
/** What a response must never hold. */
const FINGERPRINTS = /fingerprint-value|itemHash|contentHash/;
const lockTimeout = () =>
  Object.assign(
    new Error(
      'Raw query failed. Code: `55P03`. Message: `canceling statement due to lock timeout`: values ["u1","w01-a#6","learner-typed-secret"] fingerprint-value-6',
    ),
    { name: "PrismaClientKnownRequestError", code: "P2010", clientVersion: "7.10.1" },
  );

beforeEach(() => {
  Object.assign(wired, {
    headers: { origin: ORIGIN },
    session: { user: { id: "u1" } },
    tracks: ["frontier"],
    hits: 1,
    row: held(2),
    txRow: undefined,
    today: 0,
    dueAfter: [],
    updated: 1,
    transactionFails: null,
    updates: [],
    deletes: [],
    sql: [],
    captured: [],
    getQuiz: [],
    reads: 0,
    flags: [],
    passed: ["w01-a"],
  });
});

describe("answerReview (server action)", () => {
  it("the file exports the one action and nothing else", () => {
    expect(Object.keys(actions)).toEqual(["answerReview"]);
  });

  it("a right answer: graded on the server, rescheduled by SM-2 from the server's clock, answered with the verdict, the right answer and the explanation", async () => {
    const result = await answer(2, 2);
    expect(result).toEqual({
      ok: true,
      data: { correct: true, correctAnswer: 2, explanation: "explanation-2", done: true },
    });
    expect(JSON.stringify(result)).not.toMatch(FINGERPRINTS);
    // N11: right is quality 4; a new question's first interval is one day.
    expect(wired.updates).toEqual([
      {
        where: {
          userId: "u1",
          questionRef: `${COURSE}#2`,
          itemHash: "fingerprint-value-2",
          dueAt: { lte: NOW },
        },
        data: {
          dueAt: new Date(NOW.getTime() + DAY),
          intervalDays: 1,
          ease: 2.5,
          repetitions: 1,
          lastReviewedAt: NOW,
        },
      },
    ]);
    // The learner's row and the question's row are locked before the read.
    const locks = wired.sql.filter(({ text }) => /FOR (NO KEY )?UPDATE/.test(text));
    expect(locks.map(({ values }) => values)).toEqual([["u1"], ["u1", `${COURSE}#2`]]);
  });

  it("a wrong answer: the right answer and the explanation are shown (the quiz was passed); a lapse, due a day later with a lower ease", async () => {
    wired.row = held(7, { intervalDays: 6, repetitions: 2 });
    const result = await answer(7, "something else");
    expect(result).toEqual({
      ok: true,
      data: {
        correct: false,
        correctAnswer: 'accepted "answer" 7',
        explanation: "explanation-7",
        done: true,
      },
    });
    expect(wired.updates[0]!.data).toEqual({
      dueAt: new Date(NOW.getTime() + DAY),
      intervalDays: 1,
      ease: 2.18,
      repetitions: 0,
      lastReviewedAt: NOW,
    });
  });

  it("the quiz's normaliser: spaces, line endings and curly quotes as the quiz accepts them", async () => {
    wired.row = held(7);
    const result = await answer(7, "  accepted  “answer” 7 \r\n");
    expect(result).toMatchObject({ ok: true, data: { correct: true } });
    wired.row = held(8);
    expect(await answer(8, "alternative-answer-8")).toMatchObject({
      ok: true,
      data: { correct: true, correctAnswer: 'accepted "answer" 8' },
    });
    // No answer is a wrong answer.
    wired.row = held(9);
    expect(await answer(9, null)).toMatchObject({ ok: true, data: { correct: false } });
  });

  it("condition 1: a reference this learner does not hold, or holds and is not due yet, is not_found with no question content, nothing graded or written", async () => {
    for (const row of [null, held(2, { dueAt: new Date(NOW.getTime() + 1) })]) {
      wired.row = row;
      const result = await answer(2, 2);
      expect(result).toEqual({ ok: false, error: "not_found" });
    }
    expect(graded()).toEqual([]);
    expect(wired.updates).toEqual([]);
    expect(wired.deletes).toEqual([]);
    // Due at exactly the server's time, or a second before: answered.
    for (const dueAt of [NOW, new Date(NOW.getTime() - 1000)]) {
      wired.row = held(2, { dueAt });
      expect((await answer(2, 2)).ok, dueAt.toISOString()).toBe(true);
    }
  });

  it("a question that changed since it was queued is removed when met, and not_found; nothing graded", async () => {
    wired.row = held(3, { itemHash: "an-older-fingerprint" });
    expect(await answer(3, 3)).toEqual({ ok: false, error: "not_found" });
    expect(wired.deletes).toEqual([
      {
        where: {
          userId: "u1",
          questionRef: `${COURSE}#3`,
          NOT: { itemHash: "fingerprint-value-3" },
        },
      },
    ]);
    expect(graded()).toEqual([]);
    expect(wired.updates).toEqual([]);
  });

  it("a course the learner may not open, or that is gone, is not_found before the queue is read", async () => {
    for (const course of ["w02-b", "w09-gone"]) {
      expect(await answer(0, 0, {}, course), course).toEqual({ ok: false, error: "not_found" });
    }
    expect(wired.reads).toBe(0);
    expect(wired.updates).toEqual([]);
  });

  it("a double submit: the answer that finds the row already answered under the lock is not_found, and nothing is written", async () => {
    wired.txRow = held(2, { dueAt: new Date(NOW.getTime() + DAY), repetitions: 1 });
    expect(await answer(2, 2)).toEqual({ ok: false, error: "not_found" });
    wired.txRow = null;
    expect(await answer(2, 2)).toEqual({ ok: false, error: "not_found" });
    expect(wired.updates).toEqual([]);
  });

  it("the update finds no row (answered meanwhile, past the checks before it): not_found, with nothing graded in the answer", async () => {
    wired.updated = 0;
    const result = await answer(2, 2);
    expect(result).toEqual({ ok: false, error: "not_found" });
    expect(JSON.stringify(result)).not.toMatch(/correct|explanation|accepted|done/);
    expect(wired.updates).toHaveLength(1); // the write was tried, and found nothing
  });

  it("assumption N9: the sixth answer of a UTC day is refused until 00:00 UTC the next day, with nothing graded in the answer and nothing written", async () => {
    wired.today = 5;
    const result = await answer(2, 2);
    expect(result).toEqual({
      ok: false,
      error: "rate_limited",
      retryAt: "2026-11-25T00:00:00.000Z",
    });
    expect(JSON.stringify(result)).not.toMatch(/correct|explanation/);
    expect(wired.updates).toEqual([]);
    // Graded before the transaction, but nothing of it reaches the answer.
    expect(graded()).toEqual(["ru w01-a"]);
  });

  it("`done`: false while another question is offered today, true when none is or the day's five are answered", async () => {
    wired.dueAfter = [held(4)];
    expect(await answer(2, 2)).toMatchObject({ ok: true, data: { done: false } });
    Object.assign(wired, { today: 4, updates: [] }); // this answer is the fifth
    expect(await answer(2, 2)).toMatchObject({ ok: true, data: { done: true } });
    Object.assign(wired, { today: 0, updates: [] });
    wired.dueAfter = [held(4, { itemHash: "changed" })];
    expect(await answer(2, 2)).toMatchObject({ ok: true, data: { done: true } });
  });

  it("the flood limit (120 an hour) and the strict schema run before anything is read", async () => {
    wired.hits = 121;
    expect(await answer(2, 2)).toEqual({
      ok: false,
      error: "rate_limited",
      retryAt: "2026-11-24T10:00:00.000Z",
    });
    const hits = wired.sql.filter(({ text }) => text.includes('"rate_limits"'));
    expect(hits[0]!.values).toEqual(
      expect.arrayContaining(["u1", "answerReview", new Date("2026-11-24T09:00:00.000Z")]),
    );
    wired.hits = 120;
    for (const extra of [
      { correct: true },
      { reviewedAt: "2030-01-01T00:00:00Z" },
      { dueAt: "2030-01-01T00:00:00Z" },
      { itemHash: "fingerprint-value-2" },
      { userId: "u2" },
    ]) {
      expect(await answer(2, 2, extra), JSON.stringify(extra)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    for (const ref of [`${COURSE}#10`, `${COURSE}`, "W01-a#1", `${COURSE}#1 `]) {
      expect(await answerReview({ ref, locale: "en", answer: 0, user: ME }), ref).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(await answer(2, 4)).toEqual({ ok: false, error: "invalid" });
    expect(wired.reads).toBe(0);
    expect(wired.updates).toEqual([]);
  });

  it("an answer of the wrong kind for its question is invalid, and nothing is written", async () => {
    expect(await answer(2, "gamma")).toEqual({ ok: false, error: "invalid" });
    wired.row = held(7);
    expect(await answer(7, 1)).toEqual({ ok: false, error: "invalid" });
    expect(wired.updates).toEqual([]);
  });

  it("signed out and a foreign or missing Origin are refused first", async () => {
    wired.session = null;
    expect(await answer(2, 2)).toEqual({ ok: false, error: "signed_out" });
    wired.session = { user: { id: "u1" } };
    wired.headers = { origin: "https://evil.example.test" };
    expect(await answer(2, 2)).toEqual({ ok: false, error: "forbidden_origin" });
    wired.headers = {};
    expect(await answer(2, 2)).toEqual({ ok: false, error: "forbidden_origin" });
    expect(wired.reads).toBe(0);
  });

  it("grades in the learner's locale; the fingerprints are always the English build's", async () => {
    for (const locale of ["en", "uz"]) {
      const result = await answerReview({ ref: `${COURSE}#2`, locale, answer: 2, user: ME });
      expect(result.ok, locale).toBe(true);
    }
    expect(graded()).toEqual(["uz w01-a"]);
    expect(wired.getQuiz).toContain("en w01-a");
  });

  it("a lock timeout is answered `failed` and reported without the answer, the fingerprint or the message", async () => {
    wired.row = held(6);
    wired.transactionFails = lockTimeout();
    expect(await answer(6, "learner-typed-secret")).toEqual({ ok: false, error: "failed" });
    expect(wired.captured).toHaveLength(1);
    const { error, hint } = wired.captured[0]!;
    const sent = error as Error & { code?: string };
    expect(sent.code).toBe("P2010");
    expect(`${sent.message}\n${sent.stack}\n${JSON.stringify(hint)}`).not.toMatch(
      /learner-typed-secret|fingerprint-value|accepted|lock timeout|w01-a/,
    );
    expect(hint).toEqual({ tags: { action: "answerReview" } });
  });
});

describe("answerReview and the page's user tag (plan item RV1; security's ruling of 2026-12-13, P3; issue #166)", () => {
  const floodHits = () => wired.sql.filter(({ text }) => text.includes('"rate_limits"'));

  it("an answer without the tag, or with one of another form, is invalid before the flood limit and any read", async () => {
    for (const user of [undefined, null, "", ME.slice(1), `${ME}x`, 16]) {
      expect(await answer(2, 2, { user }), String(user)).toEqual({ ok: false, error: "invalid" });
    }
    expect(await answerReview({ ref: `${COURSE}#2`, locale: "ru", answer: 2 })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(floodHits()).toEqual([]);
    expect(wired.reads).toBe(0);
    expect(graded()).toEqual([]);
    expect(wired.updates).toEqual([]);
  });

  it("a page rendered for another user is refused `other_user` before the flood limit, the access check, any read, the grading and the write", async () => {
    for (const user of [userTag("u2"), "A".repeat(16)]) {
      expect(await answer(2, 2, { user }), user).toEqual({ ok: false, error: "other_user" });
    }
    // Signed in as u2, u1's page is the other user's.
    wired.session = { user: { id: "u2" } };
    expect(await answer(2, 2)).toEqual({ ok: false, error: "other_user" });
    expect(floodHits()).toEqual([]);
    expect(wired.reads).toBe(0);
    expect(wired.getQuiz).toEqual([]);
    expect(wired.updates).toEqual([]);
    expect(wired.deletes).toEqual([]);
    expect(wired.captured).toEqual([]);
    // Signed out, the session is asked first.
    wired.session = null;
    expect(await answer(2, 2, { user: userTag("u2") })).toEqual({
      ok: false,
      error: "signed_out",
    });
  });

  it("the session's own tag grades and reschedules as before; no answer holds a tag", async () => {
    const answers = [await answer(2, 2), await answer(2, 2, { user: userTag("u2") })];
    expect(answers.map((result) => result.ok)).toEqual([true, false]);
    expect(wired.updates).toHaveLength(1);
    for (const result of answers) {
      const text = JSON.stringify(result);
      expect(text).not.toContain(ME);
      expect(text).not.toContain(userTag("u2"));
      expect(text).not.toMatch(/"user"/);
    }
  });
});

describe("answerReview and the course lock (plan item T1, decision 0011 Q17)", () => {
  it("review is never locked: a due question of a locked course is answered and rescheduled", async () => {
    wired.flags = ["course-locks"];
    wired.tracks = ["chain"];
    wired.passed = [];
    const result = await answer(2, 2);
    expect(result).toMatchObject({ ok: true, data: { correct: true } });
    expect(wired.updates).toHaveLength(1);
  });
});
