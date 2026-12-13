import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Plan item QZ1 against a real Postgres: the real submitQuiz, over the real guard,
// limiter, access layer, grader, fingerprint reader and repositories. Stand-ins are only
// what a test cannot have: the request's headers, the session, the clock (TEST_NOW, which
// env.ts allows only on development and test), the compiled content and Sentry. The
// database is the one `pnpm test:db` allows (its name ends in _test or _ci).
const ORIGIN = "https://app.example.test";
const START = new Date("2026-11-23T12:00:00.000Z");
const MINUTE = 60_000;
const DAY = 86_400_000;

const wired = vi.hoisted(() => ({
  headers: {} as Record<string, string>,
  userId: "" as string | null,
  now: new Date("2026-11-23T12:00:00.000Z"),
  captured: [] as unknown[],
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
  // Every course has the same quiz: six choice items (correct 0, 1, 2, 3, 0, 1), four output.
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
  const courses = ["w01-q", "w02-q", "w03-q", "w04-q", "w05-q"];
  const has = (id: string) => courses.includes(id);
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
      getTrack: (id: string) => (id === "qz1-track" ? { phases: [{ courses }] } : null),
    }),
  };
});

import { confirmQuizUser, submitQuiz } from "./actions/quiz";
import { db } from "./db";
import { userTag } from "./user-tag";

describe("submitQuiz against a real database", () => {
  const tag = `qz1-actions-${crypto.randomUUID()}`;
  const courses = ["w01-q", "w02-q", "w03-q", "w04-q", "w05-q"];
  let a = "";
  let b = "";
  const right = [
    0,
    1,
    2,
    3,
    0,
    1,
    "accepted-answer-6",
    "accepted-answer-7",
    "accepted-answer-8",
    "accepted-answer-9",
  ];
  const sixRight = [0, 1, 2, 3, 0, 1, "no", "no", null, "no"];
  /** Every answer the action gave in this file: the leak search reads them all at the end. */
  const responses: { passed: boolean | null; text: string }[] = [];
  /** As the page sends it: with the tag of the user it was rendered for, the session's unless given. */
  const submit = async (
    answers: unknown[],
    courseId = courses[0]!,
    userId = a,
    user: unknown = userTag(userId),
  ) => {
    wired.userId = userId;
    const result = await submitQuiz({ courseId, locale: "en", answers, user });
    responses.push({
      passed: result.ok ? result.data.passed : null,
      text: JSON.stringify(result),
    });
    return result;
  };
  const at = (minutes: number) => new Date(START.getTime() + minutes * MINUTE);
  const attempts = (userId: string) =>
    db.quizAttempt.findMany({ where: { userId }, orderBy: { takenAt: "asc" } });
  const reviews = (userId: string) =>
    db.reviewItem.findMany({ where: { userId }, orderBy: { questionRef: "asc" } });
  /** On failure: the rows stored and what each submit answered (issue #85). */
  const explain = async (results: unknown[], userId = a) =>
    `${(await attempts(userId)).length} stored; answers: ${JSON.stringify(results)}`;

  beforeAll(async () => {
    expect(
      (await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`)[0]!.name,
    ).toMatch(/_(test|ci)$/);
    a = (await db.user.create({ data: { email: `${tag}-a@example.test` } })).id;
    b = (await db.user.create({ data: { email: `${tag}-b@example.test` } })).id;
    await db.enrollment.createMany({
      data: [
        { userId: a, trackId: "qz1-track" },
        { userId: b, trackId: "qz1-track" },
      ],
    });
  });
  beforeEach(async () => {
    await db.quizAttempt.deleteMany({ where: { userId: { in: [a, b] } } });
    await db.reviewItem.deleteMany({ where: { userId: { in: [a, b] } } });
    await db.rateLimit.deleteMany({ where: { userId: { in: [a, b] } } });
    Object.assign(wired, { headers: { origin: ORIGIN }, userId: a, now: START, captured: [] });
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { startsWith: tag } } });
    await db.$disconnect();
  });

  it("the sixth attempt on a course within the hour is refused with the time of the next, graded nothing and stored nothing; at that time it is taken", async () => {
    for (let i = 0; i < 5; i += 1) {
      wired.now = at(i * 10);
      expect((await submit(sixRight)).ok, String(i)).toBe(true);
    }
    wired.now = at(59);
    expect(await submit(right)).toEqual({
      ok: false,
      error: "rate_limited",
      retryAt: at(60).toISOString(),
    });
    expect(await attempts(a)).toHaveLength(5);
    expect(await reviews(a)).toEqual([]);
    // Another course and another learner are not held back.
    expect((await submit(sixRight, courses[1])).ok).toBe(true);
    expect((await submit(sixRight, courses[0], b)).ok).toBe(true);
    // The rows hold exactly the server's clock at each submit.
    expect((await attempts(a)).map((row) => row.takenAt)).toEqual([0, 10, 20, 30, 40, 59].map(at));
    wired.now = at(60);
    expect(await submit(right)).toMatchObject({ ok: true, data: { passed: true, score: 10 } });
  });

  it("the twenty-first attempt in all within the hour is refused, on a course with none yet; an hour after the first it is taken", async () => {
    for (let i = 0; i < 20; i += 1) {
      wired.now = at(i);
      expect((await submit(sixRight, courses[i % 4])).ok, String(i)).toBe(true);
    }
    wired.now = at(30);
    expect(await submit(right, courses[4])).toEqual({
      ok: false,
      error: "rate_limited",
      retryAt: at(60).toISOString(),
    });
    expect(await attempts(a)).toHaveLength(20);
    expect((await submit(sixRight, courses[4], b)).ok).toBe(true);
    wired.now = at(60);
    expect(await submit(right, courses[4])).toMatchObject({ ok: true, data: { score: 10 } });
  });

  it("six parallel submits on one course store exactly five; the sixth is told when to retry and nothing else", async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => submit(sixRight)));
    const why = await explain(results);
    expect(
      results.filter((result) => result.ok),
      why,
    ).toHaveLength(5);
    expect(
      results.filter((result) => !result.ok),
      why,
    ).toEqual([{ ok: false, error: "rate_limited", retryAt: at(60).toISOString() }]);
    expect(await attempts(a), why).toHaveLength(5);
    expect(wired.captured, why).toEqual([]);
  });

  it("a pass queues the course's ten questions due a day after the server's time; a fail, a refused pass and another learner's pass queue nothing for this learner", async () => {
    expect(await submit(sixRight)).toMatchObject({ ok: true, data: { passed: false } });
    expect(await reviews(a)).toEqual([]);
    wired.now = at(5);
    expect(await submit(right)).toMatchObject({ ok: true, data: { passed: true } });
    const queued = await reviews(a);
    expect(queued.map((row) => row.questionRef)).toEqual(
      Array.from({ length: 10 }, (_, n) => `${courses[0]}#${n}`),
    );
    for (const row of queued) expect(row.dueAt).toEqual(new Date(at(5).getTime() + DAY));
    // The pass is stored as graded, at the server's time.
    const stored = await attempts(a);
    expect(stored.map(({ score, passed, takenAt }) => ({ score, passed, takenAt }))).toEqual([
      { score: 6, passed: false, takenAt: at(0) },
      { score: 10, passed: true, takenAt: at(5) },
    ]);
    expect(stored[1]!.answers).toEqual(right);
    // A later fail on the passed course leaves the queue as it was, and the course done.
    wired.now = at(6);
    expect(await submit(sixRight)).toMatchObject({ ok: true, data: { passed: false } });
    expect(await reviews(a)).toEqual(queued);
    // Another learner's pass queues their own questions only.
    expect((await submit(right, courses[1], b)).ok).toBe(true);
    expect(await reviews(a)).toEqual(queued);
    expect((await reviews(b)).map((row) => row.questionRef)).toEqual(
      Array.from({ length: 10 }, (_, n) => `${courses[1]}#${n}`),
    );
  });

  it("a pass refused by the limit queues nothing", async () => {
    for (let i = 0; i < 5; i += 1) expect((await submit(sixRight)).ok).toBe(true);
    expect(await submit(right)).toMatchObject({ ok: false, error: "rate_limited" });
    expect(await reviews(a)).toEqual([]);
  });

  it("a learner's row held past the lock timeout: the answer is `failed`, nothing is stored or queued, and the report holds no answer", async () => {
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked = () => {};
    const granted = new Promise<void>((resolve) => (locked = resolve));
    const holding = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "users" WHERE "id" = ${a} FOR NO KEY UPDATE`;
        locked();
        await released;
      },
      { timeout: 20_000 },
    );
    await granted;
    try {
      const typed = [...right.slice(0, 6), "learner-typed-secret", ...right.slice(7)];
      expect(await submit(typed)).toEqual({ ok: false, error: "failed" });
    } finally {
      release();
      await holding;
    }
    expect(await attempts(a)).toEqual([]);
    expect(await reviews(a)).toEqual([]);
    expect(wired.captured).toHaveLength(1);
    const sent = wired.captured[0] as Error & { code?: string };
    expect(`${sent.name} ${sent.message}\n${sent.stack}`).not.toMatch(
      /learner-typed-secret|accepted-answer|fingerprint-value|w01-q/,
    );
  });

  it("A's page under B's session (issue #166, security's ruling of 2026-12-13): a pass is refused `other_user`, and B has no attempt row, no review item and no flood-limit count; B's own page stores as before", async () => {
    // A passed once already: A's rows are not B's to add to, nor touched by B's refusals.
    expect(await submit(right, courses[0], a)).toMatchObject({ ok: true, data: { passed: true } });
    const before = { attempts: await attempts(a), reviews: await reviews(a) };
    for (const user of [userTag(a), "A".repeat(16)]) {
      expect(await submit(right, courses[0], b, user), user).toEqual({
        ok: false,
        error: "other_user",
      });
    }
    expect(await attempts(b)).toEqual([]);
    expect(await reviews(b)).toEqual([]);
    expect(await db.rateLimit.count({ where: { userId: b } })).toBe(0);
    expect(await attempts(a)).toEqual(before.attempts);
    expect(await reviews(a)).toEqual(before.reviews);
    expect(wired.captured).toEqual([]);
    // Without the tag, or with one of another form: `invalid`, and nothing either.
    for (const user of [null, "", userTag(b).slice(1)]) {
      expect(await submit(right, courses[0], b, user), String(user)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(await submitQuiz({ courseId: courses[0], locale: "en", answers: right })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await db.rateLimit.count({ where: { userId: b } })).toBe(0);
    expect(await attempts(b)).toEqual([]);
    // B's own page: graded, stored and queued for B, with one flood-limit count.
    expect(await submit(right, courses[0], b)).toMatchObject({ ok: true, data: { passed: true } });
    expect(await attempts(b)).toHaveLength(1);
    expect(await reviews(b)).toHaveLength(10);
    expect(await db.rateLimit.count({ where: { userId: b, bucket: "submitQuiz" } })).toBe(1);
  });

  it("the confirmation answers `same` for the session's own tag and `other_user` for another's, writes nothing but its own flood-limit count, and echoes no tag", async () => {
    wired.userId = b;
    const same = await confirmQuizUser({ courseId: courses[2], user: userTag(b) });
    const other = await confirmQuizUser({ courseId: courses[2], user: userTag(a) });
    expect(same).toEqual({ ok: true, data: { same: true } });
    expect(other).toEqual({ ok: false, error: "other_user" });
    for (const answer of [same, other]) {
      expect(JSON.stringify(answer)).not.toMatch(new RegExp(`${userTag(a)}|${userTag(b)}`));
    }
    expect(await db.rateLimit.findMany({ where: { userId: { in: [a, b] } } })).toMatchObject([
      { userId: b, bucket: "confirmQuizUser", count: 1 },
    ]);
    expect(await attempts(b)).toEqual([]);
    expect(await reviews(b)).toEqual([]);
  });

  it("no answer of this file holds a fingerprint; no answer but a pass holds an accepted answer or a correct index", () => {
    expect(responses.length).toBeGreaterThan(40);
    expect(responses.some((r) => r.passed === false)).toBe(true);
    expect(responses.some((r) => r.passed === null)).toBe(true);
    for (const { passed, text } of responses) {
      expect(text).not.toMatch(/fingerprint|itemHash|contentHash/);
      if (passed === true) continue;
      expect(text, text).not.toMatch(/accepted|correctIndex|alpha|beta|gamma|delta/);
      // A wrong item is `{ right: false }` and nothing more.
      const items = (JSON.parse(text) as { data?: { items?: object[] } }).data?.items ?? [];
      for (const item of items) {
        expect(Object.keys(item).sort()).toEqual(
          "explanation" in item ? ["explanation", "right"] : ["right"],
        );
      }
    }
  });
});
