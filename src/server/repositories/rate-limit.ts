import type { PrismaClient } from "@/generated/prisma/client";

type Db = Pick<PrismaClient, "$queryRaw" | "rateLimit">;

const DAY_SECONDS = 86_400;

/**
 * Flood control scoped to one user id: counts this user's hits on a bucket in fixed
 * windows. There is deliberately nothing here that reads or resets another user's counts.
 */
export function rateLimitRepo(db: Db, userId: string) {
  if (!userId) throw new Error("rateLimitRepo requires a user id");
  return {
    /**
     * Counts one hit and says whether it is within `limit` for the window that contains
     * `at`. The count is one atomic statement (an upsert that increments and returns), so
     * parallel hits cannot both read the same count. `at` is the caller's clock
     * (`clock.now()`), not the database's, so tests can fix it. `bucket` is a name chosen
     * by server code, never text from a request.
     */
    async hit(
      bucket: string,
      limit: number,
      windowSeconds: number,
      at: Date,
    ): Promise<{ allowed: boolean; retryAt: Date }> {
      if (bucket.length < 1 || bucket.length > 100) {
        throw new Error("rateLimitRepo: bucket must be 1 to 100 characters");
      }
      if (!Number.isInteger(limit) || limit < 1) {
        throw new Error("rateLimitRepo: limit must be a positive whole number");
      }
      // Longer than a day, and the clean-up below would remove a window that is still open.
      if (!Number.isInteger(windowSeconds) || windowSeconds < 1 || windowSeconds > DAY_SECONDS) {
        throw new Error("rateLimitRepo: window must be 1 to 86400 whole seconds");
      }
      if (Number.isNaN(at.getTime())) throw new Error("rateLimitRepo: time is not a valid date");

      const windowMs = windowSeconds * 1000;
      const windowStart = new Date(Math.floor(at.getTime() / windowMs) * windowMs);
      // Raw SQL because the increment and the read must be one statement. Every value is a
      // bound parameter of the tagged template; nothing is interpolated into the text.
      // The columns hold UTC without a zone, as Prisma writes them, whatever the session's.
      const rows = await db.$queryRaw<{ count: number }[]>`
        INSERT INTO "rate_limits"
          ("id", "user_id", "bucket", "window_start", "count", "created_at", "updated_at")
        VALUES (${crypto.randomUUID()}, ${userId}, ${bucket}, ${windowStart}, 1,
          timezone('UTC', now()), timezone('UTC', now()))
        ON CONFLICT ("user_id", "bucket", "window_start") DO UPDATE
          SET "count" = "rate_limits"."count" + 1, "updated_at" = timezone('UTC', now())
        RETURNING "count"`;
      const count = rows[0]?.count;
      if (typeof count !== "number") throw new Error("rateLimitRepo: the count was not returned");

      await db.rateLimit.deleteMany({
        where: { userId, windowStart: { lt: new Date(at.getTime() - DAY_SECONDS * 1000) } },
      });
      return { allowed: count <= limit, retryAt: new Date(windowStart.getTime() + windowMs) };
    },
  };
}
