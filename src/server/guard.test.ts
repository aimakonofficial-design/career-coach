import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// The default wiring reaches for Next, Auth.js, the database and Sentry; the last test
// checks it through these stand-ins. Every other test passes its own dependencies.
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

import { guard, type GuardDeps } from "./guard";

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
  const queryRaw = vi.fn(async (...[]: unknown[]) => [{ count: 1 }]);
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
  const handler = vi.fn(async (...[]: [Record<string, unknown>]) => "done");
  const options = {
    name: "markRead",
    schema,
    limit: { bucket: "markRead", max: 30, windowSeconds: 60 },
    courseId: (parsed: z.output<typeof schema>) => parsed.courseId,
  };
  return { deps, access, queryRaw, handler, options, run: guard(options, handler, deps) };
}

const withOrigin = (origin: string | null) => ({
  headers: vi.fn(async () => new Headers(origin === null ? {} : { origin })),
});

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

  it("the Origin is compared as an origin: case and a trailing slash do not make it foreign", async () => {
    // new URL(header).origin is what is compared, exactly, with APP_ORIGIN. A browser
    // always sends the lower-case form without a slash; these are the same site.
    for (const origin of ["HTTPS://APP.EXAMPLE.TEST", "https://app.example.test/"]) {
      const w = world(withOrigin(origin));
      expect(await w.run(input), origin).toEqual({ ok: true, data: "done" });
    }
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
  });
});

describe("guard: failing closed", () => {
  it("a limiter that throws refuses with failed, and the handler is not called", async () => {
    const w = world();
    const error = new Error("database is down");
    w.queryRaw.mockRejectedValue(error);
    expect(await w.run(input)).toEqual({ ok: false, error: "failed" });
    expect(w.deps.courseAccess).not.toHaveBeenCalled();
    expect(w.handler).not.toHaveBeenCalled();
    expect(w.deps.report).toHaveBeenCalledWith(error, "markRead");
  });

  it("an access check that throws refuses with failed, and the handler is not called", async () => {
    const error = new Error("no compiled content");
    const lookup = world({ courseAccess: vi.fn(async () => Promise.reject(error)) });
    expect(await lookup.run(input)).toEqual({ ok: false, error: "failed" });
    expect(lookup.handler).not.toHaveBeenCalled();
    expect(lookup.deps.report).toHaveBeenCalledWith(error, "markRead");

    const read = world();
    read.access.getCourse.mockImplementation(() => {
      throw error;
    });
    expect(await read.run(input)).toEqual({ ok: false, error: "failed" });
    expect(read.handler).not.toHaveBeenCalled();
  });

  it("a session lookup or a header read that throws refuses with failed", async () => {
    const error = new Error("boom");
    for (const over of [
      { auth: vi.fn(async () => Promise.reject(error)) },
      { headers: vi.fn(async () => Promise.reject(error)) },
    ]) {
      const w = world(over as unknown as Partial<GuardDeps>);
      expect(await w.run(input)).toEqual({ ok: false, error: "failed" });
      expect(w.queryRaw).not.toHaveBeenCalled();
      expect(w.handler).not.toHaveBeenCalled();
    }
  });

  it("the handler's throw is reported without the input and answered failed", async () => {
    const w = world();
    const error = new Error("handler broke");
    w.handler.mockRejectedValue(error);
    const result = await w.run({ ...input, code: SECRET });
    expect(result).toEqual({ ok: false, error: "failed" });
    // The error and the action's name, and nothing else: no input, no parsed input.
    expect(w.deps.report.mock.calls).toEqual([[error, "markRead"]]);
    expect(JSON.stringify(w.deps.report.mock.calls)).not.toContain(SECRET);
    expect(JSON.stringify(result)).not.toContain(SECRET);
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
    expect(Object.keys(context.repos as object).sort()).toEqual([
      "enrollments",
      "rateLimit",
      "subscriptions",
      "users",
    ]);
    // The handler gets repositories bound to the user, never the database client.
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
    const run = guard(
      { name: "ping", schema: z.object({}), limit: w.options.limit },
      handler,
      w.deps,
    );
    expect(await run({})).toEqual({ ok: true, data: 7 });
    expect(w.access.getCourse).not.toHaveBeenCalled();
    expect(handler.mock.calls[0]![0].access).toBe(w.access);
  });
});

describe("guard: the default wiring", () => {
  const run = guard(
    {
      name: "wired",
      schema,
      limit: { bucket: "wired", max: 2, windowSeconds: 60 },
      courseId: (parsed) => parsed.courseId,
    },
    async ({ userId, input: parsed }) => {
      if (parsed.n === 13) throw new Error("unlucky");
      return `${userId}:${parsed.n}`;
    },
  );

  it("reads the Origin from the request and APP_ORIGIN from env.ts", async () => {
    expect(await run(input)).toEqual({ ok: true, data: "u-wired:2" });
    expect(wired.courseAccess).toHaveBeenCalledWith("u-wired");
    expect(wired.queryRaw).toHaveBeenCalledTimes(1);
    wired.origin = "https://evil.example.test";
    expect(await run(input)).toEqual({ ok: false, error: "forbidden_origin" });
    wired.origin = null;
    expect(await run(input)).toEqual({ ok: false, error: "forbidden_origin" });
  });

  it("reports to Sentry with the action's name as a tag, and without the input", async () => {
    expect(await run({ ...input, n: 13, code: SECRET })).toEqual({ ok: false, error: "failed" });
    expect(wired.captureException).toHaveBeenCalledTimes(1);
    const [error, hint] = wired.captureException.mock.calls[0] as unknown as [Error, unknown];
    expect(error.message).toBe("unlucky");
    expect(hint).toEqual({ tags: { action: "wired" } });
  });
});
