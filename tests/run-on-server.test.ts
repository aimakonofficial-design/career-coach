import { readFileSync } from "node:fs";
import path from "node:path";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Plan item A2: `runOnServer`, the action a lesson's Run calls for a torch exercise, over
// the real guard, access layer, limiter and the stub runner (src/server/runner.ts). The
// container runner is Phase 4's, so the answer is "not configured"; a lesson that runs in
// the browser is refused; and the learner's code is neither logged nor stored. The edges
// are stand-ins that record everything they are given: the request's headers, the session,
// the database client (every call on any table, by any name), Sentry (every function the
// app could call), the console and the process's output streams.
const ORIGIN = "https://app.example.test";
const COURSE = "w01-a";
const MARKER = "learner-code-marker-7f3a";
const CODE = `import torch\nprint("${MARKER}")\n`;

const wired = vi.hoisted(() => ({
  headers: {} as Record<string, string>,
  session: { user: { id: "u1" } } as { user?: { id?: string } } | null,
  tracks: ["frontier"],
  hits: 1,
  limiterFails: null as Error | null,
  accessFails: null as Error | null,
  flags: [] as string[],
  /** Every call that reached the database client, Sentry, the console or an output stream. */
  calls: [] as { to: string; args: unknown[] }[],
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
vi.mock("@sentry/nextjs", () => {
  const names = [
    "captureException",
    "captureMessage",
    "captureEvent",
    "addBreadcrumb",
    "setContext",
    "setExtra",
    "setExtras",
    "setTag",
    "setTags",
    "setUser",
    "withScope",
    "startSpan",
  ];
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      wired.calls.push({ to: `Sentry.${name}`, args });
    };
  return Object.fromEntries(names.map((name) => [name, record(name)]));
});
vi.mock("@/server/db", () => {
  // What the guard and the access layer read; any other call, on any table, is recorded and
  // answers nothing, so a write the action should not make would be seen in `calls`.
  const known: Record<string, (...args: unknown[]) => unknown> = {
    "user.findUnique": async () => ({ role: "learner" }),
    "enrollment.findMany": async () => {
      if (wired.accessFails) throw wired.accessFails;
      return wired.tracks.map((trackId) => ({ trackId }));
    },
    "quizAttempt.findMany": async () => [],
    "rateLimit.deleteMany": async () => ({ count: 0 }),
    $queryRaw: async (strings: unknown) => {
      if (String((strings as string[]).join("?")).includes('"rate_limits"')) {
        if (wired.limiterFails) throw wired.limiterFails;
        return [{ count: wired.hits }];
      }
      return [];
    },
  };
  const client = (path: string[]): unknown =>
    new Proxy(function () {}, {
      get: (_target, key) =>
        typeof key === "string" && key !== "then" ? client([...path, key]) : undefined,
      apply: (_target, _this, args: unknown[]) => {
        const to = path.join(".");
        wired.calls.push({ to: `db.${to}`, args });
        return known[to]?.(...args);
      },
    });
  return { db: client([]) };
});
vi.mock("@/server/content", () => {
  const exercise = (runtime: string, tests: string | null) => ({
    instructionsHtml: [],
    starter: "x = ...",
    tests,
    testMessages: {},
    runtime,
  });
  // Lesson 1 is read only; 2 runs in the browser; 3 is a torch exercise; 4 is an exercise
  // that runs in the browser and has no tests yet.
  const screens = () =>
    [
      null,
      exercise("pyodide", "assert x == 1"),
      exercise("torch", "assert torch_check()"),
      exercise("pyodide", null),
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
    has(id) ? { locale, sourceLocale: locale, screens: screens() } : null;
  return {
    content: () => ({
      getCourse: (_locale: string, id: string) => (has(id) ? { id } : null),
      getScreens,
      getScreen: (locale: string, id: string, n: string | number) => {
        const screen = getScreens(locale, id)?.screens[Number(n) - 1];
        return screen ? { screen, total: 4, sourceLocale: locale } : null;
      },
      getPractice: () => null,
      // The learner's track holds w01-a only. "chain" holds both, in two phases (a lock).
      getTrack: (id: string) =>
        id === "frontier"
          ? { phases: [{ courses: ["w01-a"] }] }
          : id === "chain"
            ? { phases: [{ courses: ["w01-a"] }, { courses: ["w02-b"] }] }
            : null,
    }),
  };
});

import * as Sentry from "@sentry/nextjs";
import * as actions from "@/server/actions/run-on-server";
import { runOnServer } from "@/server/actions/run-on-server";
import { db } from "@/server/db";

const run = (n: number, extra: Record<string, unknown> = {}, courseId = COURSE) =>
  runOnServer({ courseId, n, code: CODE, ...extra });

/** Everything recorded, written out in full: messages, stacks, causes, hidden fields. */
const everything = () =>
  inspect(wired.calls, {
    depth: null,
    showHidden: true,
    maxStringLength: Infinity,
    maxArrayLength: Infinity,
    breakLength: Infinity,
  });
const databaseError = () =>
  Object.assign(new Error("Invalid query on rate_limits"), {
    name: "PrismaClientKnownRequestError",
    code: "P2010",
    clientVersion: "7.10.1",
  });

beforeEach(() => {
  Object.assign(wired, {
    headers: { origin: ORIGIN },
    session: { user: { id: "u1" } },
    tracks: ["frontier"],
    hits: 1,
    limiterFails: null,
    accessFails: null,
    flags: [],
    calls: [],
  });
  const record =
    (to: string) =>
    (...args: unknown[]) => {
      wired.calls.push({ to, args });
      return true;
    };
  for (const name of ["log", "info", "warn", "error", "debug", "trace", "dir"] as const) {
    vi.spyOn(console, name).mockImplementation(record(`console.${name}`));
  }
  vi.spyOn(process.stdout, "write").mockImplementation(record("stdout"));
  vi.spyOn(process.stderr, "write").mockImplementation(record("stderr"));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("runOnServer (plan item A2)", () => {
  it("the file exports the one action and nothing else", () => {
    expect(Object.keys(actions)).toEqual(["runOnServer"]);
  });

  it('a torch exercise is answered "not configured", and nothing else comes back', async () => {
    const answer = await run(3);
    expect(answer).toStrictEqual({ ok: true, data: { status: "not_configured" } });
    expect(JSON.stringify(answer)).not.toContain(MARKER);
  });

  it("is refused for a lesson that runs in the browser, with tests or without, and for a lesson to read", async () => {
    for (const n of [2, 4, 1]) {
      expect(await run(n), String(n)).toStrictEqual({ ok: false, error: "invalid" });
    }
  });

  it("a lesson that is not there, a course that is not the learner's and one that does not exist are not found", async () => {
    const notFound = { ok: false, error: "not_found" };
    expect(await run(5)).toStrictEqual(notFound);
    for (const courseId of ["w02-b", "w99-none"]) {
      for (const n of [1, 2, 3, 4, 5]) expect(await run(n, {}, courseId)).toStrictEqual(notFound);
    }
  });

  it("with the course-locks flag on, a torch lesson of a locked course is answered as a closed one", async () => {
    wired.flags = ["course-locks"];
    wired.tracks = ["chain"];
    expect(await run(3, {}, "w02-b")).toStrictEqual({ ok: false, error: "not_found" });
    expect(await run(3)).toStrictEqual({ ok: true, data: { status: "not_configured" } });
  });

  it("the guard comes first: another origin, no session, and input that is not exactly courseId, n and code", async () => {
    wired.headers = { origin: "https://evil.example.test" };
    expect(await run(3)).toStrictEqual({ ok: false, error: "forbidden_origin" });
    wired.headers = {};
    expect(await run(3)).toStrictEqual({ ok: false, error: "forbidden_origin" });
    wired.headers = { origin: ORIGIN };
    wired.session = null;
    expect(await run(3)).toStrictEqual({ ok: false, error: "signed_out" });
    wired.session = { user: { id: "u1" } };
    const invalid = { ok: false, error: "invalid" };
    for (const input of [
      { courseId: COURSE, n: 3 },
      { courseId: COURSE, n: 3, code: 1 },
      { courseId: COURSE, n: 3, code: CODE, contentHash: "fingerprint-of-3" },
      { courseId: COURSE, n: 3, code: CODE, tests: "assert True" },
      { courseId: COURSE, n: 3, code: `${CODE}\u0000` },
      { courseId: COURSE, n: 3, code: `${CODE}\ud800` },
      { courseId: COURSE, n: 3, code: CODE + "x".repeat(50_000) },
      { courseId: "../w01-a", n: 3, code: CODE },
      null,
    ]) {
      expect(await runOnServer(input)).toStrictEqual(invalid);
    }
    // 50,000 code points is the limit, as for saved code.
    const longest = "y".repeat(50_000 - CODE.length);
    expect((await runOnServer({ courseId: COURSE, n: 3, code: CODE + longest })).ok).toBe(true);
  });

  it("its limit is 10 a minute, in its own bucket", async () => {
    wired.hits = 10;
    expect((await run(3)).ok).toBe(true);
    const limiter = wired.calls.filter(({ to }) => to === "db.$queryRaw");
    expect(limiter).toHaveLength(1);
    expect(limiter[0]!.args).toEqual(expect.arrayContaining(["u1", "runOnServer"]));
    wired.hits = 11;
    expect(await run(3)).toStrictEqual({
      ok: false,
      error: "rate_limited",
      retryAt: "2026-11-22T09:01:00.000Z",
    });
  });

  it("a fault fails closed: `failed`, reported to Sentry without the code", async () => {
    wired.limiterFails = databaseError();
    expect(await run(3)).toStrictEqual({ ok: false, error: "failed" });
    wired.limiterFails = null;
    wired.accessFails = new Error("access check failed");
    expect(await run(3)).toStrictEqual({ ok: false, error: "failed" });
    const reports = wired.calls.filter(({ to }) => to === "Sentry.captureException");
    expect(reports).toHaveLength(2);
    expect(reports.map(({ args }) => args[1])).toEqual([
      { tags: { action: "runOnServer" } },
      { tags: { action: "runOnServer" } },
    ]);
  });
});

describe("the action's source (A2's review)", () => {
  const file = path.join(import.meta.dirname, "../src/server/actions/run-on-server.ts");
  const source = readFileSync(file, "utf8");
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  /** The code after its import lines, whose paths are not code. */
  const body = code.replace(/^import\b.*$/gm, "");

  it("imports the guard, the schema and the runner, and nothing else", () => {
    const imports = [
      ...[...code.matchAll(/\bfrom\s*["']([^"']+)["']/g)].map((match) => match[1]),
      ...[...code.matchAll(/^\s*import\s*["']([^"']+)["']/gm)].map((match) => match[1]),
    ];
    expect(imports.sort()).toEqual(["../guard", "../lesson-input", "../runner"]);
    expect(code).not.toMatch(/\b(require|import)\s*\(/);
  });

  it("the code is named once, as what is handed to the runner, and the input is read for nothing else", () => {
    expect(body.match(/\binput\.code\b/g)).toEqual(["input.code"]);
    expect(body).toMatch(/return runInContainer\(\{ code: input\.code \}\);/);
    expect(body.match(/\bcode\b/g)).toHaveLength(2);
    // `input` appears only as the handler's parameter, and as input.courseId, .n and .code.
    expect(body.match(/\binput\b(?!\.(?:courseId|n|code)\b)/g)).toHaveLength(2);
    expect(code).toMatch(/courseId: \(input\) => input\.courseId/);
    expect(code).toMatch(/async \(\{ access, input \}\) =>/);
    expect(code).not.toMatch(
      /\b(globalThis|global|window|fetch|process|console|Sentry|eval|Function|throw|fs|Buffer)\b|\bError\(/,
    );
  });
});

describe("the code is neither logged nor stored (plan item A2)", () => {
  /** Every road through the action, each with the learner's code in its input. */
  const everyRoad = async () => {
    const answers: unknown[] = [];
    const go = async (input: unknown) => answers.push(await runOnServer(input));
    await go({ courseId: COURSE, n: 3, code: CODE });
    for (const n of [1, 2, 4, 5]) await go({ courseId: COURSE, n, code: CODE });
    await go({ courseId: "w02-b", n: 3, code: CODE });
    await go({ courseId: COURSE, n: 3, code: CODE, extra: CODE });
    await go({ courseId: COURSE, n: 3, code: `${CODE}\u0000` });
    await go({ courseId: COURSE, n: 3, code: CODE.repeat(10_000) });
    wired.session = null;
    await go({ courseId: COURSE, n: 3, code: CODE });
    wired.session = { user: { id: "u1" } };
    wired.headers = { origin: "https://evil.example.test" };
    await go({ courseId: COURSE, n: 3, code: CODE });
    wired.headers = { origin: ORIGIN };
    wired.hits = 11;
    await go({ courseId: COURSE, n: 3, code: CODE });
    wired.hits = 1;
    wired.limiterFails = databaseError();
    await go({ courseId: COURSE, n: 3, code: CODE });
    wired.limiterFails = null;
    wired.accessFails = new Error("access check failed");
    await go({ courseId: COURSE, n: 3, code: CODE });
    wired.accessFails = null;
    wired.flags = ["course-locks"];
    wired.tracks = ["chain"];
    await go({ courseId: "w02-b", n: 3, code: CODE });
    return answers;
  };

  it("the recorder sees the code wherever it goes: the console, an output stream, Sentry, the database", () => {
    // The control: if the action did any of these, the test below would see it.
    for (const send of [
      () => console.log("ran", CODE),
      () => console.error(new Error(`failed on ${CODE}`)),
      () => process.stderr.write(CODE),
      () => Sentry.addBreadcrumb({ message: CODE }),
      () => Sentry.captureException(new Error("x", { cause: CODE })),
      () =>
        (db as unknown as { lessonProgress: { upsert(a: unknown): void } }).lessonProgress.upsert({
          data: { code: CODE },
        }),
      () =>
        (db as unknown as { $executeRaw(...a: unknown[]): void }).$executeRaw(
          ["INSERT ", ""],
          CODE,
        ),
    ]) {
      wired.calls = [];
      send();
      expect(everything()).toContain(MARKER);
    }
  });

  it("on every road the code reaches no logger, no Sentry call and no database call, and no answer", async () => {
    const answers = await everyRoad();
    expect(answers).toHaveLength(15);
    expect(JSON.stringify(answers)).not.toContain(MARKER);
    expect(wired.calls.length).toBeGreaterThan(0);
    expect(everything()).not.toContain(MARKER);
    // Not a piece of it either: no line of the code, and no other part of the program.
    expect(everything()).not.toMatch(/import torch|print\(/);
  });

  it("the database is reached only by the limiter (its count and its clean-up) and by the reads of the role, the enrolments and the passes", async () => {
    await everyRoad();
    const to = new Set(wired.calls.map(({ to }) => to).filter((name) => name.startsWith("db.")));
    expect([...to].sort()).toEqual([
      "db.$queryRaw",
      "db.enrollment.findMany",
      "db.quizAttempt.findMany",
      "db.rateLimit.deleteMany",
      "db.user.findUnique",
    ]);
    for (const { to: name, args } of wired.calls) {
      if (name !== "db.$queryRaw") continue;
      expect((args[0] as string[]).join("?")).toContain('"rate_limits"');
    }
  });
});
