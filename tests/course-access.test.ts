import { describe, expect, it, vi } from "vitest";

// The access layer's default wiring opens the database; these tests give it fakes instead.
const rows = vi.hoisted(() => ({
  user: null as { role: string } | null,
  enrollments: [] as { trackId: string }[],
}));
vi.mock("@/server/db", () => ({
  db: {
    user: { findUnique: async () => rows.user },
    enrollment: { findMany: async () => rows.enrollments },
  },
}));
vi.mock("@/server/content", () => ({
  content: () => ({
    getCourse: (_locale: string, id: string) => ({ id }),
    getScreens: () => null,
    getScreen: () => null,
    getTrack: (id: string) => (id === "frontier" ? { phases: [{ courses: ["w01-a"] }] } : null),
  }),
}));

import { buildCourseAccess } from "@/server/course-access";
import { adminRepo } from "@/server/repositories/admin";
import { enrollmentsRepo } from "@/server/repositories/enrollments";
import { databaseTarget, runAccess, usage } from "../scripts/admin/access";

type Store = Parameters<typeof buildCourseAccess>[0]["store"];

/** Two tracks: an internal one with two courses and a public one that shares a course. */
function store() {
  const tracks: Record<string, { visibility: string; phases: { courses: string[] }[] }> = {
    frontier: { visibility: "internal", phases: [{ courses: ["w01-a"] }, { courses: ["w02-b"] }] },
    starter: { visibility: "public", phases: [{ courses: ["w02-b", "w03-c"] }] },
  };
  const course = (id: string) => (["w01-a", "w02-b", "w03-c"].includes(id) ? { id } : null);
  const fake = {
    getCourse: vi.fn((_locale: string, id: string) => course(id)),
    getScreens: vi.fn((_locale: string, id: string) => (course(id) ? { screens: [] } : null)),
    getScreen: vi.fn((_locale: string, id: string) => (course(id) ? { screen: { n: 1 } } : null)),
    getTrack: vi.fn((id: string, options?: { internal?: boolean }) => {
      const track = tracks[id];
      return track && (track.visibility === "public" || options?.internal) ? track : null;
    }),
  };
  return fake as unknown as Store & typeof fake;
}

const access = (role: "learner" | "mentor" | "admin" | null, trackIds: string[], s = store()) =>
  buildCourseAccess({ role: async () => role, trackIds: async () => trackIds, store: s });

describe("which courses a user may open", () => {
  it("an enrolled learner opens the courses of their track, and only those", async () => {
    const a = await access("learner", ["frontier"]);
    expect(a.getCourse("en", "w01-a")).toEqual({ id: "w01-a" });
    expect(a.getScreens("en", "w02-b")).not.toBeNull();
    expect(a.getScreen("en", "w01-a", "1")).not.toBeNull();
    // A course that exists but belongs to a track they are not enrolled in.
    expect(a.getCourse("en", "w03-c")).toBeNull();
    expect(a.getScreens("en", "w03-c")).toBeNull();
    expect(a.getScreen("en", "w03-c", "1")).toBeNull();
  });

  it("an enrolment in an internal track counts: the enrolment is the permission", async () => {
    const s = store();
    const a = await access("learner", ["frontier"], s);
    expect(a.getCourse("ru", "w02-b")).not.toBeNull();
    expect(s.getTrack).toHaveBeenCalledWith("frontier", { internal: true });
  });

  it("a signed-in user with no enrolment opens nothing, and the store is not even asked", async () => {
    const s = store();
    const a = await access("learner", [], s);
    for (const id of ["w01-a", "w02-b", "w03-c", "w99-none"]) {
      expect(a.getCourse("en", id)).toBeNull();
      expect(a.getScreens("en", id)).toBeNull();
      expect(a.getScreen("en", id, "1")).toBeNull();
    }
    expect(s.getCourse).not.toHaveBeenCalled();
    expect(s.getScreens).not.toHaveBeenCalled();
    expect(s.getScreen).not.toHaveBeenCalled();
  });

  it("a course the user may not open and a course that does not exist answer the same", async () => {
    const a = await access("learner", ["starter"]);
    expect(a.getCourse("en", "w01-a")).toBe(a.getCourse("en", "w99-none"));
    expect(a.getCourse("en", "w01-a")).toBeNull();
  });

  it("an admin opens every course without any enrolment; an unknown course is still not found", async () => {
    const a = await access("admin", []);
    expect(a.getCourse("en", "w01-a")).not.toBeNull();
    expect(a.getCourse("en", "w03-c")).not.toBeNull();
    expect(a.getCourse("en", "w99-none")).toBeNull();
  });

  it("a mentor is not an admin", async () => {
    const a = await access("mentor", []);
    expect(a.getCourse("en", "w01-a")).toBeNull();
    expect((await access("mentor", ["starter"])).getCourse("en", "w03-c")).not.toBeNull();
  });

  it("a session whose user no longer exists opens nothing, whatever enrolments are left", async () => {
    const trackIds = vi.fn(async () => ["frontier"]);
    const a = await buildCourseAccess({ role: async () => null, trackIds, store: store() });
    expect(a.getCourse("en", "w01-a")).toBeNull();
    expect(trackIds).not.toHaveBeenCalled();
  });

  it("an enrolment in a track that is not in the content opens nothing and does not fail", async () => {
    const a = await access("learner", ["retired-track", "starter"]);
    expect(a.getCourse("en", "w03-c")).not.toBeNull();
    expect(a.getCourse("en", "w01-a")).toBeNull();
  });

  it("courses of several enrolments add up", async () => {
    const a = await access("learner", ["frontier", "starter"]);
    for (const id of ["w01-a", "w02-b", "w03-c"]) expect(a.getCourse("en", id)).not.toBeNull();
  });
});

describe("courseAccess, as pages call it", () => {
  it("reads the role and the enrolments of the given user from the database", async () => {
    const { courseAccess } = await import("@/server/course-access");
    rows.user = { role: "learner" };
    rows.enrollments = [{ trackId: "frontier" }];
    const learner = await courseAccess("u-learner");
    expect(learner.getCourse("en", "w01-a")).toEqual({ id: "w01-a" });
    expect(learner.getCourse("en", "w02-b")).toBeNull();
    rows.enrollments = [];
    expect((await courseAccess("u-none")).getCourse("en", "w01-a")).toBeNull();
    rows.user = { role: "admin" };
    expect((await courseAccess("u-admin")).getCourse("en", "w02-b")).toEqual({ id: "w02-b" });
    rows.user = null;
    expect((await courseAccess("u-gone")).getCourse("en", "w01-a")).toBeNull();
  });
});

describe("enrollmentsRepo", () => {
  const enrollment = {
    findMany: vi.fn(async (...[]: [unknown]) => [{ trackId: "frontier" }]),
  };
  const db = { enrollment } as unknown as Parameters<typeof enrollmentsRepo>[0];

  it("refuses to run without a user id", () => {
    expect(() => enrollmentsRepo(db, "")).toThrow();
  });

  it("only ever reads the scoped user's rows", async () => {
    expect(await enrollmentsRepo(db, "u1").trackIds()).toEqual(["frontier"]);
    expect(enrollment.findMany.mock.calls[0]?.[0]).toMatchObject({ where: { userId: "u1" } });
  });
});

describe("the operator's command", () => {
  function fakeDb(found: { id: string } | null, near = 0) {
    const user = {
      findUnique: vi.fn(async (...[]: [{ where: unknown }]) => found),
      count: vi.fn(async (...[]: [{ where: unknown }]) => near),
      update: vi.fn(),
    };
    const enrollment = { upsert: vi.fn() };
    const db = { user, enrollment } as unknown as Parameters<typeof adminRepo>[0];
    const open = vi.fn(async () => adminRepo(db));
    return { user, enrollment, open };
  }
  const exists = (id: string) => id === "frontier";

  it("makes a user an admin by email address", async () => {
    const { open, user } = fakeDb({ id: "u7" });
    expect(await runAccess(["admin", " owner@example.test "], open, exists)).toBe(
      "That user is now an admin.",
    );
    expect(user.findUnique.mock.calls[0]?.[0].where).toEqual({ email: "owner@example.test" });
    expect(user.update.mock.calls[0]?.[0]).toEqual({
      where: { id: "u7" },
      data: { role: "admin" },
    });
  });

  it("enrols a user in a track that exists", async () => {
    const { open, enrollment } = fakeDb({ id: "u7" });
    expect(await runAccess(["enroll", "owner@example.test", "frontier"], open, exists)).toBe(
      'That user is enrolled in "frontier".',
    );
    expect(enrollment.upsert.mock.calls[0]?.[0]).toEqual({
      where: { userId_trackId: { userId: "u7", trackId: "frontier" } },
      create: { userId: "u7", trackId: "frontier" },
      update: {},
    });
  });

  it("refuses wrong arguments and unknown tracks before the database is opened", async () => {
    const { open, enrollment, user } = fakeDb({ id: "u7" });
    await expect(runAccess(["enroll", "a@example.test", "nope"], open, exists)).rejects.toThrow(
      'there is no track "nope" in content/tracks',
    );
    for (const args of [
      [],
      ["admin"],
      ["admin", "not-an-email"],
      ["admin", "@"],
      ["admin", "a b@example.test"],
      ["enroll", "a@example.test"],
      ["admin", "a@example.test", "frontier"],
      ["delete", "a@example.test"],
      ["enroll", "a@example.test", "frontier", "extra"],
    ]) {
      await expect(runAccess(args, open, exists), args.join(" ")).rejects.toThrow(usage);
    }
    expect(open).not.toHaveBeenCalled();
    expect(user.update).not.toHaveBeenCalled();
    expect(enrollment.upsert).not.toHaveBeenCalled();
  });

  it("says so when the user has never signed in, and never acts on a near match", async () => {
    const nobody = fakeDb(null);
    await expect(runAccess(["admin", "a@example.test"], nobody.open, exists)).rejects.toThrow(
      "no user has that email address; they must sign in once first",
    );
    const near = fakeDb(null, 1);
    await expect(
      runAccess(["enroll", "A@Example.test", "frontier"], near.open, exists),
    ).rejects.toThrow(/differs only in capital letters/);
    expect(near.user.count.mock.calls[0]?.[0].where).toEqual({
      email: { equals: "A@Example.test", mode: "insensitive" },
    });
    for (const db of [nobody, near]) {
      expect(db.user.update).not.toHaveBeenCalled();
      expect(db.enrollment.upsert).not.toHaveBeenCalled();
    }
  });

  it("names the database it acts on without the user name or password", () => {
    expect(databaseTarget("postgresql://someone:secret@db.example.test:5432/app_dev?x=1")).toBe(
      "db.example.test:5432/app_dev",
    );
    expect(databaseTarget("postgresql://u@[::1]:5432/app_test")).toBe("[::1]:5432/app_test");
    for (const bad of [
      undefined,
      "",
      "not a url",
      "postgresql://host-only",
      // A password with an unencoded "/" would otherwise be printed as part of the name.
      "postgresql://u:123/secret@h/db",
      // The connection would go to another host than the one shown.
      "postgresql://u:p@shown.example.test/app_dev?host=other.example.test",
      "postgresql:///app_dev?host=/tmp",
    ]) {
      let message = "";
      try {
        databaseTarget(bad);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, String(bad)).toMatch(/DATABASE_URL is not set/);
      expect(message).not.toContain("secret");
    }
  });
});
