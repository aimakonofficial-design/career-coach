import { beforeEach, describe, expect, it, vi } from "vitest";

// Plan items J1a and J1b-1b: the project route as the page reaches it, over the real guard,
// the real access layer and the real projects repository. Only the edges are stand-ins: the request's
// headers, the session, the database client (which logs every call made to it), the compiled
// content and Sentry. What a real database adds is in src/server/project-actions.db.test.ts.
const ORIGIN = "https://app.example.test";
const COURSE = "w01-a";

const wired = vi.hoisted(() => ({
  headers: {} as Record<string, string>,
  session: { user: { id: "u1" } } as { user?: { id?: string } } | null,
  tracks: ["frontier"],
  flags: [] as string[],
  hits: 1,
  /** Every call to the database client, by name, and every read of the content. */
  calls: [] as string[],
  sql: [] as { text: string; values: unknown[] }[],
  content: [] as string[],
  captured: [] as unknown[],
}));

vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => wired.headers[name.toLowerCase()] ?? null }),
}));
vi.mock("@/server/auth", () => ({ auth: async () => wired.session }));
vi.mock("@/server/env", () => ({
  getEnv: () => ({ APP_ORIGIN: "https://app.example.test", FEATURE_FLAGS: wired.flags }),
}));
vi.mock("@sentry/nextjs", () => ({
  captureException: (error: unknown) => void wired.captured.push(error),
}));
vi.mock("@/server/db", () => {
  const log =
    <T>(name: string, answer: (...args: never[]) => T) =>
    async (...args: never[]) => {
      wired.calls.push(name);
      return answer(...args);
    };
  return {
    db: {
      user: { findUnique: log("user.findUnique", () => ({ role: "learner" })) },
      enrollment: {
        findMany: log("enrollment.findMany", () => wired.tracks.map((trackId) => ({ trackId }))),
      },
      project: { findUnique: log("project.findUnique", () => null) },
      quizAttempt: { findMany: log("quizAttempt.findMany", () => []) },
      rateLimit: { deleteMany: log("rateLimit.deleteMany", () => ({ count: 0 })) },
      $queryRaw: log("$queryRaw", (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join("?");
        wired.sql.push({ text, values });
        if (text.includes('"rate_limits"')) return [{ count: wired.hits }];
        if (text.includes('"projects"')) return [{ items: JSON.parse(values[3] as string) }];
        return [];
      }),
    },
  };
});
vi.mock("@/server/content", () => {
  // w01-a: a learn item and a build item; w02-b follows it in "chain"; w03-c is not the learner's.
  const deliverables = [
    { id: "d01", kind: "learn", title: "Learn", note: "", resources: [] },
    { id: "d02", kind: "build", title: "Build", note: "", resources: [] },
  ];
  const has = (id: string) => ["w01-a", "w02-b", "w03-c"].includes(id);
  return {
    content: () => ({
      getCourse: (locale: string, id: string) => {
        wired.content.push(`${locale} ${id}`);
        return has(id) ? { id, deliverables } : null;
      },
      getScreens: () => null,
      getScreen: () => null,
      getPractice: () => null,
      getQuiz: () => null,
      getTrack: (id: string) =>
        id === "frontier"
          ? { phases: [{ courses: ["w01-a"] }] }
          : id === "chain"
            ? { phases: [{ courses: ["w01-a", "w02-b"] }] }
            : null,
    }),
  };
});

import * as route from "@/app/api/courses/[courseId]/project/route";
import { postProject, saveProject } from "./helpers/project-route";
import { userTag } from "@/server/user-tag";

/** The page's user tag: u1's, the session's, unless a test says otherwise (issue #166). */
const ME = userTag("u1");
const LINK = "https://github.com/learner/project";
const save = (change: object, extra: object = {}) =>
  saveProject({ courseId: COURSE, key: "d02", user: ME, ...change, ...extra });
const floodHits = () => wired.sql.filter(({ text }) => text.includes('"rate_limits"'));
const writes = () => wired.sql.filter(({ text }) => text.includes('"projects"'));
/** At 500 code points typed, and one more. */
const typed = (length: number) => `https://example.test/${"a".repeat(length - 21)}`;

beforeEach(() => {
  Object.assign(wired, {
    headers: { origin: ORIGIN },
    session: { user: { id: "u1" } },
    tracks: ["frontier"],
    flags: [],
    hits: 1,
    calls: [],
    sql: [],
    content: [],
    captured: [],
  });
});

describe("POST /api/courses/[courseId]/project (plan items J1a and J1b-1b)", () => {
  it("the file exports the one handler and nothing else", () => {
    expect(Object.keys(route)).toEqual(["POST"]);
  });

  it("answers each refusal with its status, never cached, and nothing from the request", async () => {
    const body = (change: object) => JSON.stringify({ key: "d02", user: ME, ...change });
    const answer = async (response: Promise<Response>) => {
      const sent = await response;
      expect(sent.headers.get("cache-control")).toBe("private, no-store");
      expect(sent.headers.get("access-control-allow-origin")).toBeNull();
      return [sent.status, await sent.json()];
    };
    expect(await answer(postProject(COURSE, body({ done: true })))).toEqual([
      200,
      [
        { key: "d01", done: false, href: null },
        { key: "d02", done: true, href: null },
      ],
    ]);
    expect(await answer(postProject(COURSE, body({ done: "yes" })))).toEqual([
      400,
      { error: "invalid" },
    ]);
    expect(await answer(postProject("w03-c", body({ done: true })))).toEqual([
      404,
      { error: "not_found" },
    ]);
    expect(await answer(postProject(COURSE, body({ done: true, user: userTag("u2") })))).toEqual([
      403,
      { error: "other_user" },
    ]);
    wired.hits = 31;
    const [status, limited] = await answer(postProject(COURSE, body({ done: true })));
    expect(status).toBe(429);
    expect(limited).toMatchObject({ error: "rate_limited", retryAt: expect.any(String) });
    wired.session = null;
    expect(await answer(postProject(COURSE, body({ done: true })))).toEqual([
      401,
      { error: "signed_out" },
    ]);
    // Not said to be JSON: refused unread.
    expect(await answer(postProject(COURSE, body({ done: true }), {}))).toEqual([
      415,
      { error: "invalid" },
    ]);
  });

  it("a body above 16 kB is refused before it is parsed, and one just under it is read", async () => {
    const padded = (length: number) => {
      const start = `{"key":"d02","done":true,"user":"${ME}","pad":"`;
      return `${start}${"a".repeat(length - start.length - 2)}"}`;
    };
    expect(padded(16 * 1024 + 1)).toHaveLength(16 * 1024 + 1);
    const over = await postProject(COURSE, padded(16 * 1024 + 1));
    expect([over.status, await over.json()]).toEqual([413, { error: "too_large" }]);
    // Not valid JSON either: refused for its size, unread.
    const broken = await postProject(COURSE, `{${"x".repeat(17 * 1024)}`);
    expect([broken.status, await broken.json()]).toEqual([413, { error: "too_large" }]);
    expect(wired.calls).toEqual([]);
    // At 16 kB it is parsed, and refused by the strict schema for its extra field.
    const at = await postProject(COURSE, padded(16 * 1024));
    expect([at.status, await at.json()]).toEqual([400, { error: "invalid" }]);
    expect(wired.calls).toEqual([]);
  });

  it("the course is the path's: a body naming another course changes nothing", async () => {
    const sent = await postProject(
      COURSE,
      JSON.stringify({ courseId: "w03-c", key: "d02", done: true, user: ME }),
    );
    expect(sent.status).toBe(200);
    expect(writes()[0]?.values.slice(1, 3)).toEqual(["u1", COURSE]);
  });

  it("stores the change for this user and course, counted once, and answers the whole checklist", async () => {
    expect(await save({ href: ` ${LINK}\n` })).toEqual({
      ok: true,
      data: [
        { key: "d01", done: false, href: null },
        { key: "d02", done: true, href: LINK },
      ],
    });
    expect(floodHits()).toHaveLength(1);
    expect(floodHits()[0]?.values).toContain("saveProject");
    expect(writes()).toHaveLength(1);
    const [write] = writes();
    expect(write?.values.slice(1, 3)).toEqual(["u1", COURSE]);
    expect(JSON.parse(write?.values[3] as string)).toEqual({ d02: { done: true, href: LINK } });
    // Untick alone, and a cleared link alone: each sends only its field.
    await save({ done: false });
    await save({ href: null });
    expect(writes().map(({ values }) => JSON.parse(values[3] as string))).toEqual([
      { d02: { done: true, href: LINK } },
      { d02: { done: false } },
      { d02: { href: null } },
    ]);
    expect(wired.captured).toEqual([]);
  });

  it("a page rendered for another user is refused `other_user` before anything is read, written or counted", async () => {
    for (const user of [userTag("u2"), "A".repeat(16)]) {
      expect(await save({ done: true }, { user }), user).toEqual({
        ok: false,
        error: "other_user",
      });
    }
    // Signed in as u2, u1's page is the other user's.
    wired.session = { user: { id: "u2" } };
    expect(await save({ href: LINK })).toEqual({ ok: false, error: "other_user" });
    expect(wired.calls).toEqual([]);
    expect(wired.content).toEqual([]);
    expect(wired.captured).toEqual([]);
    // Signed out, the session is asked first: the answer is the 401's.
    wired.session = null;
    expect(await save({ done: true }, { user: userTag("u2") })).toEqual({
      ok: false,
      error: "signed_out",
    });
  });

  it("a missing or malformed tag, and input of any other shape, is `invalid` before anything is read or counted", async () => {
    const refused: object[] = [
      { done: true, user: undefined },
      { done: true, user: null },
      { done: true, user: "" },
      { done: true, user: ME.slice(1) },
      { done: true, user: `${ME}x` },
      { done: "true" },
      { done: true, note: "x" },
      { done: true, key: "" },
      { done: true, key: "d".repeat(25) },
      { done: true, key: 2 },
      { href: 42 },
      { href: "http://example.test/" },
      { href: "example.test" },
      // Over 500 code points, within the schema's 1,000 units, and over them.
      { href: typed(501) },
      { href: typed(1001) },
      { done: true, courseId: "W01-A" },
    ];
    for (const change of refused) {
      expect(await save(change), JSON.stringify(change).slice(0, 80)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(await saveProject({ courseId: COURSE, key: "d02", done: true })).toEqual({
      ok: false,
      error: "invalid",
    });
    // Over the route's 16 kB, a link is refused before the body is parsed (plan item J1b-1b).
    expect(await save({ href: typed(100_000) })).toEqual({ ok: false, error: "too_large" });
    expect(wired.calls).toEqual([]);
    // 500 code points typed is accepted.
    expect(await save({ href: typed(500) })).toMatchObject({ ok: true });
  });

  it("what only the repository can refuse is `invalid` after the count: an unknown key, a link on a learn item, a link with an untick, a change naming nothing", async () => {
    for (const change of [
      { key: "d03", done: true },
      { key: "d01", href: LINK },
      { key: "d01", href: null },
      { href: LINK, done: false },
      {},
    ]) {
      expect(await save(change), JSON.stringify(change)).toEqual({ ok: false, error: "invalid" });
    }
    expect(floodHits()).toHaveLength(5);
    expect(writes()).toEqual([]);
    expect(wired.captured).toEqual([]);
  });

  it("a course the user may not open, one the content lacks, and a locked one are `not_found`, with nothing written", async () => {
    expect(await save({ done: true }, { courseId: "w03-c" })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await save({ done: true }, { courseId: "w99-none" })).toEqual({
      ok: false,
      error: "not_found",
    });
    wired.tracks = ["chain"];
    wired.flags = ["course-locks"];
    expect(await save({ done: true }, { courseId: "w02-b" })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(writes()).toEqual([]);
    // The first course of the chain is open.
    expect(await save({ done: true })).toMatchObject({ ok: true });
  });

  it("the Origin is checked first, and the flood limit answers `rate_limited` with its time", async () => {
    wired.headers = { origin: "https://elsewhere.example.test" };
    expect(await save({ done: true })).toEqual({ ok: false, error: "forbidden_origin" });
    expect(wired.calls).toEqual([]);
    wired.headers = { origin: ORIGIN };
    wired.hits = 31;
    expect(await save({ done: true })).toMatchObject({ ok: false, error: "rate_limited" });
    expect(writes()).toEqual([]);
  });

  it("no answer holds the tag", async () => {
    const answers = [
      await save({ href: LINK }),
      await save({ done: true }, { user: userTag("u2") }),
      await save({ done: true }, { user: "x" }),
    ];
    for (const answer of answers) {
      expect(JSON.stringify(answer)).not.toContain(ME);
      expect(JSON.stringify(answer)).not.toContain(userTag("u2"));
    }
  });
});
