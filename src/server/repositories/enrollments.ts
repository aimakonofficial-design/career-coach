import type { PrismaClient } from "@/generated/prisma/client";

type Db = Pick<PrismaClient, "enrollment">;

/**
 * Enrolment queries scoped to one user id: which tracks this learner is enrolled in.
 * There is deliberately nothing here that reads another user's enrolments.
 */
export function enrollmentsRepo(db: Db, userId: string) {
  if (!userId) throw new Error("enrollmentsRepo requires a user id");
  return {
    async trackIds(): Promise<string[]> {
      const rows = await db.enrollment.findMany({
        where: { userId },
        select: { trackId: true },
        orderBy: { trackId: "asc" },
      });
      return rows.map((row) => row.trackId);
    },
  };
}
