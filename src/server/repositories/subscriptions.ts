import type { PrismaClient } from "@/generated/prisma/client";

type Db = Pick<PrismaClient, "subscription">;

const fields = { plan: true, status: true, currentPeriodEnd: true } as const;

/** Subscription queries scoped to one user id. Stripe webhooks arrive in Phase 4. */
export function subscriptionsRepo(db: Db, userId: string) {
  if (!userId) throw new Error("subscriptionsRepo requires a user id");
  return {
    get() {
      return db.subscription.findUnique({ where: { userId }, select: fields });
    },
    /** Every user has exactly one row; new users start on the free plan. */
    ensureFree() {
      return db.subscription.upsert({
        where: { userId },
        create: { userId, plan: "free", status: "active" },
        update: {},
        select: fields,
      });
    },
  };
}
