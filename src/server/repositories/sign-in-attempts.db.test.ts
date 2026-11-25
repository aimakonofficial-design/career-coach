import { createHash, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { scratchDatabaseUrl } from "../../../tests/helpers/test-database";
import { signInAttemptsRepo } from "./sign-in-attempts";

// What the mocked client in sign-in-attempts.test.ts cannot prove: the upsert is atomic
// under parallel hits, the kinds and windows count apart, the clean-up removes only rows a
// day old, and the migration's CHECK constraints hold. Run with `pnpm test:db`.
describe("signInAttemptsRepo against a real database", () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: scratchDatabaseUrl(process.env.DATABASE_URL) }),
  });
  const keys: string[] = [];
  const newKey = () => {
    const key = createHash("sha256").update(randomUUID()).digest("hex");
    keys.push(key);
    return key;
  };

  afterAll(async () => {
    await db.signInAttempt.deleteMany({ where: { keyHash: { in: keys } } });
    await db.$disconnect();
  });

  it("20 parallel hits on one key and window with limit 3: exactly 3 allowed, count 20", async () => {
    const key = newKey();
    const at = new Date("2026-11-24T09:07:42.500Z");
    const repo = signInAttemptsRepo(db);
    const results = await Promise.all(
      Array.from({ length: 20 }, () => repo.hit("address", key, 3, 900, at)),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(3);
    expect(results.map((r) => r.count).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
    for (const r of results) expect(r.retryAt.toISOString()).toBe("2026-11-24T09:15:00.000Z");

    const rows = await db.signInAttempt.findMany({ where: { keyHash: key } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "address", count: 20 });
    expect(rows[0]?.windowStart.toISOString()).toBe("2026-11-24T09:00:00.000Z");
    expect(Math.abs(Date.now() - (rows[0]?.createdAt.getTime() ?? 0))).toBeLessThan(60_000);
    expect(Math.abs(Date.now() - (rows[0]?.updatedAt.getTime() ?? 0))).toBeLessThan(60_000);

    // Another kind, another window length and the next window count on their own.
    expect((await repo.hit("ip", key, 3, 900, at)).count).toBe(1);
    expect((await repo.hit("address", key, 3, 86_400, at)).count).toBe(1);
    expect((await repo.hit("address", key, 3, 900, new Date("2026-11-24T09:15:00Z"))).count).toBe(
      1,
    );
  });

  it("the sweep deletes rows whose window started more than a day earlier, and only those", async () => {
    const [old, recent, hit] = [newKey(), newKey(), newKey()];
    const repo = signInAttemptsRepo(db);
    await repo.hit("ip", old, 10, 3600, new Date("2026-11-20T08:00:00Z"));
    await repo.hit("ip", recent, 10, 3600, new Date("2026-11-23T10:00:00Z"));
    await repo.hit("global", hit, 10, 3600, new Date("2026-11-24T09:30:00Z"));
    expect(await db.signInAttempt.count({ where: { keyHash: old } })).toBe(1);
    await repo.sweep(new Date("2026-11-24T09:30:00Z"));
    const left = await db.signInAttempt.findMany({
      where: { keyHash: { in: [old, recent, hit] } },
    });
    expect(left.map((row) => row.keyHash).sort()).toEqual([recent, hit].sort());
  });

  it("holds the migration's CHECK constraints: a hash only, and a count of at least one", async () => {
    const windowStart = new Date("2026-11-24T09:00:00Z");
    for (const keyHash of ["someone@example.test", "203.0.113.7", "AB".repeat(32)]) {
      await expect(
        db.signInAttempt.create({ data: { keyHash, kind: "address", windowStart, count: 1 } }),
        keyHash,
      ).rejects.toThrow();
    }
    await expect(
      db.signInAttempt.create({ data: { keyHash: newKey(), kind: "ip", windowStart, count: 0 } }),
    ).rejects.toThrow();
  });
});
