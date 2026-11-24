import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { scratchDatabaseUrl } from "../../../tests/helpers/test-database";
import { projectsRepo } from "./projects";

// The table's CHECK constraints at and beyond each limit, its unique key and the cascade;
// and what the fake client in projects.test.ts cannot prove of the repository: the merge is
// one statement under parallel saves, one learner never sees another's checklist, keys the
// content no longer has are dropped, and the largest valid checklist fits the table's
// limit. Run with `pnpm test:db`.
describe("the projects table", () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: scratchDatabaseUrl(process.env.DATABASE_URL) }),
  });
  const tag = `d2-projects-${crypto.randomUUID()}`;
  let a = "";

  beforeAll(async () => {
    a = (await db.user.create({ data: { email: `${tag}-a@example.test` } })).id;
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { startsWith: tag } } });
    await db.$disconnect();
  });

  it("the CHECK constraints, the unique key and the cascade", async () => {
    const create = (data: object) =>
      db.project.create({ data: { userId: a, courseId: "w01-course", items: {}, ...data } });
    // `{"k": "x…x"}` is the string's length plus nine characters as jsonb text.
    const refused: object[] = [
      { courseId: "" },
      { courseId: "c".repeat(101) },
      { items: [] },
      { items: "text" },
      { items: { k: "x".repeat(99_992) } },
    ];
    for (const data of refused) {
      await expect(create(data), JSON.stringify(data).slice(0, 60)).rejects.toThrow();
    }
    expect(await db.project.count({ where: { userId: a } })).toBe(0);
    await create({ items: { k: "x".repeat(99_991) } });
    await create({ courseId: "c".repeat(100) });
    await expect(create({})).rejects.toThrow();
    const row = await db.project.findFirstOrThrow({ where: { userId: a } });
    expect(Math.abs(Date.now() - row.createdAt.getTime())).toBeLessThan(60_000);
    expect(Math.abs(Date.now() - row.updatedAt.getTime())).toBeLessThan(60_000);

    const gone = await db.user.create({ data: { email: `${tag}-gone@example.test` } });
    await db.project.create({ data: { userId: gone.id, courseId: "w01-course", items: {} } });
    await db.user.delete({ where: { id: gone.id } });
    expect(await db.project.count({ where: { userId: gone.id } })).toBe(0);
    expect(await db.project.count({ where: { userId: a } })).toBe(2);
  });

  describe("projectsRepo", () => {
    const course = "w01-course";
    // Ids of the longest allowed form, 24 characters (plan item DK1).
    const keys = Array.from({ length: 40 }, (_, i) => `build-${String(i).padStart(18, "0")}`);
    let content: Record<string, { key: string; kind: "build" | "learn" | "ship" }[]>;
    const source = { projectItems: (id: string) => content[id] };
    const repo = (userId: string) => projectsRepo(db, userId, source);
    const link = "https://github.com/learner/project";
    let b = "";

    beforeAll(async () => {
      b = (await db.user.create({ data: { email: `${tag}-b@example.test` } })).id;
    });
    beforeEach(async () => {
      content = {
        [course]: [
          { key: "d01", kind: "learn" },
          ...keys.slice(0, 3).map((key) => ({ key, kind: "build" as const })),
        ],
      };
      await db.project.deleteMany({ where: { userId: { in: [a, b] } } });
    });

    it("saves and merges this learner's items, and reads them back in the content's order", async () => {
      expect((await repo(a).get(course))?.map((item) => item.done)).toEqual([
        false,
        false,
        false,
        false,
      ]);
      await repo(a).save(course, [{ key: "d01", done: true }]);
      const saved = await repo(a).save(course, [{ key: keys[1]!, done: true, href: link }]);
      expect(saved).toEqual([
        { key: "d01", done: true, href: null },
        { key: keys[0], done: false, href: null },
        { key: keys[1], done: true, href: link },
        { key: keys[2], done: false, href: null },
      ]);
      expect(await repo(a).get(course)).toEqual(saved);
      // Unticking a linked item replaces it: the link goes with the tick.
      await repo(a).save(course, [{ key: keys[1]!, done: false }]);
      expect((await repo(a).get(course))?.[2]).toEqual({ key: keys[1], done: false, href: null });
      // The other learner has their own checklist.
      expect((await repo(b).get(course))?.some((item) => item.done)).toBe(false);
      await repo(b).save(course, [{ key: keys[2]!, done: true }]);
      expect((await repo(a).get(course))?.[3]?.done).toBe(false);
      expect(await db.project.count({ where: { userId: a } })).toBe(1);
    });

    it("a key the content no longer has is not read, and is dropped from the row at the next save", async () => {
      await repo(a).save(course, [
        { key: keys[0]!, done: true, href: link },
        { key: keys[1]!, done: true },
      ]);
      // The first build item is removed and another added, with the next unused id.
      content[course] = [
        { key: "d01", kind: "learn" },
        { key: "d05", kind: "build" },
        { key: keys[1]!, kind: "build" },
      ];
      const read = await repo(a).get(course);
      expect(read?.map((item) => item.key)).toEqual(["d01", "d05", keys[1]]);
      expect(JSON.stringify(read)).not.toContain(keys[0]);
      expect(
        Object.keys((await db.project.findFirstOrThrow({ where: { userId: a } })).items as object),
      ).toContain(keys[0]);
      await repo(a).save(course, [{ key: "d01", done: true }]);
      const stored = (await db.project.findFirstOrThrow({ where: { userId: a } })).items as object;
      expect(Object.keys(stored).sort()).toEqual([keys[1], "d01"].sort());
    });

    it("an item whose kind changes from build to learn keeps its tick and returns no link", async () => {
      await repo(a).save(course, [{ key: keys[0]!, done: true, href: link }]);
      content[course] = [
        { key: "d01", kind: "learn" },
        { key: keys[0]!, kind: "learn" },
      ];
      expect((await repo(a).get(course))?.[1]).toEqual({ key: keys[0], done: true, href: null });
      content[course] = [{ key: keys[0]!, kind: "ship" }];
      expect((await repo(a).get(course))?.[0]).toEqual({ key: keys[0], done: true, href: link });
    });

    it("a stored old title-hash key is not read, and is removed at the next save", async () => {
      await db.project.create({
        data: {
          userId: a,
          courseId: course,
          items: { "build-0123456789ab": { done: true, href: link }, d01: { done: true } },
        },
      });
      expect((await repo(a).get(course))?.map((item) => item.done)).toEqual([
        true,
        false,
        false,
        false,
      ]);
      expect(JSON.stringify(await repo(a).get(course))).not.toContain("build-0123456789ab");
      await repo(a).save(course, [{ key: keys[0]!, done: true }]);
      const stored = (await db.project.findFirstOrThrow({ where: { userId: a } })).items as object;
      expect(Object.keys(stored).sort()).toEqual(["d01", keys[0]].sort());
    });

    it("forty parallel saves of forty different items keep every one", async () => {
      content[course] = keys.map((key) => ({ key, kind: "build" as const }));
      await Promise.all(keys.map((key) => repo(a).save(course, [{ key, done: true }])));
      const read = await repo(a).get(course);
      expect(read?.filter((item) => item.done)).toHaveLength(40);
      expect(await db.project.count({ where: { userId: a } })).toBe(1);
    });

    it("the largest valid checklist, saved through the repository, fits the table's limit", async () => {
      content[course] = keys.map((key) => ({ key, kind: "build" as const }));
      // 2,000 characters after parsing, each one that needs no escaping in JSON.
      const longest = `https://example.test/${"a".repeat(1979)}`;
      expect(longest).toHaveLength(2000);
      await repo(a).save(
        course,
        keys.map((key) => ({ key, done: true, href: longest })),
      );
      const [{ size }] = await db.$queryRaw<[{ size: number }]>`
        SELECT char_length("items"::text) AS "size" FROM "projects" WHERE "user_id" = ${a}`;
      expect(keys.every((key) => key.length === 24)).toBe(true);
      expect(size).toBeLessThan(100_000);
      expect(size).toBeGreaterThan(80_000);
      // Characters that JSON would escape never reach the row: the parser encodes them, and
      // a backslash is refused.
      const parsed = (
        await repo(a).save(course, [
          { key: keys[0]!, done: true, href: 'https://example.test/"<>' },
        ])
      )[0]?.href;
      expect(parsed).toBe("https://example.test/%22%3C%3E");
    });
  });
});
