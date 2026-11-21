import { describe, expect, it, vi } from "vitest";
import { rateLimitRepo } from "./rate-limit";

type Db = Parameters<typeof rateLimitRepo>[0];

/** A client that records the one raw statement and the clean-up, and answers a count. */
function fakeDb(count = 1) {
  const $queryRaw = vi.fn(async (...[]: [TemplateStringsArray, ...unknown[]]) => [{ count }]);
  const rateLimit = { deleteMany: vi.fn(async (...[]: [{ where: unknown }]) => ({ count: 0 })) };
  return { db: { $queryRaw, rateLimit } as unknown as Db, $queryRaw, rateLimit };
}

const at = new Date("2026-11-21T10:00:42.500Z");

describe("rateLimitRepo", () => {
  it("refuses to run without a user id", () => {
    expect(() => rateLimitRepo(fakeDb().db, "")).toThrow();
  });

  it("counts a hit in one statement whose every value is a bound parameter", async () => {
    const { db, $queryRaw } = fakeDb();
    await rateLimitRepo(db, "u1").hit("markRead", 30, 60, at);
    expect($queryRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = $queryRaw.mock.calls[0]!;
    const sql = strings.join("?");
    expect(sql).toMatch(/INSERT INTO "rate_limits"/);
    expect(sql).toMatch(/ON CONFLICT \("user_id", "bucket", "window_start"\) DO UPDATE/);
    expect(sql).toMatch(/SET "count" = "rate_limits"\."count" \+ 1/);
    expect(sql).toMatch(/RETURNING "count"/);
    // Nothing from the caller is written into the statement's text.
    for (const text of ["u1", "markRead", "2026"]) expect(sql).not.toContain(text);
    expect(values).toContain("u1");
    expect(values).toContain("markRead");
    // The window is the caller's time, floored to the window's length.
    expect(values).toContainEqual(new Date("2026-11-21T10:00:00.000Z"));
    expect(values).not.toContainEqual(at);
  });

  it("allows up to the limit and refuses above it, until the window's end", async () => {
    const end = "2026-11-21T10:01:00.000Z";
    for (const [count, allowed] of [
      [1, true],
      [5, true],
      [6, false],
      [400, false],
    ] as const) {
      const result = await rateLimitRepo(fakeDb(count).db, "u1").hit("b", 5, 60, at);
      expect(result.allowed, String(count)).toBe(allowed);
      expect(result.retryAt.toISOString()).toBe(end);
    }
  });

  it("floors the time to the window, whatever its length", async () => {
    const start = async (windowSeconds: number, when: Date) => {
      const { db, $queryRaw } = fakeDb();
      const { retryAt } = await rateLimitRepo(db, "u1").hit("b", 1, windowSeconds, when);
      const values = $queryRaw.mock.calls[0]!.slice(1);
      const dates = values.filter((value): value is Date => value instanceof Date);
      expect(dates).toHaveLength(1);
      return [dates[0]!.toISOString(), retryAt.toISOString()];
    };
    expect(await start(3600, at)).toEqual(["2026-11-21T10:00:00.000Z", "2026-11-21T11:00:00.000Z"]);
    expect(await start(60, new Date("2026-11-21T10:00:59.999Z"))).toEqual([
      "2026-11-21T10:00:00.000Z",
      "2026-11-21T10:01:00.000Z",
    ]);
    expect(await start(60, new Date("2026-11-21T10:01:00.000Z"))).toEqual([
      "2026-11-21T10:01:00.000Z",
      "2026-11-21T10:02:00.000Z",
    ]);
    expect(await start(86_400, at)).toEqual([
      "2026-11-21T00:00:00.000Z",
      "2026-11-22T00:00:00.000Z",
    ]);
  });

  it("removes this user's windows older than a day, and no one else's", async () => {
    const { db, rateLimit } = fakeDb();
    await rateLimitRepo(db, "u1").hit("b", 5, 60, at);
    expect(rateLimit.deleteMany).toHaveBeenCalledTimes(1);
    expect(rateLimit.deleteMany.mock.calls[0]?.[0]).toEqual({
      where: { userId: "u1", windowStart: { lt: new Date("2026-11-20T10:00:42.500Z") } },
    });
  });

  it("refuses an empty or oversized bucket, a bad limit or window, and an invalid time", async () => {
    const { db, $queryRaw, rateLimit } = fakeDb();
    const repo = rateLimitRepo(db, "u1");
    await expect(repo.hit("", 5, 60, at)).rejects.toThrow(/bucket/);
    await expect(repo.hit("x".repeat(101), 5, 60, at)).rejects.toThrow(/bucket/);
    for (const limit of [0, -1, 1.5, Number.NaN]) {
      await expect(repo.hit("b", limit, 60, at), String(limit)).rejects.toThrow(/limit/);
    }
    // A window longer than a day would be removed by the clean-up while it is still open.
    for (const seconds of [0, -60, 0.5, 86_401, Number.POSITIVE_INFINITY]) {
      await expect(repo.hit("b", 5, seconds, at), String(seconds)).rejects.toThrow(/window/);
    }
    await expect(repo.hit("b", 5, 60, new Date(Number.NaN))).rejects.toThrow(/time/);
    expect($queryRaw).not.toHaveBeenCalled();
    expect(rateLimit.deleteMany).not.toHaveBeenCalled();
    await expect(repo.hit("x".repeat(100), 1, 86_400, at)).resolves.toMatchObject({
      allowed: true,
    });
  });

  it("fails, and does not allow, when the statement returns no row", async () => {
    const { db, $queryRaw } = fakeDb();
    $queryRaw.mockResolvedValueOnce([]);
    await expect(rateLimitRepo(db, "u1").hit("b", 5, 60, at)).rejects.toThrow();
  });
});
