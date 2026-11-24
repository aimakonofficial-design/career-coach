import { beforeEach, describe, expect, it, vi } from "vitest";

// Plan item QZ1: submitQuiz as application code reaches it, over the real guard, the real
// access layer and grader, the real fingerprint reader and the real repositories. Only the
// edges are stand-ins: the request's headers, the session, the database client, the
// compiled content and Sentry. What a real database adds is in
// src/server/quiz-actions.db.test.ts. Security's conditions are on issue #44.
const ORIGIN = "https://app.example.test";
const COURSE = "w01-a";
const NOW = new Date("2026-11-23T09:00:30.000Z");
const DAY = 86_400_000;

const wired = vi.hoisted(() => ({
  headers: {} as Record<string, string>,
  session: { user: { id: "u1" } } as { user?: { id?: string } } | null,
  tracks: ["frontier"],
  hits: 1,
  /** The learner's attempts of the last hour, newest first, as the count reads them. */
  recent: [] as { courseId: string; takenAt: Date }[],
  /** What the attempt transaction throws, and what the enqueue statement throws. */
  transactionFails: null as Error | null,
  enqueueFails: null as Error | null,
  transactions: 0,
  created: [] as Record<string, unknown>[],
  sql: [] as { text: string; values: unknown[] }[],
  captured: [] as { error: unknown; hint: unknown }[],
  getQuiz: [] as string[],
  /** FEATURE_FLAGS, and how often the passes were read for a lock (plan item T1). */
  flags: [] as string[],
  passReads: 0,
}));

vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => wired.headers[name.toLowerCase()] ?? null }),
}));
vi.mock("@/server/auth", () => ({ auth: async () => wired.session }));
vi.mock("@/server/env", () => ({
  getEnv: () => ({
    APP_ORIGIN: "https://app.example.test",
    TEST_NOW: new Date("2026-11-23T09:00:30.000Z"),
    FEATURE_FLAGS: wired.flags,
  }),
}));
vi.mock("@sentry/nextjs", () => ({
  captureException: (error: unknown, hint: unknown) => void wired.captured.push({ error, hint }),
}));
vi.mock("@/server/db", () => {
  const record = (strings: TemplateStringsArray, values: unknown[]) => {
    const text = strings.join("?");
    wired.sql.push({ text, values });
    return text;
  };
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = record(strings, values);
      return text.includes('"users"') ? [{ id: "u1" }] : [];
    },
    quizAttempt: {
      findMany: async () => wired.recent,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        wired.created.push(data);
        return {};
      },
    },
  };
  return {
    db: {
      user: { findUnique: async () => ({ role: "learner" }) },
      enrollment: { findMany: async () => wired.tracks.map((trackId) => ({ trackId })) },
      rateLimit: { deleteMany: async () => ({ count: 0 }) },
      quizAttempt: {
        findMany: async () => {
          wired.passReads += 1;
          return [];
        },
      },
      $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => {
        wired.transactions += 1;
        if (wired.transactionFails) throw wired.transactionFails;
        return fn(tx);
      },
      $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = record(strings, values);
        if (text.includes('"rate_limits"')) return [{ count: wired.hits }];
        if (text.includes('"review_items"')) {
          if (wired.enqueueFails) throw wired.enqueueFails;
          return [{ passed: true, added: 10 }];
        }
        return [];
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
      answers: [`accepted-answer-${n}`, `alternative-answer-${n}`],
      explanation: `explanation-${n}`,
    })),
  ];
  const itemHashes = items.map((_, n) => `fingerprint-value-${n}`);
  // w01-a has the quiz; w02-b has one but is not the learner's; w03-c has none.
  const has = (id: string) => ["w01-a", "w02-b", "w03-c"].includes(id);
  return {
    content: () => ({
      getCourse: (_locale: string, id: string) => (has(id) ? { id } : null),
      getScreens: () => null,
      getScreen: () => null,
      getPractice: () => null,
      getQuiz: (locale: string, id: string) => {
        wired.getQuiz.push(`${locale} ${id}`);
        return id === "w01-a" || id === "w02-b"
          ? { locale, sourceLocale: "en", items, itemHashes }
          : null;
      },
      // In "chain", w02-b follows w01-a: locked while w01-a is not passed (plan item T1).
      getTrack: (id: string) =>
        id === "frontier"
          ? { phases: [{ courses: ["w01-a", "w03-c"] }] }
          : id === "chain"
            ? { phases: [{ courses: ["w01-a", "w02-b"] }] }
            : null,
    }),
  };
});

import { submitQuiz } from "@/server/actions/quiz";
import * as actions from "@/server/actions/quiz";

const CORRECT = [0, 1, 2, 3, 0, 1];
const right = [...CORRECT, ...[6, 7, 8, 9].map((n) => `accepted-answer-${n}`)];
/** Six right: the last four output answers wrong. */
const sixRight = [...CORRECT, "x", "y", null, "z"];
const submit = (answers: unknown[], extra: object = {}, courseId = COURSE) =>
  submitQuiz({ courseId, locale: "en", answers, ...extra });
const attemptsTouched = () => wired.transactions + wired.created.length;
const enqueues = () => wired.sql.filter(({ text }) => text.includes('"review_items"'));
/** What a response must never hold, besides what a pass reveals by design (plan 7.3). */
const FINGERPRINTS = /fingerprint-value/;
const ANSWERS = /accepted-answer|alternative-answer|accepted|correctIndex/;
const lockTimeout = () =>
  Object.assign(
    new Error(
      'Raw query failed. Code: `55P03`. Message: `canceling statement due to lock timeout`: values ["u1","w01-a",[0,"learner-typed-secret"]] fingerprint-value-3',
    ),
    { name: "PrismaClientKnownRequestError", code: "P2010", clientVersion: "7.10.1" },
  );
const poolTimeout = () =>
  Object.assign(
    new Error("Transaction API error: Unable to start a transaction in the given time."),
    {
      name: "PrismaClientKnownRequestError",
      code: "P2028",
      clientVersion: "7.10.1",
    },
  );

beforeEach(() => {
  Object.assign(wired, {
    headers: { origin: ORIGIN },
    session: { user: { id: "u1" } },
    tracks: ["frontier"],
    hits: 1,
    recent: [],
    transactionFails: null,
    enqueueFails: null,
    transactions: 0,
    created: [],
    sql: [],
    captured: [],
    getQuiz: [],
    flags: [],
    passReads: 0,
  });
});

describe("submitQuiz (server action)", () => {
  it("the file exports the one action and nothing else", () => {
    expect(Object.keys(actions)).toEqual(["submitQuiz"]);
  });

  it("a pass: stored at the server's time with the score it computed, queued for review a day later, answered with every item's verdict, accepted answer and explanation", async () => {
    const answers = [
      ...CORRECT.slice(0, 5),
      3,
      "accepted-answer-6",
      " alternative-answer-7 ",
      null,
      "no",
    ];
    const result = await submit(answers);
    expect(result).toEqual({
      ok: true,
      data: {
        passed: true,
        score: 7,
        passMark: 7,
        items: [
          ...CORRECT.map((correct, n) => ({
            right: n !== 5,
            accepted: correct,
            explanation: `explanation-${n}`,
          })),
          ...[6, 7, 8, 9].map((n) => ({
            right: n < 8,
            accepted: `accepted-answer-${n}`,
            explanation: `explanation-${n}`,
          })),
        ],
      },
    });
    expect(JSON.stringify(result)).not.toMatch(FINGERPRINTS);
    // Condition 2: the stored time is exactly clock.now(); the review is due a day after it.
    expect(wired.created).toEqual([
      { userId: "u1", courseId: COURSE, answers, score: 7, passed: true, takenAt: NOW },
    ]);
    expect(enqueues()).toHaveLength(1);
    const { values } = enqueues()[0]!;
    expect(values.filter((value) => value instanceof Date)).toEqual([
      new Date(NOW.getTime() + DAY),
    ]);
    expect(values).toContain(COURSE);
    // The enqueue comes after the attempt is stored.
    expect(wired.sql.findIndex(({ text }) => text.includes('"review_items"'))).toBeGreaterThan(
      wired.sql.findIndex(({ text }) => text.includes('"users"')),
    );
  });

  it("a fail: the score, the pass mark, which items were wrong, explanations only for those right; no correct index, accepted answer or fingerprint; nothing queued", async () => {
    const result = await submit(sixRight);
    expect(result).toEqual({
      ok: true,
      data: {
        passed: false,
        score: 6,
        passMark: 7,
        items: [
          ...CORRECT.map((_, n) => ({ right: true, explanation: `explanation-${n}` })),
          { right: false },
          { right: false },
          { right: false },
          { right: false },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toMatch(FINGERPRINTS);
    expect(JSON.stringify(result)).not.toMatch(ANSWERS);
    expect(wired.created).toEqual([
      { userId: "u1", courseId: COURSE, answers: sixRight, score: 6, passed: false, takenAt: NOW },
    ]);
    expect(enqueues()).toEqual([]);
    // A fail with every choice wrong: none of their correct indexes is in the answer.
    const allWrong = await submit([1, 2, 3, 0, 1, 2, null, null, null, null]);
    expect(allWrong).toEqual({
      ok: true,
      data: { passed: false, score: 0, passMark: 7, items: Array(10).fill({ right: false }) },
    });
  });

  it("the attempt limit: when the repository does not store, the answer is rate_limited with retryAt and nothing from grading; nothing is stored or queued", async () => {
    wired.recent = [5, 15, 25, 35, 45].map((m) => ({
      courseId: COURSE,
      takenAt: new Date(NOW.getTime() - m * 60_000),
    }));
    for (const answers of [right, sixRight]) {
      const result = await submit(answers);
      expect(result).toEqual({
        ok: false,
        error: "rate_limited",
        retryAt: new Date(NOW.getTime() - 45 * 60_000 + 3_600_000).toISOString(),
      });
      expect(JSON.stringify(result)).not.toMatch(/score|passed|items|explanation/);
    }
    expect(wired.created).toEqual([]);
    expect(enqueues()).toEqual([]);
  });

  it("the flood limit and the strict schema run before grading: the quiz is not read, nothing is stored", async () => {
    wired.hits = 31;
    expect(await submit(right)).toEqual({
      ok: false,
      error: "rate_limited",
      retryAt: "2026-11-23T09:01:00.000Z",
    });
    wired.hits = 30;
    const forged = [
      { score: 10 },
      { passed: true },
      { at: "2030-01-01T00:00:00Z" },
      { takenAt: "2030-01-01T00:00:00Z" },
      { dueAt: "2026-11-23T09:00:30Z" },
      { itemHashes: ["fingerprint-value-0"] },
    ];
    for (const extra of forged) {
      expect(await submit(right, extra), JSON.stringify(extra)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    for (const answers of [
      [...right, null],
      [],
      [4, ...right.slice(1)],
      ["a\u0000", ...right.slice(1)],
    ]) {
      expect(await submit(answers)).toEqual({ ok: false, error: "invalid" });
    }
    expect(wired.getQuiz).toEqual([]);
    expect(attemptsTouched()).toBe(0);
    // The flood limit's bucket is the action's own, at 30 a minute.
    const hits = wired.sql.filter(({ text }) => text.includes('"rate_limits"'));
    expect(hits[0]!.values).toEqual(expect.arrayContaining(["u1", "submitQuiz"]));
  });

  it("answers that do not fit the quiz are refused before anything is stored: a wrong count, text at a choice, an index at an output item", async () => {
    for (const answers of [
      right.slice(0, 9),
      ["0", ...right.slice(1)],
      [...right.slice(0, 6), 1, ...right.slice(7)],
    ]) {
      expect(await submit(answers), JSON.stringify(answers)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(attemptsTouched()).toBe(0);
    expect(wired.captured).toEqual([]);
  });

  it("refusals before grading: signed out, a foreign Origin, a course that is not theirs or not there, a course without a quiz", async () => {
    wired.session = null;
    expect(await submit(right)).toEqual({ ok: false, error: "signed_out" });
    wired.session = { user: { id: "u1" } };
    wired.headers = { origin: "https://evil.example.test" };
    expect(await submit(right)).toEqual({ ok: false, error: "forbidden_origin" });
    wired.headers = {};
    expect(await submit(right)).toEqual({ ok: false, error: "forbidden_origin" });
    wired.headers = { origin: ORIGIN };
    for (const courseId of ["w02-b", "w99-none", "w03-c"]) {
      expect(await submit(right, {}, courseId), courseId).toEqual({
        ok: false,
        error: "not_found",
      });
    }
    expect(wired.getQuiz).toEqual(["en w03-c"]);
    expect(attemptsTouched()).toBe(0);
  });

  it("grades in the learner's locale; uz is accepted", async () => {
    expect((await submitQuiz({ courseId: COURSE, locale: "ru", answers: right })).ok).toBe(true);
    expect((await submitQuiz({ courseId: COURSE, locale: "uz", answers: right })).ok).toBe(true);
    // Graded on each locale's quiz; the fingerprints are always the English build's.
    expect(wired.getQuiz.filter((call) => !call.startsWith("en "))).toEqual([
      "ru w01-a",
      "uz w01-a",
    ]);
  });

  it("condition 9: a lock timeout or a busy pool is answered `failed`, tried once, and reported without the answers, the fingerprints or the message", async () => {
    for (const fault of [lockTimeout(), poolTimeout()]) {
      wired.transactionFails = fault;
      wired.transactions = 0;
      const result = await submit([
        ...right.slice(0, 6),
        "learner-typed-secret",
        ...right.slice(7),
      ]);
      expect(result).toEqual({ ok: false, error: "failed" });
      expect(wired.transactions).toBe(1);
    }
    expect(wired.captured).toHaveLength(2);
    for (const { error, hint } of wired.captured) {
      const sent = error as Error & { code?: string };
      expect(sent.name).toBe("PrismaClientKnownRequestError");
      expect(["P2010", "P2028"]).toContain(sent.code);
      expect(`${sent.message}\n${sent.stack}\n${JSON.stringify(hint)}`).not.toMatch(
        /learner-typed-secret|fingerprint-value|accepted-answer|lock timeout|w01-a/,
      );
      expect(hint).toEqual({ tags: { action: "submitQuiz" } });
    }
    expect(enqueues()).toEqual([]);
  });

  it("a fault while queueing a pass is answered `failed` and reported scrubbed; the pass stays stored", async () => {
    wired.enqueueFails = lockTimeout();
    expect(await submit(right)).toEqual({ ok: false, error: "failed" });
    expect(wired.created).toHaveLength(1);
    expect(wired.captured).toHaveLength(1);
    const sent = wired.captured[0]!.error as Error;
    expect(`${sent.message}\n${sent.stack}`).not.toMatch(/learner-typed-secret|fingerprint-value/);
  });
});

describe("submitQuiz and the course lock (plan item T1, decision 0011 Q17)", () => {
  it("the quiz of a locked course is taken and graded, and its pass stored and queued: test-out; the lock is not even asked", async () => {
    wired.flags = ["course-locks"];
    wired.tracks = ["chain"];
    const result = await submit(right, {}, "w02-b");
    expect(result).toMatchObject({ ok: true, data: { passed: true, score: 10 } });
    expect(wired.created).toEqual([
      { userId: "u1", courseId: "w02-b", answers: right, score: 10, passed: true, takenAt: NOW },
    ]);
    expect(enqueues()).toHaveLength(1);
    expect(wired.passReads).toBe(0);
  });

  it("the quiz still needs a course the learner may open: the lock flag opens nothing", async () => {
    wired.flags = ["course-locks"];
    wired.tracks = ["frontier"];
    expect(await submit(right, {}, "w02-b")).toEqual({ ok: false, error: "not_found" });
    expect(attemptsTouched()).toBe(0);
  });
});
