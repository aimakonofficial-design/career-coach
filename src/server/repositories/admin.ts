import type { PrismaClient } from "@/generated/prisma/client";

type Db = Pick<PrismaClient, "user" | "enrollment">;

/**
 * Operator actions, run from the command line by the owner (`pnpm access …`), never
 * from a page or a route handler: this is the one repository that finds a user by email
 * address instead of being scoped to the signed-in user's id. Nothing under `src/app`
 * may import it (ESLint enforces this).
 */
export function adminRepo(db: Db) {
  const find = async (email: string) => {
    const user = await db.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) throw new Error("no user has that email address; they must sign in once first");
    return user.id;
  };
  return {
    /** Gives the user the admin role. */
    async makeAdmin(email: string): Promise<void> {
      await db.user.update({ where: { id: await find(email) }, data: { role: "admin" } });
    },
    /** Enrols the user in a track; doing it twice changes nothing. */
    async enroll(email: string, trackId: string): Promise<void> {
      const userId = await find(email);
      await db.enrollment.upsert({
        where: { userId_trackId: { userId, trackId } },
        create: { userId, trackId },
        update: {},
      });
    },
  };
}
