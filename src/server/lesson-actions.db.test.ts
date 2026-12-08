import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Plan item A1 against a real Postgres: the real actions and the real code route, over
// the real guard, limiter, access layer, fingerprint reader and repositories. Stand-ins
// are only what a test cannot have: the request's headers, the session, the compiled
// content (CI's database job does not build it) and Sentry. The database is the one
// `pnpm test:db` allows (its name ends in _test or _ci), and no other can be reached:
// the address this file gives the client has passed `scratchDatabaseUrl`.
const ORIGIN = "https://app.example.test";
const COURSE = "w01-a";
const MARKER = "learner-code-marker";
const NOW = "2026-11-22T09:00:30.000Z";

const wired = vi.hoisted(() => ({
  headers: {} as Record<string, string>,
  userId: "" as string | null,
  /** Lesson 2's fingerprint in the compiled content: a deploy changes it. */
  fingerprint: "fingerprint-one",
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
      TEST_NOW: new Date("2026-11-22T09:00:30.000Z"),
      FEATURE_FLAGS: [],
    }),
  };
});
vi.mock("@sentry/nextjs", () => ({
  captureException: (error: unknown) => void wired.captured.push(error),
}));
vi.mock("./content", () => {
  // Lesson 1 is read only, lesson 2 has an exercise that runs in the browser.
  const screens = () => [
    {
      n: 1,
      contentHash: null,
      title: "Read",
      conceptHtml: "",
      hook: null,
      example: null,
      exercise: null,
    },
    {
      n: 2,
      contentHash: wired.fingerprint,
      title: "Do",
      conceptHtml: "",
      hook: null,
      example: null,
      exercise: {
        instructionsHtml: [],
        starter: "",
        tests: "assert x",
        testMessages: {},
        runtime: "pyodide",
      },
    },
  ];
  const has = (id: string) => id === "w01-a" || id === "w02-b";
  return {
    content: () => ({
      getCourse: (_locale: string, id: string) => (has(id) ? { id } : null),
      getScreens: (locale: string, id: string) =>
        has(id) ? { locale, sourceLocale: "en", screens: screens() } : null,
      getScreen: (_locale: string, id: string, n: string | number) => {
        const screen = has(id) ? screens()[Number(n) - 1] : undefined;
        return screen ? { screen, total: 2, sourceLocale: "en" } : null;
      },
      getPractice: () => null,
      getTrack: (id: string) => (id === "a1-track" ? { phases: [{ courses: ["w01-a"] }] } : null),
    }),
  };
});

import { POST } from "../app/api/courses/[courseId]/lessons/[n]/code/route";
import { recordRun as callRunRoute } from "../../tests/helpers/run-route";
import { markRead } from "./actions/lesson";
import { userTag } from "./user-tag";

/** The lesson page's user tag for whoever is signed in now (issue #166). */
const me = () => userTag(wired.userId ?? "");
import { db } from "./db";

/** The run route (part 3a), answered in the shape the `recordRun` action had. */
const recordRun = (input: { courseId: string; n: number } & Record<string, unknown>) =>
  callRunRoute(input, ORIGIN);

describe("the lesson actions, the run route and the code route against a real database", () => {
  const tag = `a1-actions-${crypto.randomUUID()}`;
  let a = "";
  let b = "";
  const lesson = (n: number, courseId = COURSE) => ({ courseId, n, user: me() });
  const pass = { passed: true, total: 3, failedCheck: null as number | null };
  const fail = { passed: false, total: 3, failedCheck: 2 as number | null };
  const rows = (userId: string) =>
    db.lessonProgress.findMany({ where: { userId }, orderBy: { screenIndex: "asc" } });
  const row = async (userId: string, n: number) =>
    (await rows(userId)).find((found) => found.screenIndex === n);
  const post = (n: number, body: unknown, courseId = COURSE) => {
    wired.headers = { origin: ORIGIN, "content-type": "application/json" };
    const url = `${ORIGIN}/api/courses/${courseId}/lessons/${n}/code`;
    const sent = JSON.stringify({ user: me(), ...(body as object) });
    const init = { method: "POST", headers: wired.headers, body: sent };
    return POST(new Request(url, init), { params: Promise.resolve({ courseId, n: String(n) }) });
  };
  const answer = async (response: Promise<Response>) => {
    const got = await response;
    return [got.status, await got.json()] as [number, Record<string, unknown>];
  };

  beforeAll(async () => {
    expect(
      (await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`)[0]!.name,
    ).toMatch(/_(test|ci)$/);
    a = (await db.user.create({ data: { email: `${tag}-a@example.test` } })).id;
    b = (await db.user.create({ data: { email: `${tag}-b@example.test` } })).id;
    await db.enrollment.createMany({
      data: [
        { userId: a, trackId: "a1-track" },
        { userId: b, trackId: "a1-track" },
      ],
    });
  });
  beforeEach(async () => {
    await db.lessonProgress.deleteMany({ where: { userId: { in: [a, b] } } });
    await db.rateLimit.deleteMany({ where: { userId: { in: [a, b] } } });
    Object.assign(wired, {
      headers: { origin: ORIGIN },
      userId: a,
      fingerprint: "fingerprint-one",
      captured: [],
    });
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { startsWith: tag } } });
    await db.$disconnect();
  });

  it("markRead, the real action: a foreign Origin and a missing one are refused and write nothing, not even a rate-limit hit", async () => {
    const foreign: Record<string, string>[] = [
      {},
      { origin: "https://evil.example.test" },
      { origin: `${ORIGIN}.evil.example.test` },
    ];
    for (const headers of foreign) {
      wired.headers = headers;
      expect(await markRead(lesson(1))).toEqual({ ok: false, error: "forbidden_origin" });
      expect(await recordRun({ ...lesson(2), ...pass })).toEqual({
        ok: false,
        error: "forbidden_origin",
      });
    }
    expect(await rows(a)).toEqual([]);
    expect(await db.rateLimit.count({ where: { userId: a } })).toBe(0);

    wired.headers = { origin: ORIGIN };
    expect(await markRead(lesson(1))).toEqual({ ok: true, data: { status: "completed" } });
    const stored = await row(a, 1);
    expect(stored).toMatchObject({
      status: "completed",
      contentHash: null,
      attempts: 0,
      lastRun: null,
    });
    expect(stored!.completedAt).toEqual(new Date(NOW));
    expect(await db.rateLimit.count({ where: { userId: a, bucket: "markRead" } })).toBe(1);
  });

  it("recordRun: a fail, then a pass; the time is the server's and the fingerprint is the content's, whatever the request says", async () => {
    expect(await recordRun({ ...lesson(2), ...fail })).toEqual({
      ok: true,
      data: { status: "started", completedAt: null },
    });
    expect(await recordRun({ ...lesson(2), ...pass })).toEqual({
      ok: true,
      data: { status: "completed", completedAt: NOW },
    });
    expect(await row(a, 2)).toMatchObject({
      status: "completed",
      attempts: 2,
      contentHash: "fingerprint-one",
      lastRun: { ...pass, at: NOW },
      lastCode: null,
    });
    for (const extra of [
      { contentHash: "forged" },
      { at: "2020-01-01T00:00:00Z" },
      { code: MARKER },
    ]) {
      expect(await recordRun({ ...lesson(2), ...pass, ...extra })).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect((await row(a, 2))!.attempts).toBe(2);
    // A failed run with no numbered check (the code raised before any) is a valid report.
    expect((await recordRun({ ...lesson(2), passed: false, total: 3, failedCheck: null })).ok).toBe(
      true,
    );
    expect(await row(a, 2)).toMatchObject({ status: "completed", attempts: 3 });
  });

  it("refusals come back as their outcome and leave no row: a lesson of the wrong kind, one that is not there, a course that is not theirs", async () => {
    expect(await markRead(lesson(2))).toEqual({ ok: false, error: "invalid" });
    expect(await recordRun({ ...lesson(1), ...pass })).toEqual({ ok: false, error: "invalid" });
    expect(await markRead(lesson(3))).toEqual({ ok: false, error: "not_found" });
    expect(await markRead(lesson(1, "w02-b"))).toEqual({ ok: false, error: "not_found" });
    expect(await answer(post(1, { code: "x", baseVersion: 0 }))).toEqual([
      400,
      { error: "invalid" },
    ]);
    expect(await answer(post(3, { code: "x", baseVersion: 0 }))).toEqual([
      404,
      { error: "not_found" },
    ]);
    expect(await answer(post(2, { code: "x", baseVersion: 0 }, "w02-b"))).toEqual([
      404,
      { error: "not_found" },
    ]);
    expect(await rows(a)).toEqual([]);
    expect(wired.captured).toEqual([]);
  });

  it("issue #166: a page of learner a, with b's session, writes nothing into b's account; a save from above the row's version is refused (S4)", async () => {
    expect(await answer(post(2, { code: "a = 1", baseVersion: 0 }))).toEqual([200, { version: 1 }]);
    expect(await answer(post(2, { code: "a = 9", baseVersion: 5 }))).toEqual([
      409,
      { error: "conflict", version: 1, code: "a = 1" },
    ]);
    const aTag = me();
    wired.userId = b;
    const refused = [403, { error: "other_user" }];
    expect(await answer(post(2, { code: "a's text", baseVersion: 0, user: aTag }))).toEqual(
      refused,
    );
    expect(await recordRun({ ...lesson(2), ...pass, user: aTag })).toEqual({
      ok: false,
      error: "other_user",
    });
    wired.headers = { origin: ORIGIN };
    expect(await markRead({ ...lesson(1), user: aTag })).toEqual({
      ok: false,
      error: "other_user",
    });
    expect(await rows(b)).toEqual([]);
    expect(await db.rateLimit.count({ where: { userId: b } })).toBe(0);
    expect(await row(a, 2)).toMatchObject({ lastCode: "a = 1", codeVersion: 1 });
  });

  it("the code route: versions rise, a stale save gets the newer code, and each learner has their own row", async () => {
    expect(await answer(post(2, { code: "a = 1", baseVersion: 0 }))).toEqual([200, { version: 1 }]);
    expect(await answer(post(2, { code: "a = 2", baseVersion: 1 }))).toEqual([200, { version: 2 }]);
    expect(await answer(post(2, { code: "a = stale", baseVersion: 1 }))).toEqual([
      409,
      { error: "conflict", version: 2, code: "a = 2" },
    ]);
    wired.userId = b;
    expect(await answer(post(2, { code: "b = 1", baseVersion: 0 }))).toEqual([200, { version: 1 }]);
    expect(await row(a, 2)).toMatchObject({ lastCode: "a = 2", codeVersion: 2, status: "started" });
    expect(await row(b, 2)).toMatchObject({ lastCode: "b = 1", codeVersion: 1 });
    wired.userId = null;
    expect(await answer(post(2, { code: "nobody", baseVersion: 9 }))).toEqual([
      401,
      { error: "signed_out" },
    ]);
  });

  it("the limit on code is the database's own count: 50,000 code points are stored, even as 200,000 bytes; one more, U+0000 and an unpaired surrogate never reach it", async () => {
    const astral = "\u{1F600}".repeat(50_000);
    expect(Buffer.byteLength(astral)).toBe(200_000);
    expect(await answer(post(2, { code: astral, baseVersion: 0 }))).toEqual([200, { version: 1 }]);
    expect((await row(a, 2))!.lastCode).toBe(astral);
    const refused: [string, number, string][] = [
      [`${astral}x`, 413, "too_large"],
      ["x".repeat(50_001), 413, "too_large"],
      [`a\u0000${MARKER}`, 400, "bad_characters"],
      [`a\uD83D${MARKER}`, 400, "bad_characters"],
    ];
    for (const [code, status, error] of refused) {
      expect(await answer(post(2, { code, baseVersion: 1 }))).toEqual([status, { error }]);
    }
    expect(await row(a, 2)).toMatchObject({ lastCode: astral, codeVersion: 1 });
    // Refused by validation, so nothing was thrown and nothing was reported.
    expect(wired.captured).toEqual([]);
  });

  it("a save and a run that arrive together end in the same row whichever is first, and when they race", async () => {
    const save = async () => {
      expect((await post(2, { code: "x = 1", baseVersion: 0 })).status).toBe(200);
    };
    const run = async (report: typeof fail) => {
      expect((await recordRun({ ...lesson(2), ...report })).ok).toBe(true);
    };
    const end = async () => {
      const found = (await row(a, 2))!;
      const {
        lastCode,
        codeVersion,
        status,
        attempts,
        contentHash,
        lastRun,
        completedAt,
        firstRunAt,
      } = found;
      return {
        lastCode,
        codeVersion,
        status,
        attempts,
        contentHash,
        lastRun,
        completedAt,
        firstRunAt,
      };
    };
    const orders: Record<string, (report: typeof fail) => Promise<unknown>> = {
      "save, then run": async (report) => [await save(), await run(report)],
      "run, then save": async (report) => [await run(report), await save()],
      together: (report) => Promise.all([save(), run(report)]),
      "together, run first": (report) => Promise.all([run(report), save()]),
    };
    for (const report of [pass, fail]) {
      const ends: unknown[] = [];
      for (const [name, order] of Object.entries(orders)) {
        for (let round = 0; round < (name.startsWith("together") ? 10 : 1); round += 1) {
          await db.lessonProgress.deleteMany({ where: { userId: a } });
          // Each round is its own minute, as far as the limiter knows.
          await db.rateLimit.deleteMany({ where: { userId: a } });
          await order(report);
          expect(await db.rateLimit.count({ where: { userId: a } }), name).toBe(2);
          ends.push(await end());
        }
      }
      expect(ends[0]).toMatchObject({
        lastCode: "x = 1",
        codeVersion: 1,
        attempts: 1,
        status: report.passed ? "completed" : "started",
        contentHash: "fingerprint-one",
      });
      for (const other of ends) expect(other).toEqual(ends[0]);
    }
    expect(wired.captured).toEqual([]);
  });

  it("on a completed lesson whose exercise has changed, a save and a failed run keep the completion's fingerprint in either order; only a pass stores the new one", async () => {
    await recordRun({ ...lesson(2), ...pass });
    wired.fingerprint = "fingerprint-two";
    await Promise.all([
      post(2, { code: "y = 2", baseVersion: 0 }),
      recordRun({ ...lesson(2), ...fail }),
    ]);
    expect(await row(a, 2)).toMatchObject({
      status: "completed",
      contentHash: "fingerprint-one",
      lastCode: "y = 2",
    });
    await Promise.all([
      recordRun({ ...lesson(2), ...pass }),
      post(2, { code: "y = 3", baseVersion: 1 }),
    ]);
    expect(await row(a, 2)).toMatchObject({
      status: "completed",
      contentHash: "fingerprint-two",
      lastCode: "y = 3",
    });
  });

  it("the limits are counted in the database, per learner and per endpoint: the 31st markRead and the 61st save in a minute are refused", async () => {
    const reads = await Promise.all(Array.from({ length: 31 }, () => markRead(lesson(1))));
    expect(reads.filter((result) => result.ok)).toHaveLength(30);
    expect(reads.filter((result) => !result.ok)).toEqual([
      { ok: false, error: "rate_limited", retryAt: "2026-11-22T09:01:00.000Z" },
    ]);
    // Another endpoint, and another learner, have their own count.
    expect((await recordRun({ ...lesson(2), ...fail })).ok).toBe(true);
    wired.userId = b;
    expect((await markRead(lesson(1))).ok).toBe(true);
    wired.userId = a;
    const saves: number[] = [];
    for (let i = 0; i < 61; i += 1)
      saves.push((await post(2, { code: `v = ${i}`, baseVersion: i })).status);
    expect(saves.filter((status) => status === 200)).toHaveLength(60);
    expect(saves[60]).toBe(429);
    expect((await row(a, 2))!.codeVersion).toBe(60);
  });

  it("a run that did not reach the checks (total null) is recorded like any other fail: attempts, the first run's time, the last run; it never completes a lesson (the architect's ruling of 2026-12-02)", async () => {
    const none = { passed: false, total: null, failedCheck: null };
    expect(await recordRun({ ...lesson(2), ...none })).toEqual({
      ok: true,
      data: { status: "started", completedAt: null },
    });
    expect(await row(a, 2)).toMatchObject({
      status: "started",
      attempts: 1,
      firstRunAt: new Date(NOW),
      completedAt: null,
      lastRun: { ...none, at: NOW },
    });
    // Null, a fail, a pass: three attempts, the first run's time kept.
    await recordRun({ ...lesson(2), ...fail });
    await recordRun({ ...lesson(2), ...pass });
    expect(await row(a, 2)).toMatchObject({ status: "completed", attempts: 3 });
    // After completion, and on a lesson that needs a re-check, a null-total run keeps the
    // status, the completion's time and the stored fingerprint.
    wired.fingerprint = "fingerprint-two";
    expect((await recordRun({ ...lesson(2), ...none })).ok).toBe(true);
    expect(await row(a, 2)).toMatchObject({
      status: "completed",
      completedAt: new Date(NOW),
      contentHash: "fingerprint-one",
      attempts: 4,
      lastRun: { ...none, at: NOW },
    });
    // A pass needs its total: the route refuses one without, and so does the repository.
    expect(await recordRun({ ...lesson(2), passed: true, total: null, failedCheck: null })).toEqual(
      { ok: false, error: "invalid" },
    );
    expect((await row(a, 2))!.attempts).toBe(4);
  });

  it("a null-total report for a lesson with no tests is invalid; a missing lesson and another's course not_found; the 31st report in a minute is refused whatever its total", async () => {
    const none = { passed: false, total: null, failedCheck: null };
    expect(await recordRun({ ...lesson(1), ...none })).toEqual({ ok: false, error: "invalid" });
    expect(await recordRun({ ...lesson(3), ...none })).toEqual({ ok: false, error: "not_found" });
    expect(await recordRun({ ...lesson(2, "w02-b"), ...none })).toEqual({
      ok: false,
      error: "not_found",
    });
    await db.rateLimit.deleteMany({ where: { userId: a } });
    const reports = await Promise.all(
      Array.from({ length: 31 }, (_, i) => recordRun({ ...lesson(2), ...(i % 2 ? fail : none) })),
    );
    expect(reports.filter((result) => result.ok)).toHaveLength(30);
    expect(reports.filter((result) => !result.ok)).toEqual([
      { ok: false, error: "rate_limited", retryAt: "2026-11-22T09:01:00.000Z" },
    ]);
    expect((await row(a, 2))!.attempts).toBe(30);
  });

  it("two reports in parallel are both counted: attempts 2, and a pass among them completes the lesson whichever lands last", async () => {
    for (let round = 0; round < 10; round += 1) {
      await db.lessonProgress.deleteMany({ where: { userId: a } });
      await db.rateLimit.deleteMany({ where: { userId: a } });
      const both = await Promise.all([
        recordRun({ ...lesson(2), ...pass }),
        recordRun({ ...lesson(2), ...fail }),
      ]);
      expect(both.every((result) => result.ok)).toBe(true);
      expect(await row(a, 2)).toMatchObject({
        attempts: 2,
        status: "completed",
        completedAt: new Date(NOW),
      });
    }
    expect(wired.captured).toEqual([]);
  });
});
