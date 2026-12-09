import { beforeEach, describe, expect, it, vi } from "vitest";

// Plan item A1: the two actions and the two routes, as application code reaches them, over
// the real guard, the real access layer, the real fingerprint reader and the real
// repositories. Only the edges are stand-ins: the request's headers, the session, the
// database client, the compiled content and Sentry. What a real database adds is in
// src/server/lesson-actions.db.test.ts.
const ORIGIN = "https://app.example.test";
const COURSE = "w01-a";
const MARKER = "learner-code-marker";

const wired = vi.hoisted(() => ({
  headers: {} as Record<string, string>,
  session: { user: { id: "u1" } } as { user?: { id?: string } } | null,
  role: "learner" as string | null,
  tracks: ["frontier"],
  hits: 1,
  limiterFails: null as Error | null,
  /** What the next statement on lesson_progress answers, or throws. */
  rows: [] as Record<string, unknown>[],
  fails: null as Error | null,
  stored: null as Record<string, unknown> | null,
  sql: [] as { text: string; values: unknown[] }[],
  captured: [] as { error: unknown; hint: unknown }[],
  /** FEATURE_FLAGS, and the courses whose quiz the learner passed (plan item T1). */
  flags: [] as string[],
  passed: [] as string[],
  quizReads: 0,
}));

vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => wired.headers[name.toLowerCase()] ?? null }),
}));
vi.mock("@/server/auth", () => ({ auth: async () => wired.session }));
vi.mock("@/server/env", () => ({
  getEnv: () => ({
    APP_ORIGIN: "https://app.example.test",
    TEST_NOW: new Date("2026-11-22T09:00:30Z"),
    FEATURE_FLAGS: wired.flags,
  }),
}));
vi.mock("@sentry/nextjs", () => ({
  captureException: (error: unknown, hint: unknown) => void wired.captured.push({ error, hint }),
}));
vi.mock("@/server/db", () => ({
  db: {
    user: { findUnique: async () => (wired.role ? { role: wired.role } : null) },
    enrollment: { findMany: async () => wired.tracks.map((trackId) => ({ trackId })) },
    rateLimit: { deleteMany: async () => ({ count: 0 }) },
    lessonProgress: { findUnique: async () => wired.stored },
    quizAttempt: {
      findMany: async () => {
        wired.quizReads += 1;
        return wired.passed.map((courseId) => ({ courseId }));
      },
    },
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join("?");
      wired.sql.push({ text, values });
      if (text.includes('"rate_limits"')) {
        if (wired.limiterFails) throw wired.limiterFails;
        return [{ count: wired.hits }];
      }
      if (wired.fails) throw wired.fails;
      return wired.rows;
    },
  },
}));
vi.mock("@/server/content", () => {
  const exercise = (runtime: string, tests: string | null, locale: string) => ({
    instructionsHtml: [],
    starter: "x = ...",
    tests,
    testMessages: { "1": locale === "ru" ? "икс равен 1" : "x is 1" },
    runtime,
  });
  // Lesson 1 is read only; 2 runs in the browser; 3 is a torch exercise (its tests exist
  // and must never be served); 4 has an exercise whose tests are not written yet.
  const screens = (locale: string) =>
    [
      null,
      exercise("pyodide", "assert x == 1", locale),
      exercise("torch", "assert torch_secret", locale),
      exercise("pyodide", null, locale),
    ].map((ex, index) => ({
      n: index + 1,
      contentHash: ex ? `fingerprint-of-${index + 1}` : null,
      title: `Lesson ${index + 1}`,
      conceptHtml: "<p>c</p>",
      hook: null,
      example: null,
      exercise: ex,
    }));
  const has = (id: string) => id === "w01-a" || id === "w02-b";
  const getScreens = (locale: string, id: string) =>
    has(id) ? { locale, sourceLocale: locale, screens: screens(locale) } : null;
  return {
    content: () => ({
      getCourse: (_locale: string, id: string) => (has(id) ? { id } : null),
      getScreens,
      getScreen: (locale: string, id: string, n: string | number) => {
        const screen = getScreens(locale, id)?.screens[Number(n) - 1];
        return screen ? { screen, total: 4, sourceLocale: locale } : null;
      },
      getPractice: () => null,
      // The learner's track holds w01-a only: w02-b exists and is not theirs. The track
      // "chain" holds both, in two phases, for the lock (plan item T1).
      getTrack: (id: string) =>
        id === "frontier"
          ? { phases: [{ courses: ["w01-a"] }] }
          : id === "chain"
            ? { phases: [{ courses: ["w01-a"] }, { courses: ["w02-b"] }] }
            : null,
    }),
  };
});

import { GET } from "../src/app/api/courses/[courseId]/lessons/[n]/tests/route";
import * as testsRoute from "../src/app/api/courses/[courseId]/lessons/[n]/tests/route";
import { POST } from "../src/app/api/courses/[courseId]/lessons/[n]/code/route";
import * as codeRoute from "../src/app/api/courses/[courseId]/lessons/[n]/code/route";
import { markRead } from "@/server/actions/lesson";
import * as actions from "@/server/actions/lesson";
import * as runRoute from "../src/app/api/courses/[courseId]/lessons/[n]/run/route";
import { recordRun as callRunRoute } from "./helpers/run-route";
import { userTag } from "@/server/user-tag";

/** The lesson page's user tag for the session's user, sent with every write (issue #166). */
const U1 = userTag("u1");

/** The run route (part 3a: `recordRun` is no longer an action), answered as the action was. */
const recordRun = (input: { courseId: string; n: number } & Record<string, unknown>) =>
  callRunRoute(input, ORIGIN);
const BROWSER = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
const POSTED = { origin: ORIGIN, "content-type": "application/json" };
const lesson = (n: number, courseId = COURSE) => ({ courseId, n, user: U1 });
const pass = { passed: true, total: 3, failedCheck: null, user: U1 };
/** Statements sent to lesson_progress (the limiter's are left out). */
const writes = () => wired.sql.filter(({ text }) => text.includes('"lesson_progress"'));
const limiterHits = () => wired.sql.filter(({ text }) => text.includes('"rate_limits"'));
/** A database error as Prisma throws it, with the query's values in its message. */
const databaseError = () =>
  Object.assign(new Error(`Invalid query: ${MARKER} violates check; hash fingerprint-of-2`), {
    name: "PrismaClientKnownRequestError",
    code: "P2010",
    clientVersion: "7.10.1",
  });
const snapshot = async (response: Response) => ({
  status: response.status,
  headers: [...response.headers.entries()].sort(),
  body: await response.text(),
});

beforeEach(() => {
  Object.assign(wired, {
    headers: { origin: ORIGIN },
    session: { user: { id: "u1" } },
    role: "learner",
    tracks: ["frontier"],
    hits: 1,
    limiterFails: null,
    rows: [],
    fails: null,
    stored: null,
    sql: [],
    captured: [],
    flags: [],
    passed: [],
    quizReads: 0,
  });
});

describe("markRead (a server action) and recordRun (the run route)", () => {
  it("the action file exports markRead and nothing else; the run route exports POST only", () => {
    expect(Object.keys(actions).sort()).toEqual(["markRead"]);
    expect(Object.keys(runRoute)).toEqual(["POST"]);
  });

  it("markRead completes a lesson without an exercise, for the session's user, at the server's time", async () => {
    wired.rows = [
      { status: "completed", completed_at: new Date("2026-11-22T09:00:30Z"), content_hash: null },
    ];
    expect(await markRead(lesson(1))).toEqual({ ok: true, data: { status: "completed" } });
    expect(writes()).toHaveLength(1);
    const { values } = writes()[0]!;
    expect(values).toContain("u1");
    expect(values).toContain(COURSE);
    expect(values).toContainEqual(new Date("2026-11-22T09:00:30Z"));
    // A lesson without an exercise has no fingerprint, and none is invented.
    expect(values.filter((value) => /fingerprint/.test(String(value)))).toEqual([]);
  });

  it("a real action and the run route refuse a foreign Origin and a missing one, before the session, the limit or the database", async () => {
    const refused = { ok: false, error: "forbidden_origin" };
    const sent: Record<string, string>[] = [
      {},
      { origin: "https://evil.example.test" },
      { origin: `${ORIGIN}.evil.example.test` },
      { origin: "null" },
      { origin: ORIGIN.toUpperCase() },
      { origin: `${ORIGIN}/` },
      { referer: `${ORIGIN}/en`, host: "app.example.test", "sec-fetch-site": "same-origin" },
    ];
    for (const headers of sent) {
      wired.headers = headers;
      expect(await markRead(lesson(1)), JSON.stringify(headers)).toEqual(refused);
      expect(await recordRun({ ...lesson(2), ...pass })).toEqual(refused);
    }
    expect(wired.sql).toEqual([]);
    wired.headers = { origin: ORIGIN };
    wired.rows = [{ status: "completed", completed_at: new Date(), content_hash: null }];
    expect((await markRead(lesson(1))).ok).toBe(true);
  });

  it("each refusal of markRead: signed out, bad input, the limit, a course that is not theirs, a lesson that is not there, a lesson with an exercise", async () => {
    wired.session = null;
    expect(await markRead(lesson(1))).toEqual({ ok: false, error: "signed_out" });
    wired.session = { user: { id: "u1" } };

    for (const input of [
      lesson(0),
      { courseId: COURSE },
      { ...lesson(1), contentHash: "x" },
      null,
      "1",
    ]) {
      expect(await markRead(input), JSON.stringify(input)).toEqual({ ok: false, error: "invalid" });
    }
    expect(wired.sql).toEqual([]);

    wired.hits = 31;
    expect(await markRead(lesson(1))).toEqual({
      ok: false,
      error: "rate_limited",
      retryAt: "2026-11-22T09:01:00.000Z",
    });
    wired.hits = 1;

    const notFound = { ok: false, error: "not_found" };
    expect(await markRead(lesson(1, "w02-b"))).toEqual(notFound);
    expect(await markRead(lesson(1, "w99-none"))).toEqual(notFound);
    expect(await markRead(lesson(5))).toEqual(notFound);
    wired.tracks = [];
    expect(await markRead(lesson(1))).toEqual(notFound);
    wired.tracks = ["frontier"];

    for (const n of [2, 3, 4])
      expect(await markRead(lesson(n))).toEqual({ ok: false, error: "invalid" });
    expect(writes()).toEqual([]);
    expect(wired.captured).toEqual([]);
  });

  it("each action names its course: for one the user may not open, the answer is the same whether the course or the lesson exists and whatever kind the lesson is, and no repository is reached", async () => {
    const notFound = { ok: false, error: "not_found" };
    // w02-b exists and has the same four lessons; the learner's track does not hold it.
    for (const courseId of ["w02-b", "w99-none"]) {
      for (const n of [1, 2, 3, 4, 5]) {
        expect(await markRead(lesson(n, courseId)), `${courseId} ${n}`).toEqual(notFound);
        expect(await recordRun({ ...lesson(n, courseId), ...pass })).toEqual(notFound);
      }
    }
    expect(writes()).toEqual([]);
    expect(wired.captured).toEqual([]);
    // The id that reaches the repository is the validated one the access check was made on.
    wired.rows = [{ status: "completed", completed_at: new Date(), content_hash: null }];
    await markRead(lesson(1));
    await recordRun({ ...lesson(2), ...pass });
    for (const { values } of writes()) {
      expect(values.filter((value) => typeof value === "string" && /^w\d\d-/.test(value))).toEqual([
        COURSE,
      ]);
    }
  });

  it("recordRun stores the report and the server's time, takes the fingerprint from the content, and answers status and completion only", async () => {
    const completedAt = new Date("2026-11-22T09:00:30Z");
    wired.rows = [
      { status: "completed", completed_at: completedAt, content_hash: "fingerprint-of-2" },
    ];
    const result = await recordRun({ ...lesson(2), ...pass });
    expect(result).toEqual({
      ok: true,
      data: { status: "completed", completedAt: "2026-11-22T09:00:30.000Z" },
    });
    expect(JSON.stringify(result)).not.toMatch(/fingerprint|hash/i);
    const { values } = writes()[0]!;
    expect(values).toContain("fingerprint-of-2");
    // The report is stored without the tag, which is the session's and no part of the run.
    const report = { passed: true, total: 3, failedCheck: null };
    expect(values).toContain(JSON.stringify({ ...report, at: "2026-11-22T09:00:30.000Z" }));

    wired.rows = [{ status: "started", completed_at: null, content_hash: "fingerprint-of-2" }];
    expect(await recordRun({ ...lesson(2), passed: false, total: 3, failedCheck: null })).toEqual({
      ok: true,
      data: { status: "started", completedAt: null },
    });
  });

  it("recordRun's limit is 30 a minute and markRead's is its own bucket", async () => {
    wired.rows = [{ status: "started", completed_at: null, content_hash: null }];
    await recordRun({ ...lesson(2), ...pass, passed: false });
    await markRead(lesson(1));
    expect(limiterHits().map(({ values }) => values.filter((v) => typeof v === "string"))).toEqual([
      expect.arrayContaining(["u1", "recordRun"]),
      expect.arrayContaining(["u1", "markRead"]),
    ]);
    wired.hits = 30;
    expect((await recordRun({ ...lesson(2), ...pass })).ok).toBe(true);
    wired.hits = 31;
    expect(await recordRun({ ...lesson(2), ...pass })).toMatchObject({ error: "rate_limited" });
  });

  it("recordRun is refused for a lesson without tests, a torch exercise, a lesson without an exercise, and a report out of bounds", async () => {
    const invalid = { ok: false, error: "invalid" };
    for (const n of [1, 3, 4])
      expect(await recordRun({ ...lesson(n), ...pass }), String(n)).toEqual(invalid);
    expect(await recordRun({ ...lesson(5), ...pass })).toEqual({ ok: false, error: "not_found" });
    expect(await recordRun({ ...lesson(2, "w02-b"), ...pass })).toEqual({
      ok: false,
      error: "not_found",
    });
    const bad = [
      { ...pass, total: 0 },
      { ...pass, total: 201 },
      { ...pass, failedCheck: 1 },
      { passed: false, total: 3, failedCheck: 4 },
      { ...pass, code: MARKER },
      { ...pass, contentHash: "fingerprint-of-2" },
      { ...pass, at: "2020-01-01T00:00:00Z" },
    ];
    for (const report of bad) expect(await recordRun({ ...lesson(2), ...report })).toEqual(invalid);
    expect(writes()).toEqual([]);
  });

  it("a database error is answered `failed` and reaches Sentry scrubbed: its name and code, nothing the learner sent and no fingerprint", async () => {
    wired.fails = databaseError();
    expect(await recordRun({ ...lesson(2), ...pass })).toEqual({ ok: false, error: "failed" });
    expect(await markRead(lesson(1))).toEqual({ ok: false, error: "failed" });
    expect(wired.captured).toHaveLength(2);
    for (const { error, hint } of wired.captured) {
      const sent = error as Error & { code?: string };
      expect(sent.name).toBe("PrismaClientKnownRequestError");
      expect(sent.code).toBe("P2010");
      expect(`${sent.message}\n${sent.stack}\n${JSON.stringify(hint)}`).not.toMatch(
        /learner-code-marker|fingerprint-of|w01-a/,
      );
    }
    expect(wired.captured.map(({ hint }) => hint)).toEqual([
      { tags: { action: "recordRun" } },
      { tags: { action: "markRead" } },
    ]);
  });
});

describe("POST /api/courses/<id>/lessons/<n>/run: what the route adds to the handler", () => {
  const post = (
    body: string,
    { n = "2", headers = POSTED as Record<string, string>, courseId = COURSE } = {},
  ) => {
    wired.headers = headers;
    const url = `${ORIGIN}/api/courses/${courseId}/lessons/${n}/run`;
    return runRoute.POST(new Request(url, { method: "POST", headers, body }), {
      params: Promise.resolve({ courseId, n }),
    });
  };

  it("JSON only, and a body over 1 KB is refused before it is parsed, the guard or the database", async () => {
    const plain = await post(JSON.stringify(pass), {
      headers: { origin: ORIGIN, "content-type": "text/plain" },
    });
    expect([plain.status, await plain.text()]).toEqual([415, '{"error":"invalid"}']);
    const big = await post(JSON.stringify({ ...pass, pad: "x".repeat(2048) }));
    expect([big.status, await big.text()]).toEqual([413, '{"error":"too_large"}']);
    expect(big.headers.get("cache-control")).toBe("private, no-store");
    expect(wired.sql).toEqual([]);
  });

  it("each refusal has its status, unhidden: another origin 403, signed out 401, bad input 400, not theirs 404, the limit 429", async () => {
    const status = async (response: Promise<Response>) => (await response).status;
    expect(
      await status(post(JSON.stringify(pass), { headers: { "content-type": "application/json" } })),
    ).toBe(403);
    expect(
      await status(
        post(JSON.stringify(pass), {
          headers: { origin: "https://evil.example.test", "content-type": "application/json" },
        }),
      ),
    ).toBe(403);
    wired.session = null;
    expect(await status(post(JSON.stringify(pass)))).toBe(401);
    wired.session = { user: { id: "u1" } };
    expect(await status(post(JSON.stringify({ ...pass, code: MARKER })))).toBe(400);
    expect(await status(post(JSON.stringify(pass), { courseId: "w02-b" }))).toBe(404);
    wired.hits = 31;
    expect(await status(post(JSON.stringify(pass)))).toBe(429);
  });

  it("the path names the lesson: a body naming another course or lesson is refused, and records nothing elsewhere", async () => {
    wired.rows = [{ status: "started", completed_at: null, content_hash: "fingerprint-of-2" }];
    const other = await post(JSON.stringify({ ...pass, courseId: "w02-b", n: 3 }));
    expect(other.status).toBe(200);
    for (const { values } of writes()) {
      expect(values.filter((value) => typeof value === "string" && /^w\d\d-/.test(value))).toEqual([
        COURSE,
      ]);
      expect(values).toContain(2);
    }
  });

  it("a run that did not reach the checks is recorded as a fail with no total; a pass with no total is refused", async () => {
    wired.rows = [{ status: "started", completed_at: null, content_hash: "fingerprint-of-2" }];
    const none = { passed: false, total: null, failedCheck: null };
    expect(await recordRun({ ...lesson(2), ...none })).toEqual({
      ok: true,
      data: { status: "started", completedAt: null },
    });
    expect(writes()[0]!.values).toContain(
      JSON.stringify({ ...none, at: "2026-11-22T09:00:30.000Z" }),
    );
    const invalid = { ok: false, error: "invalid" };
    expect(await recordRun({ ...lesson(2), passed: true, total: null, failedCheck: null })).toEqual(
      invalid,
    );
    expect(await recordRun({ ...lesson(2), passed: false, total: null, failedCheck: 1 })).toEqual(
      invalid,
    );
    expect(writes()).toHaveLength(1);
  });
});

describe("GET /api/courses/<id>/lessons/<n>/tests", () => {
  const get = (
    n: string | number,
    { courseId = COURSE, query = "?locale=en", headers = BROWSER as Record<string, string> } = {},
  ) => {
    wired.headers = headers;
    const url = `${ORIGIN}/api/courses/${courseId}/lessons/${n}/tests${query}`;
    return GET(new Request(url, { headers }), {
      params: Promise.resolve({ courseId, n: String(n) }),
    });
  };

  it("is never prerendered, and the file has a GET and nothing that writes", () => {
    expect(Object.keys(testsRoute).sort()).toEqual(["GET", "dynamic"]);
    expect(testsRoute.dynamic).toBe("force-dynamic");
  });

  it("gives an enrolled learner the tests and their messages, in the locale asked for, never cached, and nothing else of the lesson", async () => {
    const response = await get(2);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(
      [...response.headers.keys()].filter((name) => name.startsWith("access-control")),
    ).toEqual([]);
    expect(await response.json()).toEqual({
      tests: "assert x == 1",
      testMessages: { "1": "x is 1" },
    });
    expect(await (await get(2, { query: "?locale=ru" })).json()).toEqual({
      tests: "assert x == 1",
      testMessages: { "1": "икс равен 1" },
    });
    // 120 a minute, on the route's own bucket.
    expect(limiterHits()[0]!.values).toEqual(expect.arrayContaining(["u1", "lessonTests"]));
    wired.hits = 120;
    expect((await get(2)).status).toBe(200);
  });

  it("the page's user tag, sent in a header, is answered only by whether it is the session's: never the tag, never on a refusal (L3b-2b-1; security on the plan)", async () => {
    const asked = (tag: string) => get(2, { headers: { ...BROWSER, "x-user-tag": tag } });
    const mine = await asked(U1);
    expect(mine.status).toBe(200);
    expect(mine.headers.get("cache-control")).toBe("private, no-store");
    const body = await mine.text();
    expect(JSON.parse(body)).toEqual({
      tests: "assert x == 1",
      testMessages: { "1": "x is 1" },
      same: true,
    });
    expect(body).not.toContain(U1);
    // Another well-formed tag: false, and still the tests, so a stopped page can run its code.
    const other = userTag("u2");
    expect(await (await asked(other)).json()).toMatchObject({
      tests: "assert x == 1",
      same: false,
    });
    expect(JSON.stringify(await (await asked(other)).json())).not.toContain(U1);
    // A missing or malformed tag: no answer about it at all.
    for (const odd of ["", "short", `${U1}x`, "!".repeat(16), `${U1},${U1}`]) {
      expect(await (await asked(odd)).json(), odd).not.toHaveProperty("same");
    }
    // Every refusal is what it was, to the byte, with the header or without.
    const refusal = await snapshot(await get(5));
    expect(await snapshot(await get(5, { headers: { ...BROWSER, "x-user-tag": U1 } }))).toEqual(
      refusal,
    );
    wired.session = null;
    expect(await snapshot(await asked(U1))).toEqual(refusal);
    wired.session = { user: { id: "u1" } };
    const bare = await snapshot(await get(2, { headers: { "x-user-tag": U1 } }));
    expect(bare.status).toBe(403);
    expect(bare.body).toBe('{"error":"no_fetch_metadata"}');
    expect(wired.captured).toEqual([]);
  });

  it("every other reason is one 404, the same to the byte: signed out, not enrolled, no such course or lesson, no exercise, no tests, torch, a bad number or locale, another site", async () => {
    const same = await snapshot(await get(5));
    expect(same.status).toBe(404);
    expect(same.body).toBe('{"error":"not_found"}');
    expect(same.headers).toContainEqual(["cache-control", "private, no-store"]);
    const cases: (() => Promise<Response>)[] = [
      () => get(1),
      () => get(3),
      () => get(3, { query: "?locale=ru" }),
      () => get(4),
      () => get(2, { courseId: "w02-b" }),
      () => get(2, { courseId: "w99-none" }),
      () => get(2, { courseId: "W01-A" }),
      () => get("02"),
      () => get("2abc"),
      () => get(0),
      () => get(2, { query: "" }),
      () => get(2, { query: "?locale=de" }),
      () => get(2, { query: "?locale=en&locale=ru&x=1".replace("locale=en&", "locale=xx&") }),
      () => get(2, { headers: { ...BROWSER, "sec-fetch-site": "cross-site" } }),
      () => get(2, { headers: { ...BROWSER, "sec-fetch-site": "none" } }),
      () => get(2, { headers: { ...BROWSER, "sec-fetch-mode": "navigate" } }),
      () => get(2, { headers: { ...BROWSER, "sec-fetch-mode": "NAVIGATE" } }),
      () => get(2, { headers: { ...BROWSER, "sec-fetch-mode": "navigate, navigate" } }),
    ];
    for (const [index, ask] of cases.entries()) {
      expect(await snapshot(await ask()), String(index)).toEqual(same);
    }
    wired.session = null;
    expect(await snapshot(await get(2))).toEqual(same);
    wired.session = { user: { id: "u1" } };
    wired.tracks = [];
    expect(await snapshot(await get(2))).toEqual(same);
    wired.role = null;
    expect(await snapshot(await get(2))).toEqual(same);
    // A torch exercise's tests are in the content, and in no answer.
    expect(same.body).not.toContain("torch_secret");
    expect(wired.captured).toEqual([]);
  });

  it("a request without fetch metadata gets its own code, the same for a real, an unknown and a closed course and with no session, before anything is read", async () => {
    const first = await snapshot(await get(2, { headers: {} }));
    expect(first.status).toBe(403);
    expect(first.body).toBe('{"error":"no_fetch_metadata"}');
    expect(first.headers).toContainEqual(["cache-control", "private, no-store"]);
    for (const courseId of ["w02-b", "w99-none", "not an id"]) {
      expect(await snapshot(await get(2, { courseId, headers: {} }))).toEqual(first);
    }
    expect(await snapshot(await get("x", { headers: { cookie: "a=b" }, query: "" }))).toEqual(
      first,
    );
    wired.session = null;
    expect(await snapshot(await get(2, { headers: {} }))).toEqual(first);
    expect(wired.sql).toEqual([]);
  });

  it("the 121st request in a minute is refused with the instant to try again; a fault is 500 and reported scrubbed", async () => {
    wired.hits = 121;
    const limited = await get(2);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("cache-control")).toBe("private, no-store");
    expect(await limited.json()).toEqual({
      error: "rate_limited",
      retryAt: "2026-11-22T09:01:00.000Z",
    });

    // The limiter's own statement fails: refused, not let through, and reported scrubbed.
    wired.limiterFails = databaseError();
    const broken = await get(2);
    expect(broken.status).toBe(500);
    expect(broken.headers.get("cache-control")).toBe("private, no-store");
    expect(await broken.json()).toEqual({ error: "failed" });
    expect(wired.captured).toHaveLength(1);
    expect(String((wired.captured[0]!.error as Error).stack)).not.toMatch(
      /learner-code-marker|fingerprint-of/,
    );
  });
});

describe("POST /api/courses/<id>/lessons/<n>/code", () => {
  const post = (
    n: string | number,
    body: unknown,
    { courseId = COURSE, headers = POSTED as Record<string, string>, raw = false } = {},
  ) => {
    wired.headers = headers;
    const url = `${ORIGIN}/api/courses/${courseId}/lessons/${n}/code`;
    const text = raw ? (body as string) : JSON.stringify({ user: U1, ...(body as object) });
    return POST(new Request(url, { method: "POST", headers, body: text }), {
      params: Promise.resolve({ courseId, n: String(n) }),
    });
  };
  const save = { code: "x = 1\n", baseVersion: 0 };

  it("exports POST only", () => {
    expect(Object.keys(codeRoute)).toEqual(["POST"]);
  });

  it("saves the code for the session's user and answers the new version, never cached", async () => {
    wired.rows = [{ code_version: 1 }];
    const response = await post(2, save);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ version: 1 });
    const { values } = writes()[0]!;
    expect(values).toEqual(
      expect.arrayContaining(["u1", COURSE, 2, "x = 1\n", "fingerprint-of-2", 0]),
    );
    expect(limiterHits()[0]!.values).toEqual(expect.arrayContaining(["u1", "lessonCode"]));
    // A torch exercise's code is saved like any other; it is only never run here.
    expect((await post(3, save)).status).toBe(200);
  });

  it("the route names its course: for one the user may not open, every lesson answers the same 404 and no repository is reached", async () => {
    for (const courseId of ["w02-b", "w99-none"]) {
      for (const n of [1, 2, 3, 5]) {
        const response = await post(n, save, { courseId });
        expect([response.status, await response.json()], `${courseId} ${n}`).toEqual([
          404,
          { error: "not_found" },
        ]);
      }
    }
    expect(writes()).toEqual([]);
  });

  it("a save from an older version is a 409 with the newer code and its version", async () => {
    wired.rows = [];
    wired.stored = { lastCode: "newer = True", codeVersion: 7 };
    const response = await post(2, { code: "older = True", baseVersion: 3 });
    expect(response.status).toBe(409);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ error: "conflict", version: 7, code: "newer = True" });
  });

  it("the path names the lesson: ids in the body do not, and a fingerprint or any extra field refuses the save", async () => {
    wired.rows = [{ code_version: 1 }];
    for (const extra of [
      { contentHash: "fingerprint-of-2" },
      { content_hash: "x" },
      { userId: "u2" },
      { extra: 1 },
    ]) {
      const response = await post(2, { ...save, ...extra });
      expect([response.status, await response.json()]).toEqual([400, { error: "invalid" }]);
    }
    expect(writes()).toEqual([]);
    expect((await post(2, { ...save, courseId: "w02-b", n: 3 })).status).toBe(200);
    expect(writes()[0]!.values).toEqual(expect.arrayContaining([COURSE, 2]));
    expect(writes()[0]!.values).not.toContain("w02-b");
  });

  it("JSON only, and a body over 256 KB is refused before it is parsed", async () => {
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data"]) {
      const response = await post(2, save, { headers: { origin: ORIGIN, "content-type": type } });
      expect([response.status, await response.json()], type).toEqual([415, { error: "invalid" }]);
    }
    const large = await post(2, `{"code":"${"x".repeat(256 * 1024)}","baseVersion":0}`, {
      raw: true,
    });
    expect([large.status, await large.json()]).toEqual([413, { error: "too_large" }]);
    // Not even valid JSON, and still "too large": it was never parsed.
    const garbage = await post(2, "{".repeat(256 * 1024 + 1), { raw: true });
    expect(garbage.status).toBe(413);
    const broken = await post(2, '{"code": ', { raw: true });
    expect([broken.status, await broken.json()]).toEqual([400, { error: "invalid" }]);
    expect(wired.sql).toEqual([]);
    expect(wired.captured).toEqual([]);
  });

  it("code is a string of at most 50,000 characters with no U+0000 and no unpaired surrogate; each has an answer the learner can act on, and none reaches the database", async () => {
    const answers: [unknown, number, string][] = [
      [{ baseVersion: 0 }, 400, "invalid"],
      [{ code: 42, baseVersion: 0 }, 400, "invalid"],
      [{ code: null, baseVersion: 0 }, 400, "invalid"],
      [{ code: "x".repeat(50_001), baseVersion: 0 }, 413, "too_large"],
      [{ code: "a\u0000b", baseVersion: 0 }, 400, "bad_characters"],
      [{ code: "a\uD83Db", baseVersion: 0 }, 400, "bad_characters"],
      [{ code: "x" }, 400, "invalid"],
      [{ code: "x", baseVersion: -1 }, 400, "invalid"],
      [{ code: "x", baseVersion: "0" }, 400, "invalid"],
      [[save], 400, "invalid"],
    ];
    for (const [body, status, error] of answers) {
      const response = await post(2, body);
      expect([response.status, await response.json()], JSON.stringify(body).slice(0, 60)).toEqual([
        status,
        { error },
      ]);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(writes()).toEqual([]);
    wired.rows = [{ code_version: 1 }];
    expect((await post(2, { code: "x".repeat(50_000), baseVersion: 0 })).status).toBe(200);
    expect((await post(2, { code: "", baseVersion: 0 })).status).toBe(200);
  });

  it("each refusal has its status: another origin 403, signed out 401, the limit 429, not theirs or not there 404, no exercise 400", async () => {
    const answer = async (response: Response) => [response.status, await response.json()];
    for (const headers of [
      { "content-type": "application/json" },
      { ...POSTED, origin: "https://evil.example.test" },
    ]) {
      expect(await answer(await post(2, save, { headers }))).toEqual([
        403,
        { error: "forbidden_origin" },
      ]);
    }
    wired.session = null;
    expect(await answer(await post(2, save))).toEqual([401, { error: "signed_out" }]);
    wired.session = { user: { id: "u1" } };
    expect(wired.sql).toEqual([]);

    wired.hits = 61;
    expect(await answer(await post(2, save))).toEqual([
      429,
      { error: "rate_limited", retryAt: "2026-11-22T09:01:00.000Z" },
    ]);
    wired.hits = 60;
    for (const [n, courseId] of [
      [2, "w02-b"],
      [2, "w99-none"],
      [5, COURSE],
    ] as const) {
      expect(await answer(await post(n, save, { courseId }))).toEqual([
        404,
        { error: "not_found" },
      ]);
    }
    expect(await answer(await post(1, save))).toEqual([400, { error: "invalid" }]);
    expect(await answer(await post("2x", save))).toEqual([400, { error: "invalid" }]);
    expect(writes()).toEqual([]);
  });

  it("a database error is a 500 that goes through the guard's scrubbed report: no code, no fingerprint, and it is never thrown to the framework", async () => {
    wired.fails = databaseError();
    const response = await post(2, { code: `print("${MARKER}")`, baseVersion: 0 });
    expect([response.status, await response.json()]).toEqual([500, { error: "failed" }]);
    expect(wired.captured).toHaveLength(1);
    const { error, hint } = wired.captured[0]!;
    expect(hint).toEqual({ tags: { action: "saveLessonCode" } });
    expect((error as Error).name).toBe("PrismaClientKnownRequestError");
    expect(`${(error as Error).message}\n${(error as Error).stack}`).not.toMatch(
      /learner-code-marker|fingerprint-of/,
    );
  });
});

describe("the course lock on the lesson actions and routes (plan item T1)", () => {
  const LOCKED = "w02-b";
  const tests = (courseId: string, n = 2) => {
    wired.headers = BROWSER;
    const url = `${ORIGIN}/api/courses/${courseId}/lessons/${n}/tests?locale=en`;
    return GET(new Request(url, { headers: BROWSER }), {
      params: Promise.resolve({ courseId, n: String(n) }),
    });
  };
  const code = (courseId: string, n = 2) => {
    wired.headers = POSTED;
    const url = `${ORIGIN}/api/courses/${courseId}/lessons/${n}/code`;
    const body = JSON.stringify({ code: "x = 1\n", baseVersion: 0, user: U1 });
    return POST(new Request(url, { method: "POST", headers: POSTED, body }), {
      params: Promise.resolve({ courseId, n: String(n) }),
    });
  };
  /** Every endpoint T1 guards, on one course: what each answers, as data. */
  const all = async (courseId: string) => {
    wired.rows = [{ status: "completed", completed_at: null, code_version: 1 }];
    const read = await markRead(lesson(1, courseId));
    wired.headers = { origin: ORIGIN };
    const run = await recordRun({ ...lesson(2, courseId), ...pass });
    return {
      markRead: read.ok ? "ok" : read.error,
      recordRun: run.ok ? "ok" : run.error,
      tests: await snapshot(await tests(courseId)),
      code: await snapshot(await code(courseId)),
    };
  };
  const closed = async () => {
    const tracks = wired.tracks;
    wired.tracks = ["frontier"];
    const answer = await all(LOCKED);
    wired.tracks = tracks;
    return answer;
  };

  beforeEach(() => {
    wired.tracks = ["chain"];
  });

  it("with the flag on, a locked course is answered by all four exactly as a closed one, and nothing is written", async () => {
    wired.flags = ["course-locks"];
    const locked = await all(LOCKED);
    expect(locked.markRead).toBe("not_found");
    expect(locked.recordRun).toBe("not_found");
    expect(locked.tests.status).toBe(404);
    expect(locked.code.status).toBe(404);
    expect(locked).toEqual(await closed());
    expect(writes()).toEqual([]);
    // Nothing of the lesson, and no word of a lock, in what a locked course answers.
    expect(JSON.stringify(locked)).not.toMatch(/assert|lock|previous|w01-a/i);
    expect(wired.captured).toEqual([]);
  });

  it("with the flag on, the first course stays open, and a pass of it, or of the course itself, opens the next", async () => {
    wired.flags = ["course-locks"];
    const open = await all(COURSE);
    expect([open.markRead, open.recordRun, open.tests.status, open.code.status]).toEqual([
      "ok",
      "ok",
      200,
      200,
    ]);
    for (const passed of [["w01-a"], [LOCKED]]) {
      wired.passed = passed;
      const now = await all(LOCKED);
      expect([now.markRead, now.recordRun, now.tests.status, now.code.status], passed[0]).toEqual([
        "ok",
        "ok",
        200,
        200,
      ]);
    }
  });

  it("with the flag off, everything is as before T1: the course opens, and no pass is even read", async () => {
    wired.flags = [];
    const open = await all(LOCKED);
    expect([open.markRead, open.recordRun, open.tests.status, open.code.status]).toEqual([
      "ok",
      "ok",
      200,
      200,
    ]);
    expect(wired.quizReads).toBe(0);
    // The other flag does not switch the lock on.
    wired.flags = ["landing-exercise"];
    expect((await all(LOCKED)).tests.status).toBe(200);
    expect(wired.quizReads).toBe(0);
  });

  it("an admin is never locked", async () => {
    wired.flags = ["course-locks"];
    wired.role = "admin";
    wired.tracks = [];
    expect((await all(LOCKED)).tests.status).toBe(200);
    expect(wired.quizReads).toBe(0);
  });

  it("a failure to read the passes is a failure, never an open course: 500 and failed, reported", async () => {
    wired.flags = ["course-locks"];
    const { db } = await import("@/server/db");
    const reads = vi.spyOn(db.quizAttempt, "findMany").mockRejectedValue(databaseError());
    try {
      const answer = await all(LOCKED);
      expect([answer.markRead, answer.recordRun, answer.tests.status, answer.code.status]).toEqual([
        "failed",
        "failed",
        500,
        500,
      ]);
      expect(writes()).toEqual([]);
    } finally {
      reads.mockRestore();
    }
  });
});

describe("the page's user tag on every lesson write (issue #166, S1)", () => {
  const codePost = (body: object) => {
    wired.headers = POSTED;
    const url = `${ORIGIN}/api/courses/${COURSE}/lessons/2/code`;
    return POST(new Request(url, { method: "POST", headers: POSTED, body: JSON.stringify(body) }), {
      params: Promise.resolve({ courseId: COURSE, n: "2" }),
    });
  };
  const runPost = (body: object) => {
    wired.headers = POSTED;
    const url = `${ORIGIN}/api/courses/${COURSE}/lessons/2/run`;
    return runRoute.POST(
      new Request(url, { method: "POST", headers: POSTED, body: JSON.stringify(body) }),
      { params: Promise.resolve({ courseId: COURSE, n: "2" }) },
    );
  };

  it("another user's tag: the code route, the run route and markRead answer other_user (403), before the limit, and write nothing", async () => {
    const other = userTag("u2");
    expect(other).not.toBe(U1);
    const code = await codePost({ code: "x = 1", baseVersion: 0, user: other });
    expect([code.status, await code.json()]).toEqual([403, { error: "other_user" }]);
    const run = await runPost({ passed: true, total: 3, failedCheck: null, user: other });
    expect([run.status, await run.json()]).toEqual([403, { error: "other_user" }]);
    expect(await markRead({ courseId: COURSE, n: 1, user: other })).toEqual({
      ok: false,
      error: "other_user",
    });
    expect(wired.sql).toEqual([]);
  });

  it("no tag, or one of another form, is refused as invalid; the right tag is accepted", async () => {
    for (const user of [undefined, "", "x".repeat(16) + "=", U1.slice(1), 42]) {
      expect((await codePost({ code: "x", baseVersion: 0, user })).status, String(user)).toBe(400);
      expect((await runPost({ passed: false, total: 3, failedCheck: 1, user })).status).toBe(400);
      expect((await markRead({ courseId: COURSE, n: 1, user })).ok).toBe(false);
    }
    expect(wired.sql).toEqual([]);
    wired.rows = [{ code_version: 1 }];
    expect((await codePost({ code: "x", baseVersion: 0, user: U1 })).status).toBe(200);
  });
});
