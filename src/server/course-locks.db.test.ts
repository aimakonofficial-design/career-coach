import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Plan item T1 against a real Postgres: the real lesson actions, the real code route and
// the real submitQuiz, over the real guard, access layer, lock rule and repositories, with
// the `course-locks` flag on and off. Stand-ins are only what a test cannot have: the
// request's headers, the session, the flags (FEATURE_FLAGS, read through env.ts), the
// compiled content and Sentry. The database is the one `pnpm test:db` allows.
const ORIGIN = "https://app.example.test";

const wired = vi.hoisted(() => ({
  headers: {} as Record<string, string>,
  userId: "" as string | null,
  flags: [] as string[],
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
    getEnv: () => ({
      DATABASE_URL,
      APP_ORIGIN: "https://app.example.test",
      TEST_NOW: new Date("2026-11-24T09:00:00.000Z"),
      FEATURE_FLAGS: wired.flags,
    }),
  };
});
vi.mock("@sentry/nextjs", () => ({
  captureException: (error: unknown) => void wired.captured.push(error),
}));
vi.mock("./content", () => {
  // Three courses in one track, in two phases. Each has lesson 1 to read, lesson 2 with an
  // exercise, and the same ten-question quiz (choice answers 0, output answer "ok").
  const courses = ["w01-l", "w02-l", "w03-l"];
  const has = (id: string) => courses.includes(id);
  const screens = [
    { n: 1, contentHash: null, title: "Read", conceptHtml: "", hook: null, example: null },
    { n: 2, contentHash: "fingerprint-two", title: "Do", conceptHtml: "", hook: null },
  ].map((screen) => ({
    ...screen,
    example: null,
    exercise:
      screen.n === 2
        ? {
            instructionsHtml: [],
            starter: "",
            tests: "assert x",
            testMessages: {},
            runtime: "pyodide",
          }
        : null,
  }));
  const items = [
    ...Array.from({ length: 6 }, (_, n) => ({
      kind: "choice",
      question: `Q${n}?`,
      options: ["a", "b", "c", "d"],
      correctIndex: 0,
      explanation: "e",
    })),
    ...Array.from({ length: 4 }, () => ({
      kind: "output",
      code: "print('ok')",
      answers: ["ok"],
      explanation: "e",
    })),
  ];
  return {
    content: () => ({
      getCourse: (_locale: string, id: string) => (has(id) ? { id } : null),
      getScreens: (locale: string, id: string) =>
        has(id) ? { locale, sourceLocale: "en", screens } : null,
      getScreen: (_locale: string, id: string, n: string | number) => {
        const screen = has(id) ? screens[Number(n) - 1] : undefined;
        return screen ? { screen, total: 2, sourceLocale: "en" } : null;
      },
      getPractice: () => null,
      getQuiz: (locale: string, id: string) =>
        has(id)
          ? { locale, sourceLocale: "en", items, itemHashes: items.map((_, n) => `item-${n}`) }
          : null,
      getTrack: (id: string) =>
        id === "t1-track"
          ? { phases: [{ courses: ["w01-l", "w02-l"] }, { courses: ["w03-l"] }] }
          : null,
    }),
  };
});

import { POST } from "../app/api/courses/[courseId]/lessons/[n]/code/route";
import { recordRun as callRunRoute } from "../../tests/helpers/run-route";
import { markRead } from "./actions/lesson";
import { submitQuiz } from "./actions/quiz";
import { db } from "./db";
import { userTag } from "./user-tag";

/** The lesson page's user tag for whoever is signed in now (issue #166). */
const me = () => userTag(wired.userId ?? "");

/** The run route (part 3a), answered in the shape the `recordRun` action had. */
const recordRun = (input: { courseId: string; n: number } & Record<string, unknown>) =>
  callRunRoute({ user: me(), ...input }, ORIGIN);

describe("the course lock against a real database (plan item T1)", () => {
  const tag = `t1-locks-${crypto.randomUUID()}`;
  let a = "";
  const right = [0, 0, 0, 0, 0, 0, "ok", "ok", "ok", "ok"];
  const wrong = [1, 1, 1, 1, 1, 1, "no", "no", "no", "no"];
  const read = (courseId: string) => {
    wired.headers = { origin: ORIGIN };
    return markRead({ courseId, n: 1, user: me() });
  };
  const quiz = (courseId: string, answers: unknown[]) => {
    wired.headers = { origin: ORIGIN };
    return submitQuiz({ courseId, locale: "en", answers, user: me() });
  };
  const save = async (courseId: string) => {
    wired.headers = { origin: ORIGIN, "content-type": "application/json" };
    const url = `${ORIGIN}/api/courses/${courseId}/lessons/2/code`;
    const body = JSON.stringify({ code: "x = 1\n", baseVersion: 0, user: me() });
    const response = await POST(
      new Request(url, { method: "POST", headers: wired.headers, body }),
      {
        params: Promise.resolve({ courseId, n: "2" }),
      },
    );
    return response.status;
  };
  const progress = (courseId: string) =>
    db.lessonProgress.count({ where: { userId: a, courseId } });

  beforeAll(async () => {
    expect(
      (await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`)[0]!.name,
    ).toMatch(/_(test|ci)$/);
    a = (await db.user.create({ data: { email: `${tag}-a@example.test` } })).id;
    await db.enrollment.create({ data: { userId: a, trackId: "t1-track" } });
  });
  beforeEach(async () => {
    await db.lessonProgress.deleteMany({ where: { userId: a } });
    await db.quizAttempt.deleteMany({ where: { userId: a } });
    await db.reviewItem.deleteMany({ where: { userId: a } });
    await db.rateLimit.deleteMany({ where: { userId: a } });
    Object.assign(wired, { userId: a, flags: ["course-locks"], captured: [] });
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { startsWith: tag } } });
    await db.$disconnect();
  });

  it("flag on: only the first course opens; the others answer not_found and nothing is written", async () => {
    expect(await read("w01-l")).toEqual({ ok: true, data: { status: "completed" } });
    expect(await read("w02-l")).toEqual({ ok: false, error: "not_found" });
    expect(await read("w03-l")).toEqual({ ok: false, error: "not_found" });
    expect(await save("w02-l")).toBe(404);
    // A passing Run reported for a locked course's exercise (issue #103, owed with FX1).
    for (const courseId of ["w02-l", "w03-l"]) {
      wired.headers = { origin: ORIGIN };
      const run = { courseId, n: 2, passed: true, total: 1, failedCheck: null };
      expect(await recordRun(run), courseId).toEqual({ ok: false, error: "not_found" });
    }
    expect(await progress("w02-l")).toBe(0);
    expect(await progress("w03-l")).toBe(0);
    expect(wired.captured).toEqual([]);
  });

  it("completing every lesson of a course does not open the next: only its quiz does (plan section 7.5)", async () => {
    await read("w01-l");
    wired.headers = { origin: ORIGIN };
    const run = { courseId: "w01-l", n: 2, passed: true, total: 1, failedCheck: null };
    expect(await recordRun(run)).toMatchObject({ ok: true, data: { status: "completed" } });
    expect(await read("w02-l")).toEqual({ ok: false, error: "not_found" });
    // A failed quiz opens nothing either.
    expect(await quiz("w01-l", wrong)).toMatchObject({ ok: true, data: { passed: false } });
    expect(await read("w02-l")).toEqual({ ok: false, error: "not_found" });
    expect(await quiz("w01-l", right)).toMatchObject({ ok: true, data: { passed: true } });
    expect(await read("w02-l")).toEqual({ ok: true, data: { status: "completed" } });
    expect(await save("w02-l")).toBe(200);
    // The next phase's first course follows the last of the one before.
    expect(await read("w03-l")).toEqual({ ok: false, error: "not_found" });
  });

  it("test-out: the quiz of a locked course is taken, and its pass opens that course and the next, not the one before", async () => {
    expect(await quiz("w02-l", right)).toMatchObject({ ok: true, data: { passed: true } });
    expect(await read("w02-l")).toEqual({ ok: true, data: { status: "completed" } });
    expect(await read("w03-l")).toEqual({ ok: true, data: { status: "completed" } });
    expect(
      await db.reviewItem.count({ where: { userId: a, questionRef: { startsWith: "w02-l#" } } }),
    ).toBe(10);
  });

  it("flag off: every course of the track opens, as before T1", async () => {
    wired.flags = [];
    for (const id of ["w01-l", "w02-l", "w03-l"]) {
      expect(await read(id), id).toEqual({ ok: true, data: { status: "completed" } });
    }
    expect(await save("w03-l")).toBe(200);
  });
});
