import type { Prisma, PrismaClient } from "@/generated/prisma/client";

type Db = Pick<PrismaClient, "$transaction">;
type Tx = Pick<Prisma.TransactionClient, "user" | "enrollment" | "accessGrant">;

/** Who makes the grant and the command as typed. Neither holds the user's email address. */
export type GrantRecord = { by: string; command: string };

/**
 * Operator actions, run from the command line by the owner (`pnpm course-access …`),
 * never from a page or a route handler: this is the one repository that finds a user by
 * email address instead of being scoped to the signed-in user's id. ESLint forbids every
 * file under `src` outside `src/server` to import it, and `tests/import-rules.test.ts`
 * checks that nothing in `src` does.
 *
 * Every grant writes one `access_grants` row in the same transaction (owner decision
 * 0011, item 2): if either write fails, neither is kept. The record is append-only by
 * construction: nothing here, or anywhere else in `src`, reads, updates or deletes it.
 */
export function adminRepo(db: Db) {
  const find = async (tx: Tx, email: string) => {
    const user = await tx.user.findUnique({ where: { email }, select: { id: true } });
    if (user) return user.id;
    // Never act on a near match: say that there is one and let the operator retype it.
    const near = await tx.user.count({ where: { email: { equals: email, mode: "insensitive" } } });
    throw new Error(
      near > 0
        ? "no user has exactly that address, but one differs only in capital letters; type it as it was typed at sign-in"
        : "no user has that email address; they must sign in once first",
    );
  };
  /** The grant (`give`, which answers whether it changed anything) and its record, together. */
  const grant = (
    email: string,
    record: GrantRecord,
    trackId: string | null,
    give: (tx: Tx, userId: string) => Promise<{ count: number }>,
  ) =>
    db.$transaction(async (tx: Tx) => {
      const subjectUserId = await find(tx, email);
      const changed = (await give(tx, subjectUserId)).count > 0;
      await tx.accessGrant.create({
        data: {
          grantedBy: record.by,
          command: record.command,
          action: trackId === null ? "admin" : "enroll",
          trackId,
          subjectUserId,
          changed,
        },
      });
      return { changed };
    });
  return {
    /** Gives the user the admin role; `changed` is false when they had it already. */
    makeAdmin(email: string, record: GrantRecord): Promise<{ changed: boolean }> {
      return grant(email, record, null, (tx, id) =>
        tx.user.updateMany({ where: { id, role: { not: "admin" } }, data: { role: "admin" } }),
      );
    },
    /** Enrols the user in a track; `changed` is false when they were enrolled already. */
    enroll(email: string, trackId: string, record: GrantRecord): Promise<{ changed: boolean }> {
      return grant(email, record, trackId, (tx, userId) =>
        tx.enrollment.createMany({ data: [{ userId, trackId }], skipDuplicates: true }),
      );
    },
  };
}
