import type { PrismaClient } from "@/generated/prisma/client";
import type { Locale } from "@/generated/prisma/enums";

type Db = Pick<PrismaClient, "user">;

const selfFields = {
  id: true,
  email: true,
  name: true,
  locale: true,
  role: true,
  createdAt: true,
} as const;

/**
 * User queries scoped to one user id. A learner can only ever read or change
 * their own row; there is deliberately no "find by arbitrary id" here.
 */
export function usersRepo(db: Db, userId: string) {
  if (!userId) throw new Error("usersRepo requires a user id");
  return {
    getSelf() {
      return db.user.findUnique({ where: { id: userId }, select: selfFields });
    },
    setLocale(locale: Locale) {
      return db.user.update({ where: { id: userId }, data: { locale }, select: selfFields });
    },
  };
}
