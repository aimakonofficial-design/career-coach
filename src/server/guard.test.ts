import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// The default wiring reaches for Next, Auth.js, the database and Sentry; the last tests
// check it through these stand-ins. Every other test passes its own dependencies.
const wired = vi.hoisted(() => ({
  origin: "http://localhost:3000" as string | null,
  session: { user: { id: "u-wired" } } as { user?: { id?: string } } | null,
  queryRaw: vi.fn(async () => [{ count: 1 }]),
  deleteMany: vi.fn(async () => ({ count: 0 })),
  captureException: vi.fn(),
  courseAccess: vi.fn(async () => ({
    getCourse: (_locale: string, id: string) => (id === "w01-a" ? { id } : null),
    getScreens: () => null,
    getScreen: () => null,
  })),
}));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => (name === "origin" ? wired.origin : null) }),
}));
vi.mock("./auth", () => ({ auth: async () => wired.session }));
vi.mock("./db", () => ({
  db: { $queryRaw: wired.queryRaw, rateLimit: { deleteMany: wired.deleteMany } },
}));
vi.mock("./course-access", () => ({ courseAccess: wired.courseAccess }));
vi.mock("./env", () => ({
  getEnv: () => ({ APP_ORIGIN: "http://localhost:3000", TEST_NOW: undefined }),
}));
vi.mock("@sentry/nextjs", () => ({ captureException: wired.captureException }));

import { authorize, createGuard, guard, refuse, type GuardDeps } from "./guard";

const ORIGIN = "https://app.example.test";
const at = new Date("2026-11-21T10:00:42.500Z");
const schema = z.object({ courseId: z.string().regex(/^w\d\d-[a-z]$/), n: z.number().int() });
const input = { courseId: "w01-a", n: 2 };
const SECRET = "learner code that must never reach Sentry";

/** Dependencies that let everything through, each one a spy. */
function world(over: Partial<GuardDeps> = {}) {
  const access = {
    getCourse: vi.fn((_locale: string, id: string) => (id === "w01-a" ? { id } : null)),
    getScreens: vi.fn(() => null),
    getScreen: vi.fn(() => null),
  };
  const queryRaw = vi.fn(async (...[]: unknown[]) => [{ count: 1 }] as { count?: number }[]);
  const deps = {
    appOrigin: vi.fn(() => ORIGIN),
    headers: vi.fn(async () => new Headers({ origin: ORIGIN })),
    auth: vi.fn(async () => ({ user: { id: "u1" } })),
    db: { $queryRaw: queryRaw, rateLimit: { deleteMany: vi.fn(async () => ({ count: 0 })) } },
    now: vi.fn(() => at),
    courseAccess: vi.fn(async (...[]: [string]) => access),
    report: vi.fn(),
    ...over,
  } as unknown as GuardDeps & {
    [K in "appOrigin" | "headers" | "auth" | "now" | "courseAccess" | "report"]: ReturnType<
      typeof vi.fn
    >;
  };
  const handler = vi.fn(async (...[]: [Record<string, unknown>]): Promise<unknown> => "done");
  const options = {
    name: "markRead",
    schema,
    limit: { bucket: "markRead", max: 30, windowSeconds: 60 },
    courseId: (parsed: z.output<typeof schema>) => parsed.courseId,
  };
  const made = createGuard(deps);
  return { deps, access, queryRaw, handler, options, made, run: made.guard(options, handler) };
}

const withOrigin = (origin: string | null) => ({
  headers: vi.fn(async () => new Headers(origin === null ? {} : { origin })),
});

const failed = { ok: false, error: "failed" };

beforeEach(() => {
  vi.clearAllMocks();
  wired.origin = "http://localhost:3000";
});

describe("guard: refusals, in order", () => {
  it("a missing Origin is refused before anything else is looked at", async () => {
    const w = world(withOrigin(null));
    expect(await w.run(input)).toEqual({ ok: false, error: "forbidden_origin" });
    expect(w.deps.auth).not.toHaveBeenCalled();
    expect(w.queryRaw).not.toHaveBeenCalled();
    expect(w.deps.courseAccess).not.toHaveBeenCalled();
    expect(w.handler).not.toHaveBeenCalled();
  });

  it("a foreign Origin is refused: no session lookup, no rate-limit hit, no handler", async () => {
    for (const origin of [
      "https://evil.example.test",
      "http://app.example.test",
      "https://app.example.test:8443",
      "https://app.example.test.evil.test",
      "https://app.example.test@evil.test",
      "https://sub.app.example.test",
      "null",
      "",
      "app.example.test",
      "not a url",
    ]) {
      const w = world(withOrigin(origin));
      expect(await w.run(input), origin).toEqual({ ok: false, error: "forbidden_origin" });
      expect(w.deps.auth).not.toHaveBeenCalled();
      expect(w.queryRaw).not.toHaveBeenCalled();
      expect(w.handler).not.toHaveBeenCalled();
    }
  });

  it("the Origin must be APP_ORIGIN character for character: every other spelling of this site is refused", async () => {
    // A browser sends the canonical form, which is what APP_ORIGIN is validated to be. No
    // URL parser sits in the comparison, so nothing it would tolerate gets through.
    for (const origin of [
      "HTTPS://APP.EXAMPLE.TEST",
      "https://App.example.test",
      "https://app.example.test/",
      "https://app.example.test/path?x#y",
      "https://app.example.test:443",
      "https://user:pw@app.example.test",
      "https:app.example.test",
      "https:\\\\app.example.test",
      "blob:https://app.example.test/uuid",
      "https://app.example.test.",
      "https://app.example.test, https://app.example.test",
    ]) {
      const w = world(withOrigin(origin));
      expect(await w.run(input), origin).toEqual({ ok: false, error: "forbidden_origin" });
      expect(w.deps.auth).not.toHaveBeenCalled();
      expect(w.handler).not.toHaveBeenCalled();
    }
    // The header is compared as it arrives: a stand-in that does not trim, unlike Headers.
    for (const origin of [" https://app.example.test", "https://app.example.test\t"]) {
      const w = world({ headers: async () => ({ get: () => origin }) });
      expect(await w.run(input), origin).toEqual({ ok: false, error: "forbidden_origin" });
    }
    expect(await world(withOrigin(ORIGIN)).run(input)).toEqual({ ok: true, data: "done" });
  });

  it("no session, or a session without a user id, is signed_out", async () => {
    for (const session of [null, {}, { user: {} }, { user: { id: "" } }]) {
      const w = world({ auth: vi.fn(async () => session) as unknown as GuardDeps["auth"] });
      expect(await w.run(input)).toEqual({ ok: false, error: "signed_out" });
      expect(w.queryRaw).not.toHaveBeenCalled();
      expect(w.deps.courseAccess).not.toHaveBeenCalled();
      expect(w.handler).not.toHaveBeenCalled();
    }
  });

  it("input that does not match the schema is invalid: no rate-limit hit, no access lookup", async () => {
    for (const bad of [undefined, null, "w01-a", {}, { courseId: "../etc", n: 1 }, { n: 1 }]) {
      const w = world();
      expect(await w.run(bad)).toEqual({ ok: false, error: "invalid" });
      expect(w.deps.auth).toHaveBeenCalledTimes(1);
      expect(w.queryRaw).not.toHaveBeenCalled();
      expect(w.deps.courseAccess).not.toHaveBeenCalled();
      expect(w.handler).not.toHaveBeenCalled();
    }
  });

  it("over the limit is rate_limited with the window's end: no access lookup, no handler", async () => {
    const w = world();
    w.queryRaw.mockResolvedValue([{ count: 31 }]);
    expect(await w.run(input)).toEqual({
      ok: false,
      error: "rate_limited",
      retryAt: "2026-11-21T10:01:00.000Z",
    });
    expect(w.deps.courseAccess).not.toHaveBeenCalled();
    expect(w.handler).not.toHaveBeenCalled();
  });

  it("the hit is this user's, on the action's bucket, at the clock's time", async () => {
    const w = world();
    await w.run(input);
    expect(w.queryRaw).toHaveBeenCalledTimes(1);
    const values = w.queryRaw.mock.calls[0]!.slice(1);
    expect(values).toContain("u1");
    expect(values).toContain("markRead");
    expect(values).toContainEqual(new Date("2026-11-21T10:00:00.000Z"));
    expect(w.deps.now).toHaveBeenCalledTimes(1);
  });

  it("an unknown course and a course the user may not open are the same not_found", async () => {
    const w = world();
    const closed = await w.run({ courseId: "w02-b", n: 1 });
    const unknown = await w.run({ courseId: "w99-z", n: 1 });
    expect(closed).toEqual({ ok: false, error: "not_found" });
    expect(unknown).toEqual(closed);
    expect(w.deps.courseAccess).toHaveBeenCalledWith("u1");
    expect(w.handler).not.toHaveBeenCalled();
    expect(w.deps.report).not.toHaveBeenCalled();
  });
});

describe("guard: failing closed", () => {
  it("a limiter that throws refuses with failed, and the handler is not called", async () => {
    const w = world();
    const error = new Error("database is down");
    w.queryRaw.mockRejectedValue(error);
    expect(await w.run(input)).toEqual(failed);
    expect(w.deps.courseAccess).not.toHaveBeenCalled();
    expect(w.handler).not.toHaveBeenCalled();
    expect(w.deps.report).toHaveBeenCalledWith(error, "markRead");
  });

  it("a limiter that returns no row, or no count, refuses with failed", async () => {
    for (const rows of [[], [{}]]) {
      const w = world();
      w.queryRaw.mockResolvedValue(rows);
      expect(await w.run(input)).toEqual(failed);
      expect(w.deps.courseAccess).not.toHaveBeenCalled();
      expect(w.handler).not.toHaveBeenCalled();
      expect(w.deps.report).toHaveBeenCalledTimes(1);
    }
  });

  it("an access check that throws refuses with failed, and the handler is not called", async () => {
    const error = new Error("no compiled content");
    const lookup = world({ courseAccess: vi.fn(async () => Promise.reject(error)) });
    expect(await lookup.run(input)).toEqual(failed);
    expect(lookup.handler).not.toHaveBeenCalled();
    expect(lookup.deps.report).toHaveBeenCalledWith(error, "markRead");

    const read = world();
    read.access.getCourse.mockImplementation(() => {
      throw error;
    });
    expect(await read.run(input)).toEqual(failed);
    expect(read.handler).not.toHaveBeenCalled();
  });

  it("a session lookup, a header read or an APP_ORIGIN read that throws refuses with failed", async () => {
    const error = new Error("boom");
    const throwing = vi.fn(() => {
      throw error;
    });
    for (const over of [
      { auth: vi.fn(async () => Promise.reject(error)) },
      { headers: vi.fn(async () => Promise.reject(error)) },
      { appOrigin: throwing },
    ]) {
      const w = world(over as unknown as Partial<GuardDeps>);
      expect(await w.run(input)).toEqual(failed);
      expect(w.queryRaw).not.toHaveBeenCalled();
      expect(w.handler).not.toHaveBeenCalled();
      expect(w.deps.report).toHaveBeenCalledWith(error, "markRead");
    }
  });

  it("a schema that throws, or that is async, refuses with failed: no hit, no handler", async () => {
    const boom = z.unknown().transform(() => {
      throw new Error("schema broke");
    });
    const later = z.unknown().refine(async () => true);
    for (const bad of [boom, later]) {
      const w = world();
      const run = w.made.guard({ ...w.options, schema: bad, courseId: undefined }, w.handler);
      expect(await run(input)).toEqual(failed);
      expect(w.queryRaw).not.toHaveBeenCalled();
      expect(w.handler).not.toHaveBeenCalled();
      expect(w.deps.report).toHaveBeenCalledTimes(1);
    }
  });

  it("a courseId option that throws refuses with failed, and the handler is not called", async () => {
    const w = world();
    const courseId = () => {
      throw new Error("no such field");
    };
    expect(await w.made.guard({ ...w.options, courseId }, w.handler)(input)).toEqual(failed);
    expect(w.handler).not.toHaveBeenCalled();
    expect(w.deps.report).toHaveBeenCalledTimes(1);
  });

  it("the handler's throw is reported without the input and answered failed", async () => {
    const w = world();
    const error = new Error("handler broke");
    w.handler.mockRejectedValue(error);
    const result = await w.run({ ...input, code: SECRET });
    expect(result).toEqual(failed);
    // The error and the action's name, and nothing else: no input, no parsed input.
    expect(w.deps.report.mock.calls).toEqual([[error, "markRead"]]);
    expect(JSON.stringify(w.deps.report.mock.calls)).not.toContain(SECRET);
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it("a report that throws still answers failed", async () => {
    const w = world();
    w.deps.report.mockImplementation(() => {
      throw new Error("Sentry is down");
    });
    w.handler.mockRejectedValue(new Error("handler broke"));
    expect(await w.run(input)).toEqual(failed);
    w.queryRaw.mockRejectedValue(new Error("database is down"));
    expect(await w.run(input)).toEqual(failed);
    expect(await w.made.authorize(w.options, input)).toEqual(failed);
  });
});

describe("guard: what is reported", () => {
  /** What reached `report` for an error thrown by the handler. */
  async function reported(error: unknown) {
    const w = world();
    w.handler.mockRejectedValue(error);
    expect(await w.run({ ...input, code: SECRET })).toEqual(failed);
    expect(w.deps.report).toHaveBeenCalledTimes(1);
    const [sent, action] = w.deps.report.mock.calls[0] as [Error & { code?: string }, string];
    expect(action).toBe("markRead");
    return sent;
  }
  const everything = (error: Error) =>
    [
      error.message,
      error.stack,
      JSON.stringify(error),
      JSON.stringify(Object.entries(error)),
    ].join();

  /** Shaped like the installed Prisma's errors: the message repeats the call's arguments. */
  function prismaError(name: string, code?: string) {
    const error = new Error(
      `Invalid \`db.lessonProgress.upsert()\` invocation:\n{ lastCode: "${SECRET}" }`,
    );
    error.name = name;
    Object.assign(error, {
      clientVersion: "7.10.1",
      meta: { target: SECRET },
      ...(code && { code }),
    });
    return error as Error & { code?: string };
  }

  it("a database error is reported by name, code and stack, without its message", async () => {
    const original = prismaError("PrismaClientKnownRequestError", "P2002");
    expect(everything(original)).toContain(SECRET);
    const sent = await reported(original);
    expect(sent).not.toBe(original);
    expect(sent.name).toBe("PrismaClientKnownRequestError");
    expect(sent.code).toBe("P2002");
    expect(sent.message).toBe("(message removed: it can repeat the query's values)");
    expect(sent.stack).toMatch(/^PrismaClientKnownRequestError: \(message removed.*\n\s+at /);
    expect(sent.stack).toContain("guard.test.ts");
    expect(everything(sent)).not.toContain(SECRET);
    expect(Object.keys(sent).sort()).toEqual(["code", "name"]);
  });

  it("every kind of database error is scrubbed, also as the cause of another error", async () => {
    for (const original of [
      prismaError("PrismaClientValidationError"),
      prismaError("PrismaClientUnknownRequestError"),
      // Recognised by the client's version field alone, and by the name alone.
      Object.assign(prismaError("Error"), { name: "Error" }),
      Object.assign(new Error(`detail: Key (code)=(${SECRET})`), { name: "DriverAdapterError" }),
      Object.assign(new Error(`Key (code)=(${SECRET})`), { name: "DatabaseError", code: "23505" }),
      new Error(`saving failed`, { cause: prismaError("PrismaClientValidationError") }),
      new Error(`a`, {
        cause: new Error("b", { cause: prismaError("PrismaClientValidationError") }),
      }),
    ]) {
      const sent = await reported(original);
      expect(sent).not.toBe(original);
      expect(sent.name).toBe(original.name);
      expect(everything(sent), original.name).not.toContain(SECRET);
      expect(sent.cause).toBeUndefined();
    }
  });

  it("a database error from the limiter is scrubbed the same way", async () => {
    const w = world();
    w.queryRaw.mockRejectedValue(prismaError("PrismaClientKnownRequestError", "P2010"));
    expect(await w.run(input)).toEqual(failed);
    const [sent] = w.deps.report.mock.calls[0] as [Error & { code?: string }];
    expect(sent.code).toBe("P2010");
    expect(everything(sent)).not.toContain(SECRET);
  });

  it("an ordinary error is reported as it is", async () => {
    const original = new TypeError("Cannot read properties of undefined (reading 'id')");
    expect(await reported(original)).toBe(original);
  });

  it("a thrown value that is not an Error is never passed on: only its type is reported", async () => {
    for (const thrown of [SECRET, { code: SECRET }, [SECRET], 7, null, undefined]) {
      const sent = await reported(thrown);
      expect(sent).toBeInstanceOf(Error);
      expect(sent.message).toMatch(/^a value that is not an Error was thrown \(\w+\)$/);
      expect(everything(sent)).not.toContain(SECRET);
    }
  });
});

describe("guard: a handler's own refusal", () => {
  it("returned or thrown, it is answered with its code and not reported", async () => {
    for (const how of ["return", "throw"] as const) {
      for (const code of ["not_found", "invalid", "rate_limited", "failed"] as const) {
        const w = world();
        w.handler.mockImplementation(async () => {
          if (how === "throw") throw refuse(code);
          return refuse(code);
        });
        expect(await w.run(input), `${how} ${code}`).toEqual({ ok: false, error: code });
        expect(w.deps.report).not.toHaveBeenCalled();
      }
    }
  });

  it("can carry the instant to try again", async () => {
    const w = world();
    w.handler.mockResolvedValue(refuse("rate_limited", new Date("2026-11-21T11:00:00Z")));
    expect(await w.run(input)).toEqual({
      ok: false,
      error: "rate_limited",
      retryAt: "2026-11-21T11:00:00.000Z",
    });
  });

  it("a code that is not on the list is not passed on: failed, and reported", async () => {
    const w = world();
    const invented = refuse("course w02-b is locked" as "not_found");
    w.handler.mockResolvedValue(invented);
    expect(await w.run(input)).toEqual(failed);
    w.handler.mockRejectedValue(invented);
    expect(await w.run(input)).toEqual(failed);
    expect(w.deps.report).toHaveBeenCalledTimes(2);
    // Nor can a look-alike object stand in for a refusal.
    w.handler.mockResolvedValue({ ok: false, error: "not_found", code: "not_found" });
    expect(await w.run(input)).toMatchObject({ ok: true });
  });

  it("only the fixed codes compile (checked by `pnpm typecheck`)", () => {
    // @ts-expect-error: not one of the codes.
    expect(refuse("locked").code).toBe("locked");
  });
});

describe("guard: success", () => {
  it("passes { userId, repos, access, input } and nothing else, and returns the data", async () => {
    const w = world();
    expect(await w.run({ ...input, extra: "dropped by the schema" })).toEqual({
      ok: true,
      data: "done",
    });
    expect(w.handler).toHaveBeenCalledTimes(1);
    const context = w.handler.mock.calls[0]![0];
    expect(Object.keys(context).sort()).toEqual(["access", "input", "repos", "userId"]);
    expect(context.userId).toBe("u1");
    expect(context.access).toBe(w.access);
    // The validated shape, never the raw input.
    expect(context.input).toEqual(input);
    // Repositories bound to the user. Not the limiter: a handler could count on buckets
    // made from input. Never the database client.
    expect(Object.keys(context.repos as object).sort()).toEqual([
      "enrollments",
      "subscriptions",
      "users",
    ]);
    const reachable = [
      context,
      ...Object.values(context),
      ...Object.values(context.repos as object),
    ];
    expect(reachable).not.toContain(w.deps.db);
    expect(w.deps.report).not.toHaveBeenCalled();
  });

  it("the repositories are bound to the session's user, not to anything in the input", async () => {
    const findUnique = vi.fn(async (...[]: [{ where: unknown }]) => null);
    const w = world();
    (w.deps.db as unknown as { user: unknown }).user = { findUnique };
    w.handler.mockImplementation(async (context) => {
      await (context.repos as { users: { getSelf(): Promise<unknown> } }).users.getSelf();
      return "done";
    });
    await w.run({ ...input, userId: "u2" });
    expect(findUnique.mock.calls[0]?.[0].where).toEqual({ id: "u1" });
  });

  it("without a courseId option no course is looked up, and the handler still gets access", async () => {
    const w = world();
    const handler = vi.fn(async (...[]: [Record<string, unknown>]) => 7);
    const run = w.made.guard(
      { name: "ping", schema: z.object({}), limit: w.options.limit },
      handler,
    );
    expect(await run({})).toEqual({ ok: true, data: 7 });
    expect(w.access.getCourse).not.toHaveBeenCalled();
    expect(handler.mock.calls[0]![0].access).toBe(w.access);
  });
});

describe("authorize: the part a GET route handler reuses", () => {
  it("does not look at the Origin: a browser sends none on a same-origin GET", async () => {
    for (const origin of [null, "https://evil.example.test"]) {
      const w = world(withOrigin(origin));
      const result = await w.made.authorize(w.options, input);
      expect(result.ok).toBe(true);
      expect(w.deps.headers).not.toHaveBeenCalled();
      expect(w.deps.appOrigin).not.toHaveBeenCalled();
    }
  });

  it("gives the same context a handler gets", async () => {
    const w = world();
    const result = await w.made.authorize(w.options, { ...input, extra: 1 });
    if (!result.ok) throw new Error("expected to be authorized");
    expect(Object.keys(result).sort()).toEqual(["context", "ok"]);
    expect(Object.keys(result.context).sort()).toEqual(["access", "input", "repos", "userId"]);
    expect(result.context.userId).toBe("u1");
    expect(result.context.input).toEqual(input);
    expect(result.context.access).toBe(w.access);
    expect(Object.keys(result.context.repos).sort()).toEqual([
      "enrollments",
      "subscriptions",
      "users",
    ]);
  });

  it("refuses with the same codes, in the same order, as guard", async () => {
    const out = world({ auth: vi.fn(async () => null) as unknown as GuardDeps["auth"] });
    expect(await out.made.authorize(out.options, input)).toEqual({
      ok: false,
      error: "signed_out",
    });
    expect(out.queryRaw).not.toHaveBeenCalled();

    const bad = world();
    expect(await bad.made.authorize(bad.options, { n: 1 })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(bad.queryRaw).not.toHaveBeenCalled();

    const flood = world();
    flood.queryRaw.mockResolvedValue([{ count: 31 }]);
    expect(await flood.made.authorize(flood.options, input)).toEqual({
      ok: false,
      error: "rate_limited",
      retryAt: "2026-11-21T10:01:00.000Z",
    });
    expect(flood.deps.courseAccess).not.toHaveBeenCalled();

    const closed = world();
    expect(await closed.made.authorize(closed.options, { courseId: "w02-b", n: 1 })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(closed.deps.report).not.toHaveBeenCalled();
  });

  it("fails closed, and reports, when the limiter, the access check or the session lookup throws", async () => {
    const error = new Error("boom");
    const limiter = world();
    limiter.queryRaw.mockRejectedValue(error);
    const worlds = [
      limiter,
      world({ courseAccess: vi.fn(async () => Promise.reject(error)) }),
      world({ auth: vi.fn(async () => Promise.reject(error)) as unknown as GuardDeps["auth"] }),
    ];
    for (const w of worlds) {
      expect(await w.made.authorize(w.options, input)).toEqual(failed);
      expect(w.deps.report).toHaveBeenCalledWith(error, "markRead");
    }
  });
});

describe("guard and authorize: as actions and routes import them", () => {
  const options = {
    name: "wired",
    schema,
    limit: { bucket: "wired", max: 2, windowSeconds: 60 },
    courseId: (parsed: z.output<typeof schema>) => parsed.courseId,
  };
  const run = guard(options, async ({ userId, input: parsed }) => {
    if (parsed.n === 13) throw new Error("unlucky");
    return `${userId}:${parsed.n}`;
  });

  it("guard takes the options and the handler, and no dependencies", () => {
    expect(guard).toHaveLength(2);
    expect(authorize).toHaveLength(2);
    const fake = { auth: async () => ({ user: { id: "anyone" } }) };
    // @ts-expect-error: a third argument must not compile.
    guard(options, async () => 1, fake);
  });

  it("a third argument is ignored: the session is still the real one", async () => {
    const fake = { ...world().deps, auth: async () => ({ user: { id: "anyone" } }) };
    const sneaky = (guard as unknown as (...args: unknown[]) => typeof run)(
      options,
      async ({ userId }: { userId: string }) => userId,
      fake,
    );
    expect(await sneaky(input)).toEqual({ ok: true, data: "u-wired" });
  });

  it("reads the Origin from the request and APP_ORIGIN from env.ts", async () => {
    expect(await run(input)).toEqual({ ok: true, data: "u-wired:2" });
    expect(wired.courseAccess).toHaveBeenCalledWith("u-wired");
    expect(wired.queryRaw).toHaveBeenCalledTimes(1);
    wired.origin = "https://evil.example.test";
    expect(await run(input)).toEqual({ ok: false, error: "forbidden_origin" });
    wired.origin = null;
    expect(await run(input)).toEqual({ ok: false, error: "forbidden_origin" });
    expect(await authorize(options, input)).toMatchObject({
      ok: true,
      context: { userId: "u-wired" },
    });
  });

  it("reports to Sentry with the action's name as a tag, and without the input", async () => {
    expect(await run({ ...input, n: 13, code: SECRET })).toEqual(failed);
    expect(wired.captureException).toHaveBeenCalledTimes(1);
    const [error, hint] = wired.captureException.mock.calls[0] as unknown as [Error, unknown];
    expect(error.message).toBe("unlucky");
    expect(hint).toEqual({ tags: { action: "wired" } });
  });
});
