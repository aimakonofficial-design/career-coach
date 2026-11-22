import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { scratchDatabaseUrl } from "../../../tests/helpers/test-database";
import { practiceCodeRepo } from "./practice-code";

// What the fake client in practice-code.test.ts cannot prove: the save is one atomic
// statement under parallel writes, the migration's CHECK constraints and unique key hold,
// one learner never sees another's code, and deleting a user removes it. Run with
// `pnpm test:db` (a database whose name ends in _test or _ci; any other is refused).
describe("practiceCodeRepo against a real database", () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: scratchDatabaseUrl(process.env.DATABASE_URL) }),
  });
  const tag = `d1-practice-${crypto.randomUUID()}`;
  const course = "w01-course";
  let content: Record<string, string[]>;
  const fingerprints = { practiceTask: (id: string, k: number) => content[id]?.[k - 1] };
  let a = "";
  let b = "";
  const repo = (userId: string) => practiceCodeRepo(db, userId, fingerprints);
  const row = (userId: string, k: number) =>
    db.practiceCode.findUniqueOrThrow({
      where: { userId_courseId_taskIndex: { userId, courseId: course, taskIndex: k } },
    });

  beforeAll(async () => {
    a = (await db.user.create({ data: { email: `${tag}-a@example.test` } })).id;
    b = (await db.user.create({ data: { email: `${tag}-b@example.test` } })).id;
  });
  beforeEach(async () => {
    content = { [course]: ["task-one", "task-two"] };
    await db.practiceCode.deleteMany({ where: { userId: { in: [a, b] } } });
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { email: { startsWith: tag } } });
    await db.$disconnect();
  });

  it("saves code per learner and task, refuses a stale save, and says when the task changed", async () => {
    expect(await repo(a).get(course, 1)).toBeNull();
    expect(await repo(a).save(course, 1, "x = 1", 0)).toEqual({ saved: true, version: 1 });
    expect(await repo(a).save(course, 1, "x = 2", 1)).toEqual({ saved: true, version: 2 });
    expect(await repo(a).save(course, 1, "stale", 1)).toEqual({
      saved: false,
      version: 2,
      code: "x = 2",
    });
    expect(await repo(a).save(course, 2, "second", 0)).toEqual({ saved: true, version: 1 });
    expect(await repo(b).get(course, 1)).toBeNull();
    expect(await repo(b).save(course, 1, "theirs", 0)).toEqual({ saved: true, version: 1 });

    const mine = await repo(a).get(course, 1);
    expect(mine).toMatchObject({ code: "x = 2", codeVersion: 2, changed: false });
    expect(Object.keys(mine ?? {}).sort()).toEqual(["changed", "code", "codeVersion", "updatedAt"]);
    expect(Math.abs(Date.now() - (mine?.updatedAt.getTime() ?? 0))).toBeLessThan(60_000);
    expect(Math.abs(Date.now() - (await row(a, 1)).createdAt.getTime())).toBeLessThan(60_000);
    expect((await repo(b).get(course, 1))?.code).toBe("theirs");

    // The task changes: the saved code is offered as code for a changed task, until saved again.
    content[course]![0] = "task-one-changed";
    const changed = await repo(a).get(course, 1);
    expect(changed).toMatchObject({ code: "x = 2", changed: true });
    expect(JSON.stringify([mine, changed])).not.toMatch(/task-|[hH]ash/);
    expect((await row(a, 1)).contentHash).toBe("task-one");
    await repo(a).save(course, 1, "x = 3", 2);
    expect((await row(a, 1)).contentHash).toBe("task-one-changed");
    expect((await repo(a).get(course, 1))?.changed).toBe(false);

    // A task that is not in the content is neither written nor read.
    await expect(repo(a).save(course, 3, "x", 0)).rejects.toThrow(/no such task/);
    await expect(repo(a).save("w99-none", 1, "x", 0)).rejects.toThrow(/no such task/);
    content[course] = ["task-one-changed"];
    expect(await repo(a).get(course, 2)).toBeNull();
  });

  it("parallel first saves store one row and one of them", async () => {
    const saves = await Promise.all(
      Array.from({ length: 8 }, (_, i) => repo(a).save(course, 1, `code ${i}`, 0)),
    );
    expect(saves.filter((s) => s.saved)).toHaveLength(1);
    const stored = await row(a, 1);
    expect(stored.codeVersion).toBe(1);
    for (const s of saves) {
      if (!s.saved) expect(s).toEqual({ saved: false, version: 1, code: stored.code });
    }
    expect(await db.practiceCode.count({ where: { userId: a } })).toBe(1);
    // The unique key itself.
    await expect(
      db.practiceCode.create({
        data: {
          userId: a,
          courseId: course,
          taskIndex: 1,
          contentHash: "h",
          code: "",
          codeVersion: 1,
        },
      }),
    ).rejects.toThrow();
  });

  it("the migration's CHECK constraints, and the cascade", async () => {
    const base = {
      userId: a,
      courseId: course,
      taskIndex: 1,
      contentHash: "h",
      code: "",
      codeVersion: 1,
    };
    const create = (data: object) => db.practiceCode.create({ data: { ...base, ...data } });
    const refused: object[] = [
      { taskIndex: 0 },
      { taskIndex: 10_000 },
      { courseId: "" },
      { courseId: "c".repeat(101) },
      { contentHash: "" },
      { contentHash: "h".repeat(65) },
      { codeVersion: 0 },
      { code: "x".repeat(50_001) },
    ];
    for (const data of refused) {
      await expect(create(data), JSON.stringify(data).slice(0, 60)).rejects.toThrow();
    }
    expect(await db.practiceCode.count({ where: { userId: a } })).toBe(0);
    await create({ taskIndex: 9999, code: "x".repeat(50_000), contentHash: "h".repeat(64) });
    await expect(repo(a).save(course, 1, "x".repeat(50_001), 0)).rejects.toThrow();

    const gone = await db.user.create({ data: { email: `${tag}-gone@example.test` } });
    await repo(gone.id).save(course, 1, "x", 0);
    await db.user.delete({ where: { id: gone.id } });
    expect(await db.practiceCode.count({ where: { userId: gone.id } })).toBe(0);
    expect(await db.practiceCode.count({ where: { userId: a } })).toBe(1);
  });
});
