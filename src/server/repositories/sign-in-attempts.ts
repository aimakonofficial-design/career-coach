import type { PrismaClient } from "@/generated/prisma/client";

type Db = Pick<PrismaClient, "$queryRaw" | "signInAttempt">;

export type SignInAttemptKind = "address" | "ip" | "global";

const KINDS: readonly string[] = ["address", "ip", "global"];
const DAY_SECONDS = 86_400;

/**
 * The sign-in limit's counts (plan for Phase 2, section 6.1). A named exception with no
 * user: it is read only by src/server/sign-in-limit.ts (ESLint keeps it out of code
 * outside src/server; tests/import-rules.test.ts checks the one importer inside). It
 * stores keyed hashes, never an address or an IP, and has no reader of any row.
 */
export function signInAttemptsRepo(db: Db) {
  return {
    /**
     * Counts one hit on a key in the fixed window that contains `at`, and says whether it
     * is within `limit`. One atomic upsert, as in rate-limit.ts. Then deletes every row
     * whose window started more than a day before `at`.
     */
    async hit(
      kind: SignInAttemptKind,
      keyHash: string,
      limit: number,
      windowSeconds: number,
      at: Date,
    ): Promise<{ allowed: boolean; count: number; retryAt: Date }> {
      if (!/^[0-9a-f]{64}$/.test(keyHash)) {
        throw new Error("signInAttemptsRepo: the key must be a SHA-256 hash in hex");
      }
      if (!KINDS.includes(kind)) throw new Error("signInAttemptsRepo: unknown kind");
      if (!Number.isInteger(limit) || limit < 1) {
        throw new Error("signInAttemptsRepo: limit must be a positive whole number");
      }
      if (!Number.isInteger(windowSeconds) || windowSeconds < 1 || windowSeconds > DAY_SECONDS) {
        throw new Error("signInAttemptsRepo: window must be 1 to 86400 whole seconds");
      }
      if (Number.isNaN(at.getTime())) throw new Error("signInAttemptsRepo: time is not valid");

      const windowMs = windowSeconds * 1000;
      const windowStart = new Date(Math.floor(at.getTime() / windowMs) * windowMs);
      // Every value is a bound parameter of the tagged template. The enum is cast from text.
      const rows = await db.$queryRaw<{ count: number }[]>`
        INSERT INTO "sign_in_attempts"
          ("id", "key_hash", "kind", "window_start", "count", "created_at", "updated_at")
        VALUES (${crypto.randomUUID()}, ${keyHash}, ${kind}::"SignInAttemptKind", ${windowStart},
          1, timezone('UTC', now()), timezone('UTC', now()))
        ON CONFLICT ("key_hash", "kind", "window_start") DO UPDATE
          SET "count" = "sign_in_attempts"."count" + 1, "updated_at" = timezone('UTC', now())
        RETURNING "count"`;
      const count = rows[0]?.count;
      if (typeof count !== "number") {
        throw new Error("signInAttemptsRepo: the count was not returned");
      }

      await db.signInAttempt.deleteMany({
        where: { windowStart: { lt: new Date(at.getTime() - DAY_SECONDS * 1000) } },
      });
      return {
        allowed: count <= limit,
        count,
        retryAt: new Date(windowStart.getTime() + windowMs),
      };
    },
  };
}
