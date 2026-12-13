import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// Plan item A1, first part, against a real Postgres: the progress repositories as the
// guard hands them to a handler. What a mocked client cannot show: that the repositories
// a handler gets are bound to the session's user on real rows, that a repository's refusal
// leaves nothing behind, and what a real database error looks like when it reaches the
// guard's report. The database is the one `pnpm test:db` allows: the address this file
// gives the client has passed `scratchDatabaseUrl`.
const ORIGIN = "https://app.example.test";
const MARKER = "learner-code-marker";

const content = vi.hoisted(() => ({ lesson: "fingerprint-one" }));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("./auth", () => ({ auth: async () => null }));
vi.mock("./course-access", () => ({ courseAccess: async () => null }));
vi.mock("@sentry/nextjs", () => ({ captureException: () => undefined }));
vi.mock("./env", async () => {
  const { scratchDatabaseUrl } = await import("../../tests/helpers/test-database");
  const DATABASE_URL = scratchDatabaseUrl(process.env.DATABASE_URL);
  return { getEnv: () => ({ DATABASE_URL, APP_ORIGIN: "https://app.example.test" }) };
});
// The compiled content: lesson 1 of the course has an exercise, lesson 2 has none.
vi.mock("./fingerprints", () => ({
  contentFingerprints: () => ({
    lesson: (courseId: string, n: number) =>
      courseId === "w01-a" ? [content.lesson, null][n - 1] : undefined,
    practiceTask: (courseId: string, k: number) =>
      courseId === "w01-a" && k === 1 ? "task-fingerprint" : undefined,
    quizItems: (courseId: string) =>
      courseId === "w01-a" ? ["quiz-fingerprint-0", "quiz-fingerprint-1"] : undefined,
  }),
}));

import { db } from "./db";
import { createGuard, type GuardContext } from "./guard";

describe("the progress repositories a handler gets from the guard, against a real database", () => {
  const tag = `a1-guard-${crypto.randomUUID()}`;
  let a = "";
  let b = "";
  let session = "";
  const reported: unknown[] = [];
  const schema = z.object({ code: z.string(), n: z.number().default(1) });
  type Context = GuardContext<z.output<typeof schema>>;
  /** An action made by the real guard, with the session and the report in the test's hands. */
  const action = <T>(handler: (context: Context) => Promise<T>) =>
    createGuard({
      appOrigin: () => ORIGIN,
      headers: async () => new Headers({ origin: ORIGIN }),
      auth: async () => ({ user: { id: session } }),
      db,
      now: () => new Date("2026-11-22T09:00:30.000Z"),
      courseAccess: async () => ({
        getCourse: () => null,
        getScreens: () => null,
        getScreen: () => null,
        getTests: () => null,
        getQuizQuestions: () => null,
        gradeQuiz: () => null,
        gradeReviewItem: () => null,
        doneCourseIds: () => [],
        lockOf: async () => null,
        lessonState: async () => null,
        courseState: async () => null,
        projectState: async () => null,
        lessonsLocale: () => null,
        pathState: async () => ({
          tracks: [],
          target: { kind: "path" },
          because: { kind: "no-enrolment" },
        }),
      }),
      report: (error) => void reported.push(error),
    })(
      { name: "test", schema, limit: { bucket: "a1-guard", max: 1000, windowSeconds: 60 } },
      handler,
    );
  const saveLesson = action(({ repos, input }) =>
    repos.lessonProgress.saveCode("w01-a", input.n, input.code, 0),
  );
  const rows = () => db.lessonProgress.findMany({ where: { userId: { in: [a, b] } } });

  beforeAll(async () => {
    const name = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    expect(name[0]!.name).toMatch(/_(test|ci)$/);
    a = (await db.user.create({ data: { email: `${tag}-a@example.test` } })).id;
    b = (await db.user.create({ data: { email: `${tag}-b@example.test` } })).id;
  });
  beforeEach(async () => {
    await db.lessonProgress.deleteMany({ where: { userId: { in: [a, b] } } });
    await db.practiceCode.deleteMany({ where: { userId: { in: [a, b] } } });
    reported.length = 0;
    session = a;
    content.lesson = "fingerprint-one";
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { startsWith: tag } } });
    await db.$disconnect();
  });

  it("are bound to the session's user: one learner's handler writes and reads that learner's rows only", async () => {
    expect(await saveLesson({ code: "a = 1" })).toEqual({
      ok: true,
      data: { saved: true, version: 1 },
    });
    const read = action(async ({ repos }) => ({
      lesson: await repos.lessonProgress.get("w01-a", 1),
      task: await repos.practiceCode.get("w01-a", 1),
    }));
    const savePractice = action(({ repos, input }) =>
      repos.practiceCode.save("w01-a", 1, input.code, 0),
    );
    session = b;
    expect(await read({ code: "" })).toEqual({ ok: true, data: { lesson: null, task: null } });
    expect(await saveLesson({ code: "b = 1" })).toMatchObject({ ok: true });
    expect(await savePractice({ code: "b = 2" })).toMatchObject({ ok: true });
    session = a;
    expect(await read({ code: "" })).toMatchObject({
      ok: true,
      data: { lesson: { code: "a = 1", codeVersion: 1 }, task: null },
    });
    expect((await rows()).map((row) => [row.userId, row.lastCode]).sort()).toEqual(
      [
        [a, "a = 1"],
        [b, "b = 1"],
      ].sort(),
    );
  });

  it("the fingerprint is stored from the content and never comes back: a handler gets booleans", async () => {
    const pass = action(({ repos }) =>
      repos.lessonProgress.recordRun(
        "w01-a",
        1,
        { passed: true, total: 1, failedCheck: null },
        new Date(),
      ),
    );
    const read = action(({ repos }) => repos.lessonProgress.get("w01-a", 1));
    expect(await pass({ code: "" })).toMatchObject({ ok: true, data: { status: "completed" } });
    expect((await rows())[0]!.contentHash).toBe("fingerprint-one");
    const before = await read({ code: "" });
    expect(before).toMatchObject({ ok: true, data: { needsRecheck: false } });
    content.lesson = "fingerprint-two";
    const after = await read({ code: "" });
    expect(after).toMatchObject({ ok: true, data: { status: "completed", needsRecheck: true } });
    for (const answer of [before, after]) {
      expect(JSON.stringify(answer)).not.toMatch(/fingerprint|contentHash|content_hash/);
    }
  });

  it("a repository's refusal is answered with its outcome, reported to nobody, and writes nothing", async () => {
    const practice = action(({ repos, input }) =>
      repos.practiceCode.save("w01-a", input.n, input.code, 0),
    );
    const read = action(({ repos, input }) =>
      repos.lessonProgress.markRead("w01-a", input.n, new Date()),
    );
    expect(await saveLesson({ code: MARKER, n: 3 })).toEqual({ ok: false, error: "not_found" });
    expect(await saveLesson({ code: MARKER, n: 2 })).toEqual({ ok: false, error: "invalid" });
    expect(await practice({ code: MARKER, n: 2 })).toEqual({ ok: false, error: "not_found" });
    expect(await read({ code: "", n: 1 })).toEqual({ ok: false, error: "invalid" });
    expect(reported).toEqual([]);
    expect(await rows()).toEqual([]);
    expect(await db.practiceCode.count({ where: { userId: a } })).toBe(0);
  });

  it("a real database error is answered `failed` and reported scrubbed: its name and code, and nothing of the code, the fingerprint or the user", async () => {
    // What the actions' validation will stop (item A1's second part), sent here straight
    // to the repository: U+0000, which Postgres cannot store in text, and a code over the
    // column's CHECK. This is what reaches the report if a check is ever lost.
    const bad = [`${MARKER}\u0000 = 1`, `${MARKER} = "${"x".repeat(50_001)}"`];
    for (const code of bad) {
      expect(await saveLesson({ code })).toEqual({ ok: false, error: "failed" });
    }
    expect(reported).toHaveLength(2);
    for (const error of reported as (Error & { code?: string })[]) {
      expect(error).toBeInstanceOf(Error);
      expect(error.name).toMatch(/Prisma|DriverAdapter|DatabaseError/);
      const sent = [
        error.name,
        error.message,
        error.stack,
        JSON.stringify(error),
        String(error.cause),
      ];
      for (const part of sent) {
        expect(part).not.toContain(MARKER);
        expect(part).not.toContain("xxxx");
        expect(part).not.toContain("fingerprint-one");
        expect(part).not.toContain(a);
      }
    }
    expect(await rows()).toEqual([]);
  });

  it("the quiz repositories reach handlers bound to the session's user; a lock timeout from them is answered `failed`, once, and reported without the answers (plan item QZ1, condition 9)", async () => {
    const submit = action(({ repos, input }) =>
      repos.quizAttempts.createIfUnderLimit(
        "w01-a",
        { answers: [input.code, 1], score: 1, passed: false },
        new Date(),
      ),
    );
    const queue = action(({ repos }) => repos.reviewItems.enqueue("w01-a", new Date()));
    expect(await submit({ code: "a's answer" })).toEqual({ ok: true, data: { stored: true } });
    // Nothing is queued without a pass of one's own.
    expect(await queue({ code: "" })).toEqual({ ok: false, error: "invalid" });
    session = b;
    expect(await queue({ code: "" })).toEqual({ ok: false, error: "invalid" });
    expect(await db.quizAttempt.count({ where: { userId: b } })).toBe(0);
    session = a;

    // Another transaction holds the learner's row past the five-second lock timeout.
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
      expect(await submit({ code: MARKER })).toEqual({ ok: false, error: "failed" });
    } finally {
      release();
      await holding;
    }
    expect(reported).toHaveLength(1);
    const error = reported[0] as Error & { code?: string };
    expect(error.name).toMatch(/Prisma|DriverAdapter|DatabaseError/);
    for (const part of [error.message, error.stack, JSON.stringify(error), String(error.cause)]) {
      expect(part).not.toContain(MARKER);
      expect(part).not.toContain("quiz-fingerprint");
      expect(part).not.toContain("lock timeout");
      expect(part).not.toContain(a);
    }
    expect(await db.quizAttempt.count({ where: { userId: a } })).toBe(1);
    await db.quizAttempt.deleteMany({ where: { userId: a } });
  });
});
