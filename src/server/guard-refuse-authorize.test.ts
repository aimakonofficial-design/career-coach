import { notFound, redirect } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// Plan item S1b: a handler's own refusal (`refuse`) and the checks a GET route handler
// reuses (`authorize`). guard.test.ts, unchanged, still proves the guard's order and that
// it fails closed. The default wiring is checked through these stand-ins.
const wired = vi.hoisted(() => ({
  headers: { origin: "http://localhost:3000" } as Record<string, string>,
  session: { user: { id: "u-wired" } } as { user?: { id?: string } } | null,
  queryRaw: vi.fn(async () => [{ count: 1 }]),
  captureException: vi.fn(),
}));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => wired.headers[name] ?? null }),
}));
vi.mock("./auth", () => ({ auth: async () => wired.session }));
vi.mock("./db", () => ({
  db: { $queryRaw: wired.queryRaw, rateLimit: { deleteMany: async () => ({ count: 0 }) } },
}));
vi.mock("./course-access", () => ({
  courseAccess: async () => ({
    getCourse: (_locale: string, id: string) => (id === "w01-a" ? { id } : null),
    getScreens: () => null,
    getScreen: () => null,
    lockOf: async () => null,
  }),
}));
// The compiled content's fingerprints, as the repositories get them from the guard.
vi.mock("./fingerprints", () => ({
  contentFingerprints: () => ({
    lesson: (courseId: string, n: number) =>
      courseId === "w01-a" && n <= 3 ? `lesson-${n}` : undefined,
    practiceTask: (courseId: string, k: number) =>
      courseId === "w01-a" && k === 1 ? "task-1" : undefined,
  }),
}));
vi.mock("./env", () => ({
  getEnv: () => ({ APP_ORIGIN: "http://localhost:3000", TEST_NOW: undefined }),
}));
vi.mock("@sentry/nextjs", () => ({ captureException: wired.captureException }));

import * as guardModule from "./guard";
import {
  authorize,
  createAuthorize,
  createGuard,
  guard,
  refuse,
  reportFault,
  type GuardDeps,
} from "./guard";
import { ProgressRefusal } from "./repositories/lesson-progress";

const ORIGIN = "https://app.example.test";
const at = new Date("2026-11-21T10:00:42.500Z");
const schema = z.object({ courseId: z.string().regex(/^w\d\d-[a-z]$/), n: z.number().int() });
const input = { courseId: "w01-a", n: 2 };
const SECRET = "learner code that must never reach Sentry";
const failed = { ok: false, error: "failed" };
/** What a supported browser sends with a fetch() to its own origin. */
const SAME = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };

/** Dependencies that let everything through, each one a spy. */
function world(requestHeaders: Record<string, string> = { origin: ORIGIN }) {
  const access = {
    getCourse: vi.fn((_locale: string, id: string) => (id === "w01-a" ? { id } : null)),
    getScreens: vi.fn(() => null),
    getScreen: vi.fn(() => null),
    lockOf: vi.fn(async (...[]: [string]): Promise<unknown> => null),
  };
  const queryRaw = vi.fn(async (...[]: unknown[]) => [{ count: 1 }] as { count?: number }[]);
  const deps = {
    appOrigin: vi.fn(() => ORIGIN),
    headers: vi.fn(async () => new Headers(requestHeaders)),
    auth: vi.fn(async (): Promise<unknown> => ({ user: { id: "u1" } })),
    db: { $queryRaw: queryRaw, rateLimit: { deleteMany: vi.fn(async () => ({ count: 0 })) } },
    now: vi.fn(() => at),
    courseAccess: vi.fn(async (...[]: [string]): Promise<unknown> => access),
    report: vi.fn(),
  };
  const handler = vi.fn(async (...[]: [Record<string, unknown>]): Promise<unknown> => "done");
  const options = {
    name: "markRead",
    schema,
    limit: { bucket: "markRead", max: 30, windowSeconds: 60 },
    courseId: (parsed: z.output<typeof schema>) => parsed.courseId,
  };
  const all = deps as unknown as GuardDeps;
  return {
    deps,
    access,
    queryRaw,
    handler,
    options,
    run: createGuard(all)(options, handler),
    authorize: createAuthorize(all),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  wired.headers = { origin: "http://localhost:3000" };
});

describe("refuse: a handler's own refusal", () => {
  it("returned or thrown, it is answered with its code and never reported", async () => {
    for (const how of ["return", "throw"] as const) {
      for (const code of ["not_found", "invalid", "rate_limited"] as const) {
        const w = world();
        w.handler.mockImplementation(async () => {
          if (how === "throw") throw refuse(code);
          return refuse(code);
        });
        expect(await w.run(input), `${how} ${code}`).toEqual({ ok: false, error: code });
        expect(w.handler).toHaveBeenCalledTimes(1);
        expect(w.deps.report).not.toHaveBeenCalled();
      }
    }
  });

  it("can carry the instant to try again, with rate_limited only", async () => {
    const w = world();
    const later = new Date("2026-11-21T11:00:00Z");
    w.handler.mockResolvedValue(refuse("rate_limited", later));
    expect(await w.run(input)).toEqual({
      ok: false,
      error: "rate_limited",
      retryAt: "2026-11-21T11:00:00.000Z",
    });
    w.handler.mockResolvedValue(refuse("not_found", later));
    expect(await w.run(input)).toEqual({ ok: false, error: "not_found" });
  });

  it("an invalid date is refused by refuse itself, so the action answers failed and never rejects", async () => {
    const never = new Date(Number.NaN);
    expect(() => refuse("rate_limited", never)).toThrow(TypeError);
    for (const how of ["return", "throw"] as const) {
      const w = world();
      w.handler.mockImplementation(async () => {
        const refusal = refuse("rate_limited", never);
        if (how === "throw") throw refusal;
        return refusal;
      });
      await expect(w.run(input), how).resolves.toEqual(failed);
      expect(w.deps.report).toHaveBeenCalledTimes(1);
    }
    // With another code the date is not kept, so it cannot matter.
    expect(refuse("not_found", never).retryAt).toBeUndefined();
  });

  it("carries only the codes a handler may return: the guard's own codes and invented ones are not accepted", async () => {
    for (const code of ["forbidden_origin", "signed_out", "failed", "course w02-b is locked", ""]) {
      const w = world();
      w.handler.mockImplementation(async () => refuse(code as "not_found"));
      // refuse() itself throws, inside the handler: answered failed, and reported.
      expect(await w.run(input), code).toEqual(failed);
      expect(w.deps.report).toHaveBeenCalledTimes(1);
      expect(() => refuse(code as "not_found")).toThrow(TypeError);
    }
  });

  it("only the handler's codes compile (checked by `pnpm typecheck`)", () => {
    // @ts-expect-error: only the guard itself answers signed_out.
    expect(() => refuse("signed_out")).toThrow();
    // @ts-expect-error: only the guard itself answers forbidden_origin.
    expect(() => refuse("forbidden_origin")).toThrow();
    // @ts-expect-error: not a code at all.
    expect(() => refuse("locked")).toThrow();
  });

  it("cannot be forged: a look-alike made from input is data, not a refusal", async () => {
    const real = refuse("not_found");
    const forgeries: unknown[] = [
      { code: "not_found" },
      { ok: false, error: "not_found" },
      { ...real },
      JSON.parse(JSON.stringify({ code: "not_found", name: "Refusal", message: "not_found" })),
      Object.create(Object.getPrototypeOf(real) as object, { code: { value: "not_found" } }),
      Object.assign(new Error("not_found"), { code: "not_found", name: real.name }),
      structuredClone({ code: "invalid", retryAt: at }),
    ];
    for (const forged of forgeries) {
      const returned = world();
      returned.handler.mockResolvedValue(forged);
      expect(await returned.run(input)).toEqual({ ok: true, data: forged });

      const thrown = world();
      thrown.handler.mockRejectedValue(forged);
      expect(await thrown.run(input)).toEqual(failed);
      expect(thrown.deps.report).toHaveBeenCalledTimes(1);
    }
    // The class is not exported, and a refusal cannot be changed after it is made.
    expect(Object.keys(guardModule).sort()).toEqual([
      "authorize",
      "createAuthorize",
      "createGuard",
      "guard",
      "refuse",
      "reportFault",
    ]);
    expect(Object.isFrozen(real)).toBe(true);
  });

  it("a refusal thrown before the handler runs is honoured the same way and the handler is not called", async () => {
    const w = world();
    const courseId = () => {
      throw refuse("not_found");
    };
    const run = createGuard(w.deps as unknown as GuardDeps)({ ...w.options, courseId }, w.handler);
    expect(await run(input)).toEqual({ ok: false, error: "not_found" });
    expect(w.handler).not.toHaveBeenCalled();
    expect(w.deps.report).not.toHaveBeenCalled();
  });

  it("redirect() and notFound() in a handler are not refusals: answered failed, and reported", async () => {
    for (const leave of [() => redirect("/en/sign-in"), () => notFound()]) {
      let thrown: unknown;
      try {
        leave();
      } catch (error) {
        thrown = error;
      }
      // Next's own control-flow errors, as the installed version throws them.
      expect((thrown as { digest?: string }).digest).toMatch(
        /^NEXT_(REDIRECT|HTTP_ERROR_FALLBACK)/,
      );
      const w = world();
      w.handler.mockImplementation(async () => leave());
      expect(await w.run(input)).toEqual(failed);
      expect(w.deps.report).toHaveBeenCalledTimes(1);
    }
  });

  it("a real error in a handler is still reported, without the input, and answered failed", async () => {
    const w = world();
    const error = new Error("handler broke");
    w.handler.mockRejectedValue(error);
    expect(await w.run({ ...input, code: SECRET })).toEqual(failed);
    expect(w.deps.report.mock.calls).toEqual([[error, "markRead"]]);
  });
});

describe("the progress repositories reach handlers through the guard (plan item A1)", () => {
  type Repos = {
    lessonProgress: { get(courseId: string, n: number): Promise<unknown> };
    practiceCode: { get(courseId: string, k: number): Promise<unknown> };
  };

  it("are bound to the session's user and take fingerprints from the content, whatever the input says", async () => {
    const w = world();
    const lesson = vi.fn(async (...[]: unknown[]) => ({
      screenIndex: 2,
      status: "completed",
      contentHash: "an-older-fingerprint",
    }));
    const task = vi.fn(async (...[]: unknown[]) => ({ code: "x = 1", contentHash: "task-1" }));
    Object.assign(w.deps.db, {
      lessonProgress: { findUnique: lesson },
      practiceCode: { findUnique: task },
    });
    w.handler.mockImplementation(async (context) => {
      const repos = context.repos as Repos;
      return [await repos.lessonProgress.get("w01-a", 2), await repos.practiceCode.get("w01-a", 1)];
    });
    const result = await w.run({ ...input, userId: "u2", contentHash: "lesson-2" });
    expect(lesson).toHaveBeenCalledWith({
      where: { userId_courseId_screenIndex: { userId: "u1", courseId: "w01-a", screenIndex: 2 } },
    });
    expect(task).toHaveBeenCalledWith({
      where: { userId_courseId_taskIndex: { userId: "u1", courseId: "w01-a", taskIndex: 1 } },
    });
    // Compared with the content's fingerprint, and answered as booleans: none comes back.
    expect(result).toMatchObject({ ok: true, data: [{ needsRecheck: true }, { changed: false }] });
    expect(JSON.stringify(result)).not.toMatch(/fingerprint|lesson-2|task-1|contentHash/);
  });

  it("a repository's refusal is answered with its outcome and not reported; it is known by its class, never by its message", async () => {
    for (const outcome of ["not_found", "invalid"] as const) {
      const w = world();
      w.handler.mockRejectedValue(new ProgressRefusal(outcome, "any text at all"));
      expect(await w.run(input)).toEqual({ ok: false, error: outcome });
      expect(w.deps.report).not.toHaveBeenCalled();
    }
    const lookAlikes: unknown[] = [
      new Error("lessonProgressRepo: no such lesson"),
      { outcome: "not_found", message: "lessonProgressRepo: no such lesson" },
      Object.assign(new Error("no such lesson"), { outcome: "not_found", name: "ProgressRefusal" }),
    ];
    for (const thrown of lookAlikes) {
      const w = world();
      w.handler.mockRejectedValue(thrown);
      expect(await w.run(input)).toEqual(failed);
      expect(w.deps.report).toHaveBeenCalledTimes(1);
    }
  });
});

describe("authorize: the checks a GET route handler reuses", () => {
  it("does not need an Origin: a browser sends none on a same-origin GET", async () => {
    const sent: Record<string, string>[] = [
      SAME,
      { "sec-fetch-site": "same-origin" },
      { "sec-fetch-site": "same-origin", "sec-fetch-mode": "same-origin" },
      { "sec-fetch-site": "same-origin", "sec-fetch-mode": "no-cors", "sec-fetch-dest": "empty" },
    ];
    for (const headers of sent) {
      const w = world(headers);
      const result = await w.authorize(w.options, input);
      expect(result.ok, JSON.stringify(headers)).toBe(true);
      expect(w.deps.appOrigin).not.toHaveBeenCalled();
    }
  });

  it("answers a locked course exactly as a closed one, after the access check (plan item T1)", async () => {
    const w = world(SAME);
    w.access.lockOf.mockResolvedValue({ kind: "previous-course", courseId: "w00-z" });
    const locked = await w.authorize(w.options, input);
    expect(locked).toEqual({ ok: false, error: "not_found" });
    expect(locked).toEqual(await w.authorize(w.options, { courseId: "w02-b", n: 1 }));
    expect(w.access.lockOf).toHaveBeenCalledTimes(1);
    expect(w.access.lockOf).toHaveBeenCalledWith("w01-a");
    // Before the fetch metadata is accepted nothing is asked, the lock included.
    const foreign = world({ "sec-fetch-site": "cross-site" });
    await foreign.authorize(foreign.options, input);
    expect(foreign.access.lockOf).not.toHaveBeenCalled();
  });

  /** Nothing but the request's headers was looked at. */
  const onlyHeadersRead = (w: ReturnType<typeof world>) => {
    expect(w.deps.headers).toHaveBeenCalledTimes(1);
    expect(w.deps.auth).not.toHaveBeenCalled();
    expect(w.queryRaw).not.toHaveBeenCalled();
    expect(w.deps.courseAccess).not.toHaveBeenCalled();
    expect(w.access.getCourse).not.toHaveBeenCalled();
    expect(w.deps.report).not.toHaveBeenCalled();
  };

  it("refuses a request that comes from another site, or is a navigation, before the session is read or a hit is written", async () => {
    // The session cookie is SameSite=Lax (Auth.js's default, not changed in auth.ts), so a
    // link or redirect on another site does carry it; without this check that site could
    // spend the learner's rate limit. `none` is an address typed or a bookmark opened.
    const sent: Record<string, string>[] = [
      ...["cross-site", "same-site", "none", "CROSS-SITE", "Same-Origin", "anything-else", ""].map(
        (site) => ({ "sec-fetch-site": site, "sec-fetch-mode": "cors", origin: ORIGIN }),
      ),
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-origin", "sec-fetch-mode": "navigate" },
      // The mode is one of the three a fetch() to this origin has, to the letter (qa on
      // #69): not that word in capitals, not a header sent twice, not a socket.
      ...["NAVIGATE", "Navigate", "navigate, navigate", "cors, navigate", "navigate, cors"].map(
        (mode) => ({ "sec-fetch-site": "same-origin", "sec-fetch-mode": mode }),
      ),
      ...["CORS", "cors, cors", "websocket", "nested-navigate", "anything", ""].map((mode) => ({
        "sec-fetch-site": "same-origin",
        "sec-fetch-mode": mode,
      })),
      // Half of the metadata is not "none of it": the plain refusal, not the browser notice.
      { "sec-fetch-mode": "cors" },
      { "sec-fetch-mode": "navigate" },
      { "sec-fetch-mode": "" },
    ];
    for (const headers of sent) {
      const w = world(headers);
      expect(await w.authorize(w.options, input), JSON.stringify(headers)).toEqual({
        ok: false,
        error: "forbidden_origin",
      });
      onlyHeadersRead(w);
    }
  });

  it("a request with no fetch metadata gets its own code, from the headers alone: the same for a real course, an unknown one, a bad input and no session", async () => {
    const none = { ok: false, error: "no_fetch_metadata" };
    const sent: Record<string, string>[] = [{}, { origin: ORIGIN }, { "sec-fetch-dest": "empty" }];
    for (const headers of sent) {
      for (const asked of [input, { courseId: "w99-z", n: 1 }, { nonsense: true }, undefined]) {
        const w = world(headers);
        expect(await w.authorize(w.options, asked)).toEqual(none);
        onlyHeadersRead(w);
      }
      const out = world(headers);
      out.deps.auth.mockResolvedValue(null);
      expect(await out.authorize(out.options, input)).toEqual(none);
      onlyHeadersRead(out);
    }
  });

  it("gives the same context a handler gets, and nothing else", async () => {
    const w = world(SAME);
    const result = await w.authorize(w.options, { ...input, extra: 1 });
    if (!result.ok) throw new Error("expected to be authorized");
    expect(Object.keys(result).sort()).toEqual(["context", "ok"]);
    expect(Object.keys(result.context).sort()).toEqual(["access", "input", "repos", "userId"]);
    expect(result.context.userId).toBe("u1");
    expect(result.context.input).toEqual(input);
    expect(result.context.access).toBe(w.access);
    expect(Object.keys(result.context.repos).sort()).toEqual([
      "enrollments",
      "lessonProgress",
      "practiceCode",
      "projects",
      "quizAttempts",
      "reviewItems",
      "subscriptions",
      "users",
    ]);
    expect(Object.values(result.context.repos)).not.toContain(w.deps.db);
  });

  it("refuses with the same codes, in the same order, as guard", async () => {
    const out = world(SAME);
    out.deps.auth.mockResolvedValue(null);
    expect(await out.authorize(out.options, input)).toEqual({ ok: false, error: "signed_out" });
    expect(out.queryRaw).not.toHaveBeenCalled();

    const bad = world(SAME);
    expect(await bad.authorize(bad.options, { n: 1 })).toEqual({ ok: false, error: "invalid" });
    expect(bad.deps.auth).toHaveBeenCalledTimes(1);
    expect(bad.queryRaw).not.toHaveBeenCalled();

    const flood = world(SAME);
    flood.queryRaw.mockResolvedValue([{ count: 31 }]);
    expect(await flood.authorize(flood.options, input)).toEqual({
      ok: false,
      error: "rate_limited",
      retryAt: "2026-11-21T10:01:00.000Z",
    });
    expect(flood.deps.courseAccess).not.toHaveBeenCalled();

    const closed = world(SAME);
    const unknown = await closed.authorize(closed.options, { courseId: "w99-z", n: 1 });
    expect(unknown).toEqual({ ok: false, error: "not_found" });
    expect(await closed.authorize(closed.options, { courseId: "w02-b", n: 1 })).toEqual(unknown);
    expect(closed.deps.report).not.toHaveBeenCalled();
  });

  it("the hit is this user's, on the route's bucket, at the clock's time", async () => {
    const w = world(SAME);
    await w.authorize(w.options, input);
    expect(w.queryRaw).toHaveBeenCalledTimes(1);
    const values = w.queryRaw.mock.calls[0]!.slice(1);
    expect(values).toContain("u1");
    expect(values).toContain("markRead");
    expect(values).toContainEqual(new Date("2026-11-21T10:00:00.000Z"));
  });

  it("fails closed, and reports, at every step that can throw", async () => {
    const error = new Error("boom");
    const boom = () => Promise.reject(error);
    const worlds = [world(SAME), world(SAME), world(SAME), world(SAME), world(SAME), world(SAME)];
    worlds[0]!.deps.headers.mockImplementation(boom);
    worlds[1]!.deps.auth.mockImplementation(boom);
    worlds[2]!.queryRaw.mockImplementation(boom);
    worlds[3]!.deps.courseAccess.mockImplementation(boom);
    worlds[4]!.access.getCourse.mockImplementation(() => {
      throw error;
    });
    worlds[5]!.queryRaw.mockResolvedValue([]);
    for (const [index, w] of worlds.entries()) {
      expect(await w.authorize(w.options, input), String(index)).toEqual(failed);
      expect(w.deps.report).toHaveBeenCalledTimes(1);
      expect(w.deps.report.mock.calls[0]![1]).toBe("markRead");
    }
    const silent = world(SAME);
    silent.queryRaw.mockImplementation(boom);
    silent.deps.report.mockImplementation(() => {
      throw new Error("Sentry is down");
    });
    expect(await silent.authorize(silent.options, input)).toEqual(failed);
  });
});

describe("guard, authorize and refuse: as application code imports them", () => {
  const options = {
    name: "wired",
    schema,
    limit: { bucket: "wired", max: 2, windowSeconds: 60 },
    courseId: (parsed: z.output<typeof schema>) => parsed.courseId,
  };

  it("authorize takes the options and the input, and no dependencies", async () => {
    expect(authorize).toHaveLength(2);
    wired.headers = SAME;
    expect(await authorize(options, input)).toMatchObject({
      ok: true,
      context: { userId: "u-wired", input },
    });
    wired.headers = { "sec-fetch-site": "cross-site" };
    expect(await authorize(options, input)).toEqual({ ok: false, error: "forbidden_origin" });
    wired.headers = {};
    expect(await authorize(options, input)).toEqual({ ok: false, error: "no_fetch_metadata" });
    wired.headers = SAME;
    wired.session = null;
    expect(await authorize(options, input)).toEqual({ ok: false, error: "signed_out" });
    wired.session = { user: { id: "u-wired" } };
  });

  it("an action's result type does not include the refusal", async () => {
    const run = guard(options, async ({ input: parsed }) =>
      parsed.n === 404 ? refuse("not_found") : { n: parsed.n },
    );
    const result = await run(input);
    // Compiles only if `data` is { n: number }, without the refusal in its type.
    if (result.ok) expect(result.data.n).toBe(2);
    expect(result.ok).toBe(true);
    expect(await run({ ...input, n: 404 })).toEqual({ ok: false, error: "not_found" });
    expect(wired.captureException).not.toHaveBeenCalled();
  });

  it("reportFault reports as the guard does: a database error without its message, tagged with the action; a reporter that throws changes nothing (plan item QZ2a)", () => {
    wired.captureException.mockClear();
    const fault = Object.assign(
      new Error('Raw query failed: values ["u-wired","w01-a#0","fingerprint-value-0"]'),
      { name: "PrismaClientKnownRequestError", code: "P2010", clientVersion: "7.10.1" },
    );
    expect(reportFault(fault, "submitQuiz")).toBeUndefined();
    expect(wired.captureException).toHaveBeenCalledTimes(1);
    const [sent, hint] = wired.captureException.mock.calls[0] as unknown as [Error, unknown];
    expect(sent.name).toBe("PrismaClientKnownRequestError");
    expect((sent as Error & { code?: string }).code).toBe("P2010");
    expect(`${sent.message}\n${sent.stack}`).not.toMatch(/u-wired|w01-a|fingerprint-value/);
    expect(hint).toEqual({ tags: { action: "submitQuiz" } });
    wired.captureException.mockImplementationOnce(() => {
      throw new Error("reporter down");
    });
    expect(() => reportFault(new Error("x"), "submitQuiz")).not.toThrow();
    wired.captureException.mockClear();
  });
});
