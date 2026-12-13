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
      // Unticking a linked item keeps its link (decision 0027, P3).
      await repo(a).save(course, [{ key: keys[1]!, done: false }]);
      expect((await repo(a).get(course))?.[2]).toEqual({ key: keys[1], done: false, href: link });
      // The other learner has their own checklist.
      expect((await repo(b).get(course))?.some((item) => item.done)).toBe(false);
      await repo(b).save(course, [{ key: keys[2]!, done: true }]);
      expect((await repo(a).get(course))?.[3]?.done).toBe(false);
      expect(await db.project.count({ where: { userId: a } })).toBe(1);
    });

    it("a change sets only the fields it names: a link ticks, an untick keeps the link, clearing the link keeps the tick (P3)", async () => {
      const item = async () => (await repo(a).get(course))?.[1];
      await repo(a).save(course, [{ key: keys[0]!, href: ` ${link}\n` }]);
      expect(await item()).toEqual({ key: keys[0], done: true, href: link });
      await repo(a).save(course, [{ key: keys[0]!, done: false }]);
      expect(await item()).toEqual({ key: keys[0], done: false, href: link });
      await repo(a).save(course, [{ key: keys[0]!, done: true }]);
      await repo(a).save(course, [{ key: keys[0]!, href: null }]);
      expect(await item()).toEqual({ key: keys[0], done: true, href: null });
      // The cleared link is gone from the row, not stored as null.
      const stored = (await db.project.findFirstOrThrow({ where: { userId: a } })).items;
      expect(stored).toEqual({ [keys[0]!]: { done: true } });
      // A link with an untick in one change is refused, and changes nothing.
      await expect(
        repo(a).save(course, [{ key: keys[0]!, done: false, href: link }]),
      ).rejects.toMatchObject({ outcome: "invalid" });
      expect(await item()).toEqual({ key: keys[0], done: true, href: null });
      // Clearing a link on a first save, with no row yet, stores no null either.
      await repo(b).save(course, [{ key: keys[2]!, href: null }]);
      expect((await db.project.findFirstOrThrow({ where: { userId: b } })).items).toEqual({
        [keys[2]!]: {},
      });
      expect((await repo(b).get(course))?.[3]).toEqual({ key: keys[2], done: false, href: null });
    });

    it("parallel saves of two fields of the same item both survive, round after round", async () => {
      const other = "https://example.test/other";
      for (let round = 0; round < 20; round += 1) {
        await repo(a).save(course, [{ key: keys[0]!, href: link }]);
        await repo(a).save(course, [{ key: keys[0]!, done: false }]);
        // A tick and a cleared link at once: whichever runs second keeps the first one's field.
        await Promise.all([
          repo(a).save(course, [{ key: keys[0]!, done: true }]),
          repo(a).save(course, [{ key: keys[0]!, href: null }]),
          repo(a).save(course, [{ key: keys[1]!, href: other }]),
        ]);
        expect((await repo(a).get(course))?.slice(1, 3), `round ${round}`).toEqual([
          { key: keys[0], done: true, href: null },
          { key: keys[1], done: true, href: other },
        ]);
        await repo(a).save(course, [{ key: keys[1]!, done: false, href: null }]);
      }
      expect(await db.project.count({ where: { userId: a } })).toBe(1);
    });

    it("a link stored before the 500 limit (501 to 2,000 characters) still reads, unticks and clears; replacing it takes 500 or fewer", async () => {
      const older = `https://example.test/${"a".repeat(1979)}`;
      expect(older).toHaveLength(2000);
      await db.project.create({
        data: { userId: a, courseId: course, items: { [keys[0]!]: { done: true, href: older } } },
      });
      const item = async () => (await repo(a).get(course))?.[1];
      expect(await item()).toEqual({ key: keys[0], done: true, href: older });
      await repo(a).save(course, [{ key: keys[0]!, done: false }]);
      expect(await item()).toEqual({ key: keys[0], done: false, href: older });
      for (const typed of [older, `https://example.test/${"a".repeat(480)}`]) {
        await expect(repo(a).save(course, [{ key: keys[0]!, href: typed }])).rejects.toMatchObject({
          outcome: "invalid",
        });
      }
      expect(await item()).toEqual({ key: keys[0], done: false, href: older });
      const shorter = `https://example.test/${"a".repeat(479)}`;
      expect(shorter).toHaveLength(500);
      await repo(a).save(course, [{ key: keys[0]!, href: shorter }]);
      expect(await item()).toEqual({ key: keys[0], done: true, href: shorter });
      await db.project.update({
        where: { userId_courseId: { userId: a, courseId: course } },
        data: { items: { [keys[0]!]: { done: true, href: older } } },
      });
      await repo(a).save(course, [{ key: keys[0]!, href: null }]);
      expect(await item()).toEqual({ key: keys[0], done: true, href: null });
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
      // 355 code points typed, within the 500; 2,000 characters after parsing, each one that
      // needs no escaping in JSON.
      const typed = `https://example.test/${"é".repeat(329)}aaaaa`;
      const longest = new URL(typed).href;
      expect([[...typed].length, longest.length]).toEqual([355, 2000]);
      const saved = await repo(a).save(
        course,
        keys.map((key) => ({ key, done: true, href: typed })),
      );
      expect(saved.every((item) => item.href === longest)).toBe(true);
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
