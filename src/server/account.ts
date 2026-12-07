import "server-only";
import type { Plan } from "@/generated/prisma/enums";
import { db } from "./db";
import { subscriptionsRepo } from "./repositories/subscriptions";

/**
 * The plan the path page's account block shows (ruling on #160, 8.2), so that the page imports
 * no repository and no database client (reviewer S3, security S3 on #161). Read only: unlike
 * the home page's `ensureFree()`, it writes no row. A user without one is on the free plan,
 * the schema's default and the plan `ensureFree()` would create.
 */
export async function accountPlan(userId: string): Promise<Plan> {
  return (await subscriptionsRepo(db, userId).get())?.plan ?? "free";
}
