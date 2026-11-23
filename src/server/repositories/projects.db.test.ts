import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { scratchDatabaseUrl } from "../../../tests/helpers/test-database";

// The `projects` table arrives with the D2 migration; its repository is the second part of
// plan item D2 and extends this file. Here: the table's CHECK constraints at and beyond each
// limit, its unique key, and the cascade. Run with `pnpm test:db`.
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
});
