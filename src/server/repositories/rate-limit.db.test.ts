import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { rateLimitRepo } from "./rate-limit";

// A real-database test of the atomic upsert. The database test runner (`pnpm test:db`)
// arrives with plan item D1; until then this file runs only when asked for, against a
// scratch or development database, and is not part of CI:
//   RUN_DB_TESTS=1 DATABASE_URL=postgresql://…/something_test pnpm exec vitest run \
//     src/server/repositories/rate-limit.db.test.ts
// This file reads process.env itself because it decides whether a test may run at all;
// it is not application code.
const url = process.env.DATABASE_URL ?? "";
const name = url.split("?")[0]?.split("/").pop() ?? "";
const enabled = process.env.RUN_DB_TESTS === "1" && /(_test|_ci|_dev)$/.test(name);

describe.skipIf(!enabled)("rateLimitRepo against a real database", () => {
  const db = enabled
    ? new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) })
    : (undefined as unknown as PrismaClient);
  const email = `s1-rate-limit-${crypto.randomUUID()}@example.test`;

  afterAll(async () => {
    await db.user.deleteMany({ where: { email } });
    await db.$disconnect();
  });

  it("20 parallel hits on one window with limit 5: exactly 5 allowed, count 20", async () => {
    const user = await db.user.create({ data: { email } });
    const other = await db.user.create({ data: { email: `other-${email}` } });
    try {
      const at = new Date("2026-11-21T10:00:42.500Z");
      const repo = rateLimitRepo(db, user.id);
      // An old window of this user and one of another user, to see what the clean-up takes.
      await rateLimitRepo(db, user.id).hit("old", 5, 60, new Date("2026-11-19T10:00:00Z"));
      await rateLimitRepo(db, other.id).hit("old", 5, 60, new Date("2026-11-19T10:00:00Z"));

      const results = await Promise.all(
        Array.from({ length: 20 }, () => repo.hit("parallel", 5, 60, at)),
      );
      expect(results.filter((r) => r.allowed)).toHaveLength(5);
      expect(results.filter((r) => !r.allowed)).toHaveLength(15);
      for (const r of results) expect(r.retryAt.toISOString()).toBe("2026-11-21T10:01:00.000Z");

      const rows = await db.rateLimit.findMany({ where: { userId: user.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ bucket: "parallel", count: 20 });
      // The window is stored as the instant it is, whatever the session's time zone.
      expect(rows[0]?.windowStart.toISOString()).toBe("2026-11-21T10:00:00.000Z");
      expect(Math.abs(Date.now() - (rows[0]?.updatedAt.getTime() ?? 0))).toBeLessThan(60_000);
      expect(Math.abs(Date.now() - (rows[0]?.createdAt.getTime() ?? 0))).toBeLessThan(60_000);

      // Another bucket and the next window count on their own.
      expect((await repo.hit("another", 5, 60, at)).allowed).toBe(true);
      expect((await repo.hit("parallel", 5, 60, new Date("2026-11-21T10:01:00Z"))).allowed).toBe(
        true,
      );
      // The other user's old window is still there.
      expect(await db.rateLimit.count({ where: { userId: other.id } })).toBe(1);

      // The CHECK constraints of the migration.
      await expect(
        db.rateLimit.create({ data: { userId: user.id, bucket: "", windowStart: at, count: 1 } }),
      ).rejects.toThrow();
      await expect(
        db.rateLimit.create({ data: { userId: user.id, bucket: "c", windowStart: at, count: 0 } }),
      ).rejects.toThrow();

      // Deleting the user removes the rows.
      await db.user.delete({ where: { id: user.id } });
      expect(await db.rateLimit.count({ where: { userId: user.id } })).toBe(0);
    } finally {
      await db.user.deleteMany({ where: { email: `other-${email}` } });
    }
  }, 30_000);
});
