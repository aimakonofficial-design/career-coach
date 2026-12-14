import { readFileSync } from "node:fs";
import path from "node:path";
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

/** The lock's inputs for the tests that are not about locks: the flag off, nothing passed. */
const noLocks = {
  passedCourseIds: async () => [],
  locksOn: () => false,
  progress: () => ({
    get: async () => null,
    completedCounts: async () => ({}),
    forCourse: async () => [],
    forCourses: async () => [],
  }),
  latestPass: async () => null,
  projects: () => ({ get: async () => null }),
};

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
  buildCourseAccess({
    ...noLocks,
    role: async () => role,
    trackIds: async () => trackIds,
    store: s,
  });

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
    const a = await buildCourseAccess({
      ...noLocks,
      role: async () => null,
      trackIds,
      store: store(),
    });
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
  type Row = Record<string, unknown>;
  /**
   * A database that offers nothing but a transaction, as the repository's type demands:
   * whatever the command writes, it writes inside one. `already` says the user is an
   * admin or enrolled already, so the grant changes nothing.
   */
  function fakeDb(found: { id: string } | null, near = 0, already = false) {
    const user = {
      findUnique: vi.fn(async (...[]: [{ where: unknown }]) => found),
      count: vi.fn(async (...[]: [{ where: unknown }]) => near),
      updateMany: vi.fn(async (...[]: [Row]) => ({ count: already ? 0 : 1 })),
    };
    const enrollment = { createMany: vi.fn(async (...[]: [Row]) => ({ count: already ? 0 : 1 })) };
    const accessGrant = { create: vi.fn(async (...[]: [{ data: Row }]) => ({})) };
    const tx = { user, enrollment, accessGrant };
    const $transaction = vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx));
    const db = { $transaction } as unknown as Parameters<typeof adminRepo>[0];
    const open = vi.fn(async () => adminRepo(db));
    const written = () => accessGrant.create.mock.calls.map((call) => call[0].data);
    return { db, user, enrollment, accessGrant, $transaction, open, written };
  }
  const exists = (id: string) => id === "frontier";
  const run = (args: string[], db: ReturnType<typeof fakeDb>) => runAccess(args, db.open, exists);

  it("makes a user an admin by email address, and records it in the same transaction", async () => {
    const db = fakeDb({ id: "u7" });
    expect(await run(["admin", " owner@example.test ", "--by", "Alice"], db)).toBe(
      'That user is now an admin.\nRecorded in access_grants: granted by "Alice".',
    );
    expect(db.user.findUnique.mock.calls[0]?.[0].where).toEqual({ email: "owner@example.test" });
    expect(db.user.updateMany.mock.calls[0]?.[0]).toEqual({
      where: { id: "u7", role: { not: "admin" } },
      data: { role: "admin" },
    });
    expect(db.written()).toEqual([
      {
        grantedBy: "Alice",
        command: "pnpm course-access admin <email> --by Alice",
        action: "admin",
        trackId: null,
        subjectUserId: "u7",
        changed: true,
      },
    ]);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });

  it("enrols a user in a track that exists, and records it in the same transaction", async () => {
    const db = fakeDb({ id: "u7" });
    expect(await run(["enroll", "owner@example.test", "frontier", "--by", "Alice"], db)).toBe(
      'That user is enrolled in "frontier".\nRecorded in access_grants: granted by "Alice".',
    );
    expect(db.enrollment.createMany.mock.calls[0]?.[0]).toEqual({
      data: [{ userId: "u7", trackId: "frontier" }],
      skipDuplicates: true,
    });
    expect(db.written()).toEqual([
      {
        grantedBy: "Alice",
        command: "pnpm course-access enroll <email> frontier --by Alice",
        action: "enroll",
        trackId: "frontier",
        subjectUserId: "u7",
        changed: true,
      },
    ]);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });

  it("a repeat that changes nothing still writes a row, with changed false", async () => {
    const db = fakeDb({ id: "u7" }, 0, true);
    const nothing = "; nothing changed, the user already had it.";
    expect(await run(["admin", "owner@example.test", "--by", "Alice"], db)).toBe(
      `That user is now an admin.\nRecorded in access_grants: granted by "Alice"${nothing}`,
    );
    expect(await run(["enroll", "owner@example.test", "frontier", "--by", "Alice"], db)).toBe(
      `That user is enrolled in "frontier".\nRecorded in access_grants: granted by "Alice"${nothing}`,
    );
    expect(db.written()).toMatchObject([
      { action: "admin", trackId: null, subjectUserId: "u7", changed: false },
      { action: "enroll", trackId: "frontier", subjectUserId: "u7", changed: false },
    ]);
  });

  it("who: the name typed with --by, wherever it is typed, up to 100 characters", async () => {
    const db = fakeDb({ id: "u7" });
    const longest = "x".repeat(100);
    // Letters and digits of any script name someone.
    for (const name of ["\u0410\u043b\u0438\u0441\u0430", "O\u2019Neil", "7", "ops-2 (night)"]) {
      await run(["admin", "owner@example.test", "--by", name], db);
    }
    expect(db.written().map((row) => row.grantedBy)).toEqual([
      "\u0410\u043b\u0438\u0441\u0430",
      "O\u2019Neil",
      "7",
      "ops-2 (night)",
    ]);
    db.accessGrant.create.mockClear();
    await run(["--by", "Jane Doe", "admin", "owner@example.test"], db);
    await run(["enroll", "--by", "ops", "owner@example.test", "frontier"], db);
    await run(["admin", "owner@example.test", "--by", longest], db);
    expect(db.written().map((row) => [row.grantedBy, row.command])).toEqual([
      ["Jane Doe", "pnpm course-access --by Jane Doe admin <email>"],
      ["ops", "pnpm course-access enroll --by ops <email> frontier"],
      [longest, `pnpm course-access admin <email> --by ${longest}`],
    ]);
  });

  it("without a usable --by nothing is opened or written, and the message names the option", async () => {
    const db = fakeDb({ id: "u7" });
    const required = "--by <name> is required: say who is making this grant";
    const empty = "--by needs a name: --by <name>";
    const long = "--by takes a name of at most 100 characters";
    const oneLine = "--by takes a name on one line, without control characters";
    const invisible = "--by takes a name without invisible or text-direction characters";
    const letter = "--by takes a name with at least one letter or digit";
    const refusals: [string[], string][] = [
      [[], required],
      [["--by"], empty],
      [["--by", ""], empty],
      [["--by", "   "], empty],
      [["--by", "x".repeat(101)], long],
      [["--by", "two\nlines"], oneLine],
      [["--by", "two\r\nlines"], oneLine],
      [["--by", "two\u2028lines"], oneLine],
      [["--by", "two\u2029lines"], oneLine],
      [["--by", "tab\there"], oneLine],
      [["--by", "bell\u0007"], oneLine],
      [["--by", "nul\u0000"], oneLine],
      [["--by", "escape\u001b[2J"], oneLine],
      [["--by", "c1\u0085"], oneLine],
      // Format characters (Unicode Cf): the record would not read as it was typed.
      [["--by", "zero\u200bwidth"], invisible],
      [["--by", "joi\u200dner"], invisible],
      [["--by", "\u200eleft-to-right mark"], invisible],
      [["--by", "right-to-left mark\u200f"], invisible],
      [["--by", "over\u202eride"], invisible],
      [["--by", "iso\u2066late\u2069"], invisible],
      [["--by", "\ufeffbom"], invisible],
      [["--by", "soft\u00adhyphen"], invisible],
      [["--by", "word\u2060joiner"], invisible],
      // Nobody is named by punctuation alone.
      [["--by", "."], letter],
      [["--by", "..."], letter],
      [["--by", "_"], letter],
      [["--by", "---"], letter],
      [["--by", "\u2014"], letter],
      [["--by", "( )"], letter],
    ];
    for (const [by, message] of refusals) {
      for (const grant of [
        ["admin", "owner@example.test"],
        ["enroll", "owner@example.test", "frontier"],
      ]) {
        const label = JSON.stringify([...grant, ...by]);
        await expect(run([...grant, ...by], db), label).rejects.toThrow(new Error(message));
        // Typed first, too (a bare `--by` typed first would take the next word as the name).
        if (by.length !== 1) {
          await expect(run([...by, ...grant], db), label).rejects.toThrow(new Error(message));
        }
      }
    }
    // Each message is one line, so the command prints it as its own.
    for (const [, message] of refusals) expect(message).toMatch(/^--by [^\n]*$/);
    expect(db.open).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.user.updateMany).not.toHaveBeenCalled();
    expect(db.enrollment.createMany).not.toHaveBeenCalled();
    expect(db.written()).toEqual([]);
  });

  it("there is no other source for the name: the command takes no such argument and asks the machine nothing", () => {
    // Arguments, a way to open the database, and a way to check a track: nothing else.
    expect(runAccess).toHaveLength(3);
    const script = readFileSync(
      path.resolve(import.meta.dirname, "../scripts/admin/access.ts"),
      "utf8",
    );
    expect(script).not.toMatch(
      /node:os|userInfo|\bUSER\b|LOGNAME|USERNAME|whoami|operating system/,
    );
  });

  it("the address never reaches the record, and --by takes a name, not an address", async () => {
    const db = fakeDb({ id: "u7" });
    await run(["admin", " owner@example.test ", "--by", "Alice"], db);
    await run(["enroll", "owner@example.test", "frontier", "--by", "Alice"], db);
    expect(JSON.stringify(db.accessGrant.create.mock.calls)).not.toMatch(/owner@|example\.test|@/);
    for (const by of ["owner@example.test", "a@b"]) {
      await expect(run(["admin", "owner@example.test", "--by", by], db)).rejects.toThrow(
        "--by takes a name, not an email address",
      );
    }
    expect(db.open).toHaveBeenCalledTimes(2);
    expect(db.written()).toHaveLength(2);
  });

  it("if the record cannot be written the command fails, and nothing is written outside the transaction", async () => {
    const db = fakeDb({ id: "u7" });
    db.accessGrant.create.mockRejectedValue(new Error("the table refused the row"));
    await expect(run(["admin", "owner@example.test", "--by", "Alice"], db)).rejects.toThrow(
      "refused the row",
    );
    await expect(
      run(["enroll", "owner@example.test", "frontier", "--by", "Alice"], db),
    ).rejects.toThrow("refused the row");
    // Both writes of each command went to the client the transaction handed out, so the
    // database undoes the grant with it (proved on a real database in tests/admin.db.test.ts).
    expect(db.$transaction).toHaveBeenCalledTimes(2);
    expect(await db.$transaction.mock.results[0]?.value.catch(() => "rolled back")).toBe(
      "rolled back",
    );
  });

  it("the repository can grant and nothing else: no way to read, change or delete a record", () => {
    expect(Object.keys(adminRepo(fakeDb(null).db)).sort()).toEqual(["enroll", "makeAdmin"]);
  });

  it("refuses wrong arguments and unknown tracks before the database is opened", async () => {
    const db = fakeDb({ id: "u7" });
    await expect(run(["enroll", "a@example.test", "nope", "--by", "Alice"], db)).rejects.toThrow(
      'there is no track "nope" in content/tracks',
    );
    for (const args of [
      [],
      ["admin"],
      ["admin", "--by", "Alice"],
      ["admin", "not-an-email", "--by", "Alice"],
      ["admin", "@", "--by", "Alice"],
      ["admin", "a b@example.test", "--by", "Alice"],
      ["enroll", "a@example.test", "--by", "Alice"],
      ["admin", "a@example.test", "frontier", "--by", "Alice"],
      ["delete", "a@example.test", "--by", "Alice"],
      ["enroll", "a@example.test", "frontier", "extra", "--by", "Alice"],
      ["admin", "a@example.test", "--by", " padded "],
      ["admin", "a@example.test", "--by", "one", "--by", "two"],
      ["admin", "a@example.test", "--by", "--by"],
      ["admin", "a@example.test", "--by", "-x"],
      ["--by", "admin", "a@example.test"],
    ]) {
      await expect(run(args, db), args.join(" ")).rejects.toThrow(usage);
    }
    expect(db.open).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("says so when the user has never signed in, and never acts on a near match", async () => {
    const nobody = fakeDb(null);
    await expect(run(["admin", "a@example.test", "--by", "Alice"], nobody)).rejects.toThrow(
      "no user has that email address; they must sign in once first",
    );
    const near = fakeDb(null, 1);
    await expect(
      run(["enroll", "A@Example.test", "frontier", "--by", "Alice"], near),
    ).rejects.toThrow(/differs only in capital letters/);
    expect(near.user.count.mock.calls[0]?.[0].where).toEqual({
      email: { equals: "A@Example.test", mode: "insensitive" },
    });
    for (const db of [nobody, near]) {
      expect(db.user.updateMany).not.toHaveBeenCalled();
      expect(db.enrollment.createMany).not.toHaveBeenCalled();
      // No grant, so no record either.
      expect(db.accessGrant.create).not.toHaveBeenCalled();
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

describe("what the page-facing reads return carries no fingerprint (plan item A1, security's condition)", () => {
  /** Every object reachable from a value, itself included. */
  const objects = (value: unknown, found: object[] = []): object[] => {
    if (typeof value !== "object" || value === null) return found;
    found.push(value);
    for (const inner of Object.values(value)) objects(inner, found);
    return found;
  };
  const exercise = {
    instructionsHtml: ["<p>Do it.</p>"],
    starter: "x = ...",
    tests: "assert x == 1",
    testMessages: { "1": "x is 1" },
    runtime: "pyodide",
  };
  // Compiled screens as the store holds them: each with its fingerprint, and one with a
  // field no page type knows, as a later build might add.
  const compiled = [
    {
      contentHash: null,
      n: 1,
      title: "Read",
      conceptHtml: "<p>a</p>",
      hook: "h",
      example: null,
      exercise: null,
    },
    {
      contentHash: "0123456789abcdef",
      n: 2,
      title: "Do",
      conceptHtml: "<p>b</p>",
      hook: null,
      example: { code: "x = 1", explainHtml: ["<p>e</p>"], output: "1" },
      exercise,
      solutionHash: "fedcba9876543210",
    },
  ];
  const fullStore = () =>
    ({
      getCourse: (_locale: string, id: string) => ({ id }),
      getScreens: (locale: string) => ({
        locale,
        sourceLocale: "en",
        screens: compiled,
        contentHash: "of-the-file",
      }),
      getScreen: (_locale: string, _id: string, n: string | number) => {
        const screen = compiled[Number(n) - 1];
        return screen
          ? { screen, total: 2, sourceLocale: "en", contentHash: "of-the-answer" }
          : null;
      },
      getTrack: () => ({ phases: [{ courses: ["w01-a"] }] }),
    }) as unknown as Store;

  it("no object that getScreen or getScreens returns has a contentHash key, at any depth, for a learner or an admin", async () => {
    for (const role of ["learner", "admin"] as const) {
      const a = await buildCourseAccess({
        ...noLocks,
        role: async () => role,
        trackIds: async () => ["frontier"],
        store: fullStore(),
      });
      const answers = [
        a.getScreens("en", "w01-a"),
        a.getScreens("uz", "w01-a"),
        a.getScreen("en", "w01-a", 1),
        a.getScreen("ru", "w01-a", "2"),
      ];
      for (const answer of answers) {
        expect(answer).not.toBeNull();
        const all = objects(answer);
        expect(all.length).toBeGreaterThanOrEqual(2);
        for (const object of all) expect(Object.keys(object)).not.toContain("contentHash");
        expect(JSON.stringify(answer)).not.toMatch(
          /contentHash|0123456789abcdef|fedcba9876543210|of-the-/,
        );
      }
    }
  });

  it("a lesson is built from a list of fields: exactly these keys, so a field added to the store later does not reach a page by itself", async () => {
    const a = await buildCourseAccess({
      ...noLocks,
      role: async () => "admin",
      trackIds: async () => [],
      store: fullStore(),
    });
    const keys = ["conceptHtml", "example", "exercise", "hook", "n", "title"];
    const one = a.getScreen("en", "w01-a", 2)!;
    expect(Object.keys(one).sort()).toEqual(["screen", "sourceLocale", "total"]);
    expect(Object.keys(one.screen).sort()).toEqual(keys);
    const all = a.getScreens("ru", "w01-a")!;
    expect(Object.keys(all).sort()).toEqual(["locale", "screens", "sourceLocale"]);
    for (const screen of all.screens) expect(Object.keys(screen).sort()).toEqual(keys);
    // Everything a page shows is still there, unchanged.
    expect(one).toEqual({
      screen: {
        n: 2,
        title: "Do",
        conceptHtml: "<p>b</p>",
        hook: null,
        example: { code: "x = 1", explainHtml: ["<p>e</p>"], output: "1" },
        exercise: { instructionsHtml: ["<p>Do it.</p>"], starter: "x = ...", runtime: "pyodide" },
      },
      total: 2,
      sourceLocale: "en",
    });
    expect(all.screens.map((screen) => screen.n)).toEqual([1, 2]);
    expect(a.getScreen("en", "w01-a", 3)).toBeNull();
  });

  it("a lesson a page gets has no hidden tests: not the text, not their messages, not the keys (plan item A1, second part)", async () => {
    const a = await buildCourseAccess({
      ...noLocks,
      role: async () => "admin",
      trackIds: async () => [],
      store: fullStore(),
    });
    for (const answer of [a.getScreen("en", "w01-a", 2), a.getScreens("ru", "w01-a")]) {
      for (const object of objects(answer)) {
        expect(Object.keys(object)).not.toContain("tests");
        expect(Object.keys(object)).not.toContain("testMessages");
      }
      expect(JSON.stringify(answer)).not.toMatch(/assert x == 1|x is 1/);
    }
  });

  it("what a caller gets is a copy: changing it does not change the content the store keeps", async () => {
    const store = fullStore();
    const a = await buildCourseAccess({
      ...noLocks,
      role: async () => "admin",
      trackIds: async () => [],
      store,
    });
    const kept = JSON.stringify(compiled);
    const one = a.getScreen("en", "w01-a", 2)!.screen;
    one.title = "changed";
    one.example!.code = "changed";
    one.example!.explainHtml.push("<p>changed</p>" as never);
    one.exercise!.starter = "changed";
    one.exercise!.instructionsHtml.length = 0;
    const tests = a.getTests("en", "w01-a", 2)!;
    tests.testMessages["1"] = "changed";
    tests.testMessages.added = "changed";
    for (const screen of a.getScreens("en", "w01-a")!.screens) screen.exercise = null;
    expect(JSON.stringify(compiled)).toBe(kept);
    expect(a.getScreen("en", "w01-a", 2)!.screen.exercise!.starter).toBe("x = ...");
    expect(a.getTests("en", "w01-a", 2)).toEqual({
      tests: "assert x == 1",
      testMessages: { "1": "x is 1" },
    });
  });
});

describe("getTests: the only way hidden tests leave the access layer (plan item A1, second part)", () => {
  const exercise = (runtime: string, tests: string | null) => ({
    instructionsHtml: [],
    starter: "",
    tests,
    testMessages: { "1": "a message" },
    runtime,
  });
  // 1: no exercise. 2: runs in the browser. 3: torch, with tests. 4: tests not written yet.
  const exercises = [
    null,
    exercise("pyodide", "assert browser"),
    exercise("torch", "assert torch_secret"),
    exercise("pyodide", null),
  ];
  const testsStore = () =>
    ({
      getCourse: (_locale: string, id: string) => ({ id }),
      getScreens: () => null,
      getScreen: vi.fn((_locale: string, _id: string, n: string | number) => {
        const found = exercises[Number(n) - 1];
        return found === undefined
          ? null
          : { screen: { n: Number(n), exercise: found }, total: 4, sourceLocale: "en" };
      }),
      getTrack: (id: string) => (id === "frontier" ? { phases: [{ courses: ["w01-a"] }] } : null),
    }) as unknown as Store & { getScreen: ReturnType<typeof vi.fn> };

  it("gives the tests and their messages, exactly those two keys, for an exercise that runs in the browser", async () => {
    const a = await buildCourseAccess({
      ...noLocks,
      role: async () => "learner",
      trackIds: async () => ["frontier"],
      store: testsStore(),
    });
    expect(a.getTests("en", "w01-a", 2)).toEqual({
      tests: "assert browser",
      testMessages: { "1": "a message" },
    });
    expect(a.getTests("uz", "w01-a", "2")).not.toBeNull();
  });

  it("gives nothing for a lesson without an exercise, without tests, or one that is not there; and never a torch exercise's tests", async () => {
    const a = await buildCourseAccess({
      ...noLocks,
      role: async () => "admin",
      trackIds: async () => [],
      store: testsStore(),
    });
    for (const n of [1, 3, 4, 5, 0, "x"])
      expect(a.getTests("en", "w01-a", n), String(n)).toBeNull();
  });

  it("gives nothing for a course the user may not open, and does not ask the store", async () => {
    const store = testsStore();
    const a = await buildCourseAccess({
      ...noLocks,
      role: async () => "learner",
      trackIds: async () => ["frontier"],
      store,
    });
    expect(a.getTests("en", "w02-b", 2)).toBeNull();
    expect(store.getScreen).not.toHaveBeenCalled();
    const none = await buildCourseAccess({
      ...noLocks,
      role: async () => null,
      trackIds: async () => [],
      store,
    });
    expect(none.getTests("en", "w01-a", 2)).toBeNull();
    expect(store.getScreen).not.toHaveBeenCalled();
  });
});

describe("the quiz in the access layer (plan item QZ1)", () => {
  const items = [
    ...[0, 1, 2, 3, 0, 1].map((correctIndex, n) => ({
      kind: "choice",
      question: `Q${n}?`,
      options: ["o0", "o1", "o2", "o3"],
      correctIndex,
      explanation: `secret-explanation-${n}`,
      itemHash: "fingerprint-on-an-item",
    })),
    ...[6, 7, 8, 9].map((n) => ({
      kind: "output",
      code: `print(${n})`,
      answers: [`secret-answer-${n}`],
      explanation: `secret-explanation-${n}`,
    })),
  ];
  const right = [
    0,
    1,
    2,
    3,
    0,
    1,
    "secret-answer-6",
    "secret-answer-7",
    "secret-answer-8",
    "secret-answer-9",
  ];
  const quizStore = () => {
    const getQuiz = vi.fn((locale: string, id: string) =>
      id === "w01-a" || id === "w02-b"
        ? {
            locale,
            sourceLocale: "en",
            items,
            itemHashes: Array(10).fill("fingerprint-of-a-question"),
          }
        : null,
    );
    const getCourse = vi.fn((_locale: string, id: string) =>
      ["w01-a", "w02-b", "w03-c"].includes(id) ? { id } : null,
    );
    return {
      getCourse,
      getQuiz,
      getScreens: () => null,
      getScreen: () => null,
      getTrack: (id: string) =>
        id === "frontier" ? { phases: [{ courses: ["w01-a", "w03-c", "w09-gone"] }] } : null,
    } as unknown as Store & { getQuiz: typeof getQuiz; getCourse: typeof getCourse };
  };
  const learner = (store = quizStore()) =>
    buildCourseAccess({
      ...noLocks,
      role: async () => "learner",
      trackIds: async () => ["frontier"],
      store,
    });

  it("getQuizQuestions gives each question without its answer: exactly these keys, for every locale", async () => {
    const a = await learner();
    for (const locale of ["en", "ru", "uz"] as const) {
      const quiz = a.getQuizQuestions(locale, "w01-a")!;
      expect(Object.keys(quiz).sort()).toEqual(["locale", "questions", "sourceLocale"]);
      expect(quiz.questions).toHaveLength(10);
      for (const question of quiz.questions) {
        expect(Object.keys(question).sort()).toEqual(
          question.kind === "choice" ? ["kind", "options", "question"] : ["code", "kind"],
        );
      }
      expect(quiz.questions[0]).toEqual({
        kind: "choice",
        question: "Q0?",
        options: ["o0", "o1", "o2", "o3"],
      });
      expect(quiz.questions[6]).toEqual({ kind: "output", code: "print(6)" });
      expect(JSON.stringify(quiz)).not.toMatch(
        /secret|fingerprint|correctIndex|itemHash|answers|explanation/,
      );
    }
  });

  it("getQuizQuestions gives nothing for a course without a quiz or one the user may not open, without asking the store", async () => {
    const store = quizStore();
    const a = await learner(store);
    expect(a.getQuizQuestions("en", "w03-c")).toBeNull();
    store.getQuiz.mockClear();
    expect(a.getQuizQuestions("en", "w02-b")).toBeNull();
    expect(store.getQuiz).not.toHaveBeenCalled();
  });

  it("gradeQuiz grades against the content in the learner's locale; null for no quiz, invalid for answers that do not fit", async () => {
    const store = quizStore();
    const a = await learner(store);
    const graded = a.gradeQuiz("ru", "w01-a", right);
    expect(graded).not.toBeNull();
    expect(graded).not.toBe("invalid");
    if (graded === null || graded === "invalid") return;
    expect(graded.attempt).toEqual({ answers: right, score: 10, passed: true });
    expect(store.getQuiz).toHaveBeenLastCalledWith("ru", "w01-a");
    expect(a.gradeQuiz("en", "w01-a", right.slice(0, 9))).toBe("invalid");
    expect(a.gradeQuiz("en", "w01-a", ["0", ...right.slice(1)])).toBe("invalid");
    expect(a.gradeQuiz("en", "w03-c", right)).toBeNull();
    store.getQuiz.mockClear();
    expect(a.gradeQuiz("en", "w02-b", right)).toBeNull();
    expect(store.getQuiz).not.toHaveBeenCalled();
    // Nothing a graded quiz holds is a fingerprint.
    expect(JSON.stringify(graded)).not.toMatch(/fingerprint|itemHash/);
  });

  it("gradeReviewItem grades one question as the quiz does, in the learner's locale: its verdict, accepted answer and explanation, and nothing else (plan item V1)", async () => {
    const store = quizStore();
    const a = await learner(store);
    expect(a.gradeReviewItem("ru", "w01-a", 2, 2)).toEqual({
      right: true,
      accepted: 2,
      explanation: "secret-explanation-2",
    });
    expect(store.getQuiz).toHaveBeenLastCalledWith("ru", "w01-a");
    expect(a.gradeReviewItem("en", "w01-a", 2, 1)).toEqual({
      right: false,
      accepted: 2,
      explanation: "secret-explanation-2",
    });
    expect(a.gradeReviewItem("en", "w01-a", 4, null)).toMatchObject({ right: false });
    // The quiz's normaliser: spaces, line endings and curly quotes as the quiz treats them.
    expect(a.gradeReviewItem("en", "w01-a", 7, "  secret-answer-7 \r\n")).toEqual({
      right: true,
      accepted: "secret-answer-7",
      explanation: "secret-explanation-7",
    });
    // An answer of the wrong kind, or an index past the options: invalid.
    expect(a.gradeReviewItem("en", "w01-a", 7, 1)).toBe("invalid");
    expect(a.gradeReviewItem("en", "w01-a", 0, "o0")).toBe("invalid");
    expect(a.gradeReviewItem("en", "w01-a", 0, 4)).toBe("invalid");
    // No such question, no quiz, or a course the user may not open: null, the store not asked.
    expect(a.gradeReviewItem("en", "w01-a", 10, 0)).toBeNull();
    expect(a.gradeReviewItem("en", "w01-a", -1, 0)).toBeNull();
    expect(a.gradeReviewItem("en", "w03-c", 0, 0)).toBeNull();
    store.getQuiz.mockClear();
    expect(a.gradeReviewItem("en", "w02-b", 0, 0)).toBeNull();
    expect(store.getQuiz).not.toHaveBeenCalled();
    for (const index of [0, 6]) {
      const graded = a.gradeReviewItem("en", "w01-a", index, null);
      expect(Object.keys(graded as object).sort()).toEqual(["accepted", "explanation", "right"]);
      expect(JSON.stringify(graded)).not.toMatch(/fingerprint|itemHash/);
    }
  });

  it("doneCourseIds: the passed courses that are in the content and open to the user, once each", async () => {
    const a = await learner();
    // w09-gone is in the track but no longer in the content; w02-b is not the user's.
    expect(a.doneCourseIds(["w03-c", "w09-gone", "w01-a", "w02-b", "w03-c"])).toEqual([
      "w03-c",
      "w01-a",
    ]);
    expect(a.doneCourseIds([])).toEqual([]);
    const admin = await buildCourseAccess({
      ...noLocks,
      role: async () => "admin",
      trackIds: async () => [],
      store: quizStore(),
    });
    expect(admin.doneCourseIds(["w02-b", "w09-gone"])).toEqual(["w02-b"]);
  });
});

describe("lockOf in the access layer (plan item T1)", () => {
  const passing = (ids: string[]) => vi.fn(async () => ids);
  const locks = (
    role: "learner" | "admin" | null,
    trackIds: string[],
    passedCourseIds = passing([]),
    locksOn = true,
    s = store(),
  ) =>
    buildCourseAccess({
      role: async () => role,
      trackIds: async () => trackIds,
      store: s,
      passedCourseIds,
      locksOn: () => locksOn,
      progress: noLocks.progress,
      latestPass: noLocks.latestPass,
      projects: noLocks.projects,
    });
  const previous = (courseId: string) => ({ kind: "previous-course", courseId });

  it("with the flag on: the first course is open; the next is locked until the one before it, or itself, is passed", async () => {
    expect(await (await locks("learner", ["frontier"])).lockOf("w01-a")).toBeNull();
    expect(await (await locks("learner", ["frontier"])).lockOf("w02-b")).toEqual(previous("w01-a"));
    const afterFirst = await locks("learner", ["frontier"], passing(["w01-a"]));
    expect(await afterFirst.lockOf("w02-b")).toBeNull();
    // Test-out: its own quiz opens a course, with nothing before it passed.
    const testedOut = await locks("learner", ["frontier"], passing(["w02-b"]));
    expect(await testedOut.lockOf("w02-b")).toBeNull();
  });

  it("with the flag off: never a lock, and the passes are not even read", async () => {
    const passed = passing([]);
    const a = await locks("learner", ["frontier", "starter"], passed, false);
    for (const id of ["w01-a", "w02-b", "w03-c"]) expect(await a.lockOf(id)).toBeNull();
    expect(passed).not.toHaveBeenCalled();
  });

  it("an admin is never locked, and nothing is read for one", async () => {
    const passed = passing([]);
    const a = await locks("admin", [], passed);
    for (const id of ["w01-a", "w02-b", "w03-c"]) expect(await a.lockOf(id)).toBeNull();
    expect(passed).not.toHaveBeenCalled();
  });

  it("a course in two enrolled tracks is open when either opens it; phases are read in order", async () => {
    // frontier: w01-a, then (next phase) w02-b. starter: w02-b, w03-c.
    const both = await locks("learner", ["frontier", "starter"]);
    expect(await both.lockOf("w02-b")).toBeNull();
    expect(await both.lockOf("w03-c")).toEqual(previous("w02-b"));
    const frontierOnly = await locks("learner", ["frontier"]);
    expect(await frontierOnly.lockOf("w02-b")).toEqual(previous("w01-a"));
  });

  it("a course the user may not open, or that does not exist, has no lock (it is getCourse's null), and nothing is read", async () => {
    const passed = passing([]);
    const a = await locks("learner", ["frontier"], passed);
    expect(await a.lockOf("w03-c")).toBeNull();
    expect(await a.lockOf("w99-none")).toBeNull();
    expect(passed).not.toHaveBeenCalled();
    expect(await (await locks(null, ["frontier"], passed)).lockOf("w02-b")).toBeNull();
    expect(passed).not.toHaveBeenCalled();
  });

  it("only doneCourseIds counts: a course gone from the content (retired) neither blocks nor unlocks, and its rows are skipped", async () => {
    const s = store();
    s.getTrack.mockImplementation((id: string) =>
      id === "frontier"
        ? {
            visibility: "internal",
            phases: [{ courses: ["w01-a", "w09-gone"] }, { courses: ["w02-b"] }],
          }
        : null,
    );
    // w09-gone is listed but not in the content: w02-b follows w01-a.
    const noneDone = await locks("learner", ["frontier"], passing([]), true, s);
    expect(await noneDone.lockOf("w02-b")).toEqual(previous("w01-a"));
    const goneDone = await locks("learner", ["frontier"], passing(["w09-gone"]), true, s);
    expect(await goneDone.lockOf("w02-b")).toEqual(previous("w01-a"));
    // A pass of a course in a track the learner is not enrolled in counts for nothing.
    const foreign = await locks("learner", ["frontier"], passing(["w03-c"]), true, s);
    expect(await foreign.lockOf("w02-b")).toEqual(previous("w01-a"));
  });

  it("the passes are read once per request, however many locks are asked; a failure to read them fails the question", async () => {
    const passed = passing(["w01-a"]);
    const a = await locks("learner", ["frontier", "starter"], passed);
    await a.lockOf("w02-b");
    await a.lockOf("w03-c");
    await a.lockOf("w02-b");
    expect(passed).toHaveBeenCalledTimes(1);
    const broken = await locks(
      "learner",
      ["frontier"],
      vi.fn(async () => Promise.reject(new Error("database down"))),
    );
    await expect(broken.lockOf("w02-b")).rejects.toThrow("database down");
  });

  it("the quiz is never locked: a locked course's quiz is read and graded as before", async () => {
    const s = store();
    const items = [{ kind: "output", code: "print(1)", answers: ["1"], explanation: "e" }];
    Object.assign(s, { getQuiz: () => ({ locale: "en", sourceLocale: "en", items }) });
    const a = await locks("learner", ["frontier"], passing([]), true, s);
    expect(await a.lockOf("w02-b")).not.toBeNull();
    expect(a.getQuizQuestions("en", "w02-b")?.questions).toEqual([
      { kind: "output", code: "print(1)" },
    ]);
    expect(a.gradeQuiz("en", "w02-b", ["1"])).not.toBeNull();
  });

  it("a lock tells nothing about the course's content: only its kind and the previous course's id", async () => {
    const lock = await (await locks("learner", ["frontier"])).lockOf("w02-b");
    expect(Object.keys(lock ?? {}).sort()).toEqual(["courseId", "kind"]);
  });
});

describe("lessonState: the learner's own state on a lesson, for the lesson page (plan item L1)", () => {
  const row = {
    status: "completed",
    code: "print(1)",
    codeVersion: 4,
    needsRecheck: false,
    changedSinceStarted: false,
  };
  const progress = (found: typeof row | null, counts: Record<string, number>) => {
    const repo = {
      get: vi.fn<(courseId: string, n: number) => Promise<typeof row | null>>(async () => found),
      completedCounts: vi.fn<(ids: readonly string[]) => Promise<Record<string, number>>>(
        async () => counts,
      ),
    };
    return repo;
  };
  type Progress = Parameters<typeof buildCourseAccess>[0]["progress"];
  const withProgress = async (
    repo: ReturnType<typeof progress>,
    {
      role = "learner" as "learner" | "admin",
      trackIds = ["frontier"],
      locksOn = false,
      passed = [] as string[],
    } = {},
  ) =>
    buildCourseAccess({
      passedCourseIds: async () => passed,
      locksOn: () => locksOn,
      role: async () => role,
      trackIds: async () => trackIds,
      store: store(),
      progress: (() => repo) as unknown as Progress,
      latestPass: noLocks.latestPass,
      projects: noLocks.projects,
    });

  it("answers the row's status, code and version and this course's count of completed lessons, and nothing else", async () => {
    // Other courses' counts come first and are larger: only this course's may be read.
    const repo = progress(row, { "w02-b": 9, "w03-c": 7, "w01-a": 3 });
    const state = await (await withProgress(repo)).lessonState("w01-a", 2);
    expect(state).toEqual({ completed: true, code: "print(1)", version: 4, done: 3, note: null });
    expect(repo.get).toHaveBeenCalledWith("w01-a", 2);
    expect(repo.completedCounts).toHaveBeenCalledWith(["w01-a"]);
    // A count that has no entry for this course is 0, whatever the others are.
    const none = await (await withProgress(progress(row, { "w02-b": 9 }))).lessonState("w01-a", 2);
    expect(none?.done).toBe(0);
  });

  it("before any row: not completed, no code, version 0", async () => {
    const state = await (await withProgress(progress(null, {}))).lessonState("w01-a", 2);
    expect(state).toEqual({ completed: false, code: null, version: 0, done: 0, note: null });
    const started = await (
      await withProgress(progress({ ...row, status: "started" }, { "w01-a": 0 }))
    ).lessonState("w01-a", 2);
    expect(started?.completed).toBe(false);
  });

  it("names the note when the exercise changed since: recheck for a completed row, changed for a started one, and never a fingerprint (L3b-2b-3, ruling D2)", async () => {
    const state = async (over: Partial<typeof row>) =>
      (await withProgress(progress({ ...row, ...over }, { "w01-a": 1 }))).lessonState("w01-a", 2);
    expect(await state({ needsRecheck: true })).toEqual({
      completed: true,
      code: "print(1)",
      version: 4,
      done: 1,
      note: "recheck",
    });
    const started = await state({ status: "started", changedSinceStarted: true });
    expect(started).toMatchObject({ completed: false, note: "changed" });
    expect(Object.keys(started ?? {}).sort()).toEqual([
      "code",
      "completed",
      "done",
      "note",
      "version",
    ]);
    expect(await state({ status: "started" })).toMatchObject({ note: null });
    // A row the repository answers with any other field still gives these five keys only.
    const extra = await state({ contentHash: "abc" } as Partial<typeof row>);
    expect(JSON.stringify(extra)).not.toContain("abc");
  });

  it("is null, reading nothing, for a course the user may not open", async () => {
    const repo = progress(row, { "w03-c": 1 });
    expect(await (await withProgress(repo)).lessonState("w03-c", 1)).toBeNull();
    expect(await (await withProgress(repo, { trackIds: [] })).lessonState("w01-a", 1)).toBeNull();
    expect(repo.get).not.toHaveBeenCalled();
    expect(repo.completedCounts).not.toHaveBeenCalled();
  });

  it("is null, reading nothing, for a course the content does not have, even for an admin who may open any", async () => {
    const repo = progress(row, { "w99-none": 1 });
    const admin = await withProgress(repo, { role: "admin" });
    expect(await admin.lessonState("w99-none", 1)).toBeNull();
    expect(repo.get).not.toHaveBeenCalled();
    // The control: the admin's course that exists is read.
    expect(await admin.lessonState("w02-b", 1)).not.toBeNull();
  });

  it("is null, reading nothing, for a locked course, and answers once it is open (security S1 on #126)", async () => {
    const repo = progress(row, { "w02-b": 2 });
    const locked = await withProgress(repo, { locksOn: true });
    expect(await locked.lockOf("w02-b")).not.toBeNull();
    expect(await locked.lessonState("w02-b", 1)).toBeNull();
    expect(repo.get).not.toHaveBeenCalled();
    expect(repo.completedCounts).not.toHaveBeenCalled();
    const open = await withProgress(repo, { locksOn: true, passed: ["w01-a"] });
    expect(await open.lessonState("w02-b", 1)).toMatchObject({ done: 2 });
  });
});

describe("courseState: the learner's own progress in a course, for the course page (plan item K1)", () => {
  const at = new Date("2026-12-07T09:00:00Z");
  const rows = [
    { n: 1, status: "completed" as const, needsRecheck: false, activityAt: at },
    { n: 2, status: "completed" as const, needsRecheck: true, activityAt: at },
  ];
  /** Courses with three lessons each (w03-c has none); the rows are this learner's. */
  const withRows = async ({
    role = "learner" as "learner" | "admin",
    trackIds = ["frontier"],
    locksOn = false,
    passed = [] as string[],
  } = {}) => {
    const s = store();
    s.getCourse.mockImplementation((_locale: string, id: string) =>
      ["w01-a", "w02-b", "w03-c"].includes(id)
        ? ({
            id,
            lessons: id === "w03-c" ? [] : [1, 2, 3].map((n) => ({ n, title: `L${n}` })),
          } as unknown as { id: string })
        : null,
    );
    const forCourse = vi.fn<(courseId: string) => Promise<typeof rows>>(async () => rows);
    const passedCourseIds = vi.fn(async () => passed);
    const access = await buildCourseAccess({
      ...noLocks,
      passedCourseIds,
      locksOn: () => locksOn,
      role: async () => role,
      trackIds: async () => trackIds,
      store: s,
      progress: () => ({ ...noLocks.progress(), forCourse }),
    });
    return { access, forCourse, passedCourseIds };
  };

  it("answers this course's marks, count and Continue from this learner's rows, asking for that course only", async () => {
    const { access, forCourse } = await withRows();
    expect(await access.courseState("w01-a")).toEqual({
      marks: [
        { n: 1, mark: "done" },
        { n: 2, mark: "recheck" },
        { n: 3, mark: "new" },
      ],
      done: 2,
      total: 3,
      finished: null,
      next: 3,
    });
    expect(forCourse).toHaveBeenCalledTimes(1);
    expect(forCourse).toHaveBeenCalledWith("w01-a");
  });

  it("a passed quiz makes the course done, or done by quiz; a pass of another course does not", async () => {
    const byQuiz = await withRows({ passed: ["w01-a"] });
    expect(await byQuiz.access.courseState("w01-a")).toMatchObject({
      finished: "by-quiz",
      done: 2,
      next: null,
    });
    const other = await withRows({ passed: ["w02-b"] });
    expect(await other.access.courseState("w01-a")).toMatchObject({ finished: null, next: 3 });
    // A pass of a course the user may not open counts for nothing.
    const foreign = await withRows({ passed: ["w03-c"] });
    expect(await foreign.access.courseState("w01-a")).toMatchObject({ finished: null });
  });

  it("a course without lessons answers an empty list, and done once its quiz is passed", async () => {
    const { access } = await withRows({ role: "admin", trackIds: [], passed: ["w03-c"] });
    expect(await access.courseState("w03-c")).toEqual({
      marks: [],
      done: 0,
      total: 0,
      finished: "done",
      next: null,
    });
  });

  it("is null, reading nothing, for a course the user may not open or the content does not have", async () => {
    const { access, forCourse, passedCourseIds } = await withRows();
    expect(await access.courseState("w03-c")).toBeNull();
    expect(await access.courseState("w99-none")).toBeNull();
    const admin = await withRows({ role: "admin", trackIds: [] });
    expect(await admin.access.courseState("w99-none")).toBeNull();
    expect(forCourse).not.toHaveBeenCalled();
    expect(admin.forCourse).not.toHaveBeenCalled();
    expect(passedCourseIds).not.toHaveBeenCalled();
  });

  it("is null, reading no row, for a locked course, and answers once it is open", async () => {
    const locked = await withRows({ locksOn: true });
    expect(await locked.access.lockOf("w02-b")).not.toBeNull();
    expect(await locked.access.courseState("w02-b")).toBeNull();
    expect(locked.forCourse).not.toHaveBeenCalled();
    const open = await withRows({ locksOn: true, passed: ["w01-a"] });
    expect(await open.access.courseState("w02-b")).toMatchObject({ done: 2, total: 3 });
    // The passes are read once for the lock and the state together.
    expect(open.passedCourseIds).toHaveBeenCalledTimes(1);
  });
});

describe("projectState: the learner's own checklist of a course, for the project page (plan item J1a)", () => {
  const items = [
    { key: "d01", done: true, href: null },
    { key: "d02", done: true, href: "https://example.test/work" },
  ];
  const withChecklist = async ({
    role = "learner" as "learner" | "admin",
    trackIds = ["frontier"],
    locksOn = false,
    passed = [] as string[],
  } = {}) => {
    const get = vi.fn<(courseId: string) => Promise<typeof items | null>>(async (courseId) =>
      courseId === "w03-c" ? null : items,
    );
    const passedCourseIds = vi.fn(async () => passed);
    const access = await buildCourseAccess({
      ...noLocks,
      passedCourseIds,
      locksOn: () => locksOn,
      role: async () => role,
      trackIds: async () => trackIds,
      store: store(),
      projects: () => ({ get }),
    });
    return { access, get, passedCourseIds };
  };

  it("answers this course's items as the repository reads them, asking for that course only, and whether the course is done", async () => {
    const { access, get } = await withChecklist();
    expect(await access.projectState("w01-a")).toEqual({ items, courseDone: false, next: null });
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith("w01-a");
    const done = await withChecklist({ passed: ["w01-a", "w03-c"] });
    expect(await done.access.projectState("w01-a")).toEqual({
      items,
      courseDone: true,
      next: "w02-b",
    });
    expect(await done.access.projectState("w02-b")).toEqual({
      items,
      courseDone: false,
      next: null,
    });
    // The content has no checklist for the course: nothing to show.
    const admin = await withChecklist({ role: "admin", trackIds: [] });
    expect(await admin.access.projectState("w03-c")).toBeNull();
  });

  it("a done course names the next course of the learner's track not done (P5), or null when every one is done", async () => {
    const first = await withChecklist({ passed: ["w01-a"] });
    expect((await first.access.projectState("w01-a"))?.next).toBe("w02-b");
    // Wraps to the first course not done; with every course of the track done, none.
    const wrap = await withChecklist({ passed: ["w02-b"] });
    expect((await wrap.access.projectState("w02-b"))?.next).toBe("w01-a");
    const all = await withChecklist({ passed: ["w01-a", "w02-b"] });
    expect((await all.access.projectState("w02-b"))?.next).toBeNull();
    // The other enrolled track's order, when only it lists the course.
    const starter = await withChecklist({ trackIds: ["starter"], passed: ["w02-b"] });
    expect((await starter.access.projectState("w02-b"))?.next).toBe("w03-c");
  });

  it("an admin's done course names no next course: the page offers the path (plan item J1b-1a)", async () => {
    const admin = await withChecklist({ role: "admin", trackIds: ["frontier"], passed: ["w01-a"] });
    expect(await admin.access.projectState("w01-a")).toEqual({
      items,
      courseDone: true,
      next: null,
    });
  });

  it("is null, reading nothing, for a course the user may not open or the content does not have", async () => {
    const { access, get, passedCourseIds } = await withChecklist();
    expect(await access.projectState("w03-c")).toBeNull();
    expect(await access.projectState("w99-none")).toBeNull();
    const nobody = await withChecklist({ role: null as unknown as "learner" });
    expect(await nobody.access.projectState("w01-a")).toBeNull();
    expect(get).not.toHaveBeenCalled();
    expect(nobody.get).not.toHaveBeenCalled();
    expect(passedCourseIds).not.toHaveBeenCalled();
  });

  it("is null, reading no row, for a locked course, and answers once it is open", async () => {
    const locked = await withChecklist({ locksOn: true });
    expect(await locked.access.lockOf("w02-b")).not.toBeNull();
    expect(await locked.access.projectState("w02-b")).toBeNull();
    expect(locked.get).not.toHaveBeenCalled();
    const open = await withChecklist({ locksOn: true, passed: ["w01-a"] });
    expect(await open.access.projectState("w02-b")).toEqual({
      items,
      courseDone: false,
      next: null,
    });
    // The passes are read once for the lock and the state together.
    expect(open.passedCourseIds).toHaveBeenCalledTimes(1);
  });
});

describe("lessonsLocale: the one fact of a course's lessons the course page needs besides titles (security S1 on #154)", () => {
  const withScreens = async (role: "learner" | "admin", trackIds: string[]) => {
    const s = store();
    s.getScreens.mockImplementation((_locale: string, id: string) =>
      ["w01-a", "w02-b"].includes(id)
        ? ({
            locale: "uz",
            sourceLocale: "en",
            screens: [{ n: 1, title: "T", conceptHtml: "<p>secret</p>" }],
          } as unknown as { screens: never[] })
        : null,
    );
    return buildCourseAccess({
      ...noLocks,
      role: async () => role,
      trackIds: async () => trackIds,
      store: s,
    });
  };

  it("answers the language the lessons are written in, as a string and nothing else", async () => {
    const a = await withScreens("learner", ["frontier"]);
    expect(a.lessonsLocale("uz", "w01-a")).toBe("en");
  });

  it("is null for a course without lessons, one the user may not open, and one that does not exist", async () => {
    const a = await withScreens("learner", ["frontier"]);
    expect(a.lessonsLocale("uz", "w03-c")).toBeNull();
    expect(a.lessonsLocale("uz", "w99-none")).toBeNull();
    const none = await withScreens("learner", []);
    expect(none.lessonsLocale("uz", "w01-a")).toBeNull();
  });
});
