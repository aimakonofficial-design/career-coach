import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Plan items J1a and J1b-1b against a real Postgres: the real project route, over the real
// guard, limiter, access layer and projects repository. Stand-ins are only what a test cannot
// have: the request's headers, the session, the compiled content and Sentry. The database is the one
// `pnpm test:db` allows (its name ends in _test or _ci).
const ORIGIN = "https://app.example.test";

const wired = vi.hoisted(() => ({
  headers: {} as Record<string, string>,
  userId: "" as string | null,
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
  // With course locks on, w02-p is locked until w01-p's quiz is passed (plan item T1).
  return {
    getEnv: () => ({
      DATABASE_URL,
      APP_ORIGIN: "https://app.example.test",
      FEATURE_FLAGS: ["course-locks"],
    }),
  };
});
vi.mock("@sentry/nextjs", () => ({
  captureException: (error: unknown) => void wired.captured.push(error),
}));
vi.mock("./content", () => {
  const deliverables = [
    { id: "d01", kind: "learn", title: "Learn", note: "", resources: [] },
    { id: "d02", kind: "build", title: "Build", note: "", resources: [] },
  ];
  const courses = ["w01-p", "w02-p"];
  return {
    content: () => ({
      getCourse: (_locale: string, id: string) =>
        courses.includes(id) ? { id, deliverables } : null,
      getScreens: () => null,
      getScreen: () => null,
      getPractice: () => null,
      getQuiz: () => null,
      getTrack: (id: string) => (id === "j1a-track" ? { phases: [{ courses }] } : null),
    }),
  };
});

import { saveProject } from "../../tests/helpers/project-route";
import { courseAccess } from "./course-access";
import { db } from "./db";
import { userTag } from "./user-tag";

describe("the project route against a real database", () => {
  const tag = `j1a-actions-${crypto.randomUUID()}`;
  const course = "w01-p";
  const link = "https://github.com/learner/project";
  let a = "";
  let b = "";
  /** As the page sends it: with the tag of the user it was rendered for, the session's unless given. */
  const save = (change: object, userId = a, user: unknown = userTag(userId)) => {
    wired.userId = userId;
    return saveProject({ courseId: course, key: "d02", user, ...change });
  };
  const row = (userId: string) =>
    db.project.findUnique({ where: { userId_courseId: { userId, courseId: course } } });
  const counts = (userId: string) => db.rateLimit.count({ where: { userId } });

  beforeAll(async () => {
    expect(
      (await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`)[0]!.name,
    ).toMatch(/_(test|ci)$/);
    a = (await db.user.create({ data: { email: `${tag}-a@example.test` } })).id;
    b = (await db.user.create({ data: { email: `${tag}-b@example.test` } })).id;
    await db.enrollment.createMany({
      data: [
        { userId: a, trackId: "j1a-track" },
        { userId: b, trackId: "j1a-track" },
      ],
    });
  });
  beforeEach(async () => {
    await db.project.deleteMany({ where: { userId: { in: [a, b] } } });
    await db.rateLimit.deleteMany({ where: { userId: { in: [a, b] } } });
    Object.assign(wired, { headers: { origin: ORIGIN }, userId: a, captured: [] });
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { startsWith: tag } } });
  });

  it("a learner's own saves: a link ticks, an untick keeps the link, a cleared link keeps the tick; the page's reader reads them back", async () => {
    expect(await save({ href: link })).toEqual({
      ok: true,
      data: [
        { key: "d01", done: false, href: null },
        { key: "d02", done: true, href: link },
      ],
    });
    expect(await save({ done: false })).toMatchObject({
      ok: true,
      data: [{}, { done: false, href: link }],
    });
    await save({ done: true });
    expect(await save({ href: null })).toMatchObject({
      ok: true,
      data: [{}, { done: true, href: null }],
    });
    expect(await (await courseAccess(a)).projectState(course)).toEqual({
      items: [
        { key: "d01", done: false, href: null },
        { key: "d02", done: true, href: null },
      ],
      courseDone: false,
      next: null,
    });
    expect(await row(b)).toBeNull();
    expect(await db.rateLimit.findMany({ where: { userId: { in: [a, b] } } })).toMatchObject([
      { userId: a, bucket: "saveProject", count: 4 },
    ]);
  });

  it("A's page under B's session (issue #166): refused `other_user`, with A's and B's rows for the same course deep-equal afterwards and no flood-limit count", async () => {
    // Both learners hold a row for the course: a write to either would show.
    await save({ href: link }, a);
    await save({ done: true, key: "d01" }, b);
    await db.rateLimit.deleteMany({ where: { userId: { in: [a, b] } } });
    const before = { a: await row(a), b: await row(b) };
    expect(before.a?.items).toEqual({ d02: { done: true, href: link } });
    expect(before.b?.items).toEqual({ d01: { done: true } });
    for (const change of [{ done: false }, { href: null }, { href: "https://example.test/b" }]) {
      for (const user of [userTag(a), "A".repeat(16)]) {
        expect(await save(change, b, user), `${JSON.stringify(change)} ${user}`).toEqual({
          ok: false,
          error: "other_user",
        });
      }
    }
    expect(await row(a)).toEqual(before.a);
    expect(await row(b)).toEqual(before.b);
    expect(await counts(a)).toBe(0);
    expect(await counts(b)).toBe(0);
    expect(wired.captured).toEqual([]);
    // Without the tag, or with one of another form: `invalid`, and nothing either.
    for (const user of [null, "", userTag(b).slice(1)]) {
      expect(await save({ done: false }, b, user), String(user)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(await saveProject({ courseId: course, key: "d02", done: false })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await row(b)).toEqual(before.b);
    expect(await counts(b)).toBe(0);
    // B's own page: stored for B alone, with one flood-limit count.
    expect(await save({ done: false, key: "d01" }, b)).toMatchObject({ ok: true });
    expect((await row(b))?.items).toEqual({ d01: { done: false } });
    expect(await row(a)).toEqual(before.a);
    expect(await counts(b)).toBe(1);
  });

  it("the length limit: 500 code points typed are stored; 501 and a link over 2,000 once encoded are `invalid`, storing nothing", async () => {
    const at500 = `https://example.test/${"😀".repeat(10)}${"a".repeat(469)}`;
    expect([...at500]).toHaveLength(500);
    expect(await save({ href: at500 })).toMatchObject({
      ok: true,
      data: [{}, { done: true, href: new URL(at500).href }],
    });
    const before = await row(a);
    for (const href of [`${at500}a`, `https://example.test/${"é".repeat(400)}`, "http://x.test/"]) {
      expect(await save({ href }), href.slice(0, 40)).toEqual({ ok: false, error: "invalid" });
    }
    expect(await row(a)).toEqual(before);
  });

  it("a locked course and one the learner may not open are `not_found` and store nothing", async () => {
    for (const courseId of ["w02-p", "w03-p"]) {
      expect(
        await saveProject({ courseId, key: "d02", done: true, user: userTag(a) }),
        courseId,
      ).toEqual({ ok: false, error: "not_found" });
    }
    expect(await db.project.count({ where: { userId: a } })).toBe(0);
    expect(await (await courseAccess(a)).projectState("w02-p")).toBeNull();
    expect(wired.captured).toEqual([]);
  });
});
