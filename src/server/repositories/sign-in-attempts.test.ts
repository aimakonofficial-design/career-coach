import { describe, expect, it, vi } from "vitest";
import { signInAttemptsRepo } from "./sign-in-attempts";

type Db = Parameters<typeof signInAttemptsRepo>[0];

/** A client that records the one raw statement and the clean-up, and answers a count. */
function fakeDb(count: unknown = 1) {
  const $queryRaw = vi.fn(async (...[]: [TemplateStringsArray, ...unknown[]]) => [{ count }]);
  const signInAttempt = {
    deleteMany: vi.fn(async (...[]: [{ where: unknown }]) => ({ count: 0 })),
  };
  return { db: { $queryRaw, signInAttempt } as unknown as Db, $queryRaw, signInAttempt };
}

const key = "ab".repeat(32);
const at = new Date("2026-11-24T09:07:42.500Z");

describe("signInAttemptsRepo", () => {
  it("counts a hit in one statement whose every value is a bound parameter", async () => {
    const { db, $queryRaw } = fakeDb();
    await signInAttemptsRepo(db).hit("address", key, 3, 900, at);
    expect($queryRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = $queryRaw.mock.calls[0]!;
    const sql = strings.join("?");
    expect(sql).toMatch(/INSERT INTO "sign_in_attempts"/);
    expect(sql).toMatch(/ON CONFLICT \("key_hash", "kind", "window_start"\) DO UPDATE/);
    expect(sql).toMatch(/SET "count" = "sign_in_attempts"\."count" \+ 1/);
    expect(sql).toMatch(/RETURNING "count"/);
    for (const text of [key, "address", "2026"]) expect(sql).not.toContain(text);
    expect(values).toContain(key);
    expect(values).toContain("address");
    expect(values).toContainEqual(new Date("2026-11-24T09:00:00.000Z"));
  });

  it("allows up to the limit and refuses above it, until the window's end, and says the count", async () => {
    for (const [count, allowed] of [
      [1, true],
      [3, true],
      [4, false],
      [90, false],
    ] as const) {
      const result = await signInAttemptsRepo(fakeDb(count).db).hit("ip", key, 3, 3600, at);
      expect(result).toEqual({ allowed, count, retryAt: new Date("2026-11-24T10:00:00.000Z") });
    }
    const day = await signInAttemptsRepo(fakeDb().db).hit("address", key, 10, 86_400, at);
    expect(day.retryAt.toISOString()).toBe("2026-11-25T00:00:00.000Z");
  });

  it("a hit deletes nothing; the sweep deletes every row whose window started more than a day before", async () => {
    const { db, signInAttempt } = fakeDb();
    await signInAttemptsRepo(db).hit("global", key, 200, 3600, at);
    expect(signInAttempt.deleteMany).not.toHaveBeenCalled();
    await signInAttemptsRepo(db).sweep(at);
    expect(signInAttempt.deleteMany).toHaveBeenCalledWith({
      where: { windowStart: { lt: new Date("2026-11-23T09:07:42.500Z") } },
    });
  });

  it("refuses a key that is not a hash, an unknown kind, a bad limit, window or time", async () => {
    const repo = signInAttemptsRepo(fakeDb().db);
    for (const bad of ["", "AB".repeat(32), "ab".repeat(31), "someone@example.test", `${key}0`]) {
      await expect(repo.hit("address", bad, 3, 900, at), bad).rejects.toThrow(/hash/);
    }
    await expect(repo.hit("user" as "ip", key, 3, 900, at)).rejects.toThrow(/kind/);
    for (const limit of [0, -1, 1.5, Number.NaN]) {
      await expect(repo.hit("ip", key, limit, 900, at)).rejects.toThrow(/limit/);
    }
    for (const window of [0, 86_401, 1.5]) {
      await expect(repo.hit("ip", key, 3, window, at)).rejects.toThrow(/window/);
    }
    await expect(repo.hit("ip", key, 3, 900, new Date(Number.NaN))).rejects.toThrow(/time/);
  });

  it("throws when the database returns no count", async () => {
    await expect(signInAttemptsRepo(fakeDb("1").db).hit("ip", key, 3, 900, at)).rejects.toThrow(
      /count/,
    );
  });
});
