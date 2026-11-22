import type { PrismaClient } from "@/generated/prisma/client";
import { ProgressRefusal, type SaveResult } from "./lesson-progress";

type Db = Pick<PrismaClient, "$queryRaw" | "practiceCode">;

/**
 * Where a practice task's fingerprint comes from: the compiled content
 * (`contentFingerprints()` in src/server/fingerprints.ts). `k` is the 1-based task number;
 * undefined when the course has no such task.
 */
export type PracticeFingerprints = {
  practiceTask(courseId: string, k: number): string | undefined;
};

/**
 * The code a learner saved for practice tasks, scoped to one user id: every statement
 * names it, and there is deliberately nothing here that reads or writes another user's
 * rows. The task's fingerprint is taken from the compiled content here, never from an
 * argument, and is never returned: a caller gets `changed` (the task is not the one the
 * code was saved for). A practice task has no completion.
 */
export function practiceCodeRepo(db: Db, userId: string, fingerprints: PracticeFingerprints) {
  if (!userId) throw new Error("practiceCodeRepo requires a user id");
  const current = (courseId: string, k: number) =>
    Number.isInteger(k) && k >= 1 && k <= 9999 ? fingerprints.practiceTask(courseId, k) : undefined;

  return {
    /** This learner's code for one task, or null. Built field by field: no fingerprint. */
    async get(courseId: string, k: number) {
      const hash = current(courseId, k);
      if (hash === undefined) return null;
      const row = await db.practiceCode.findUnique({
        where: { userId_courseId_taskIndex: { userId, courseId, taskIndex: k } },
      });
      if (!row) return null;
      return {
        code: row.code,
        codeVersion: row.codeVersion,
        updatedAt: row.updatedAt,
        changed: row.contentHash !== hash,
      };
    },

    /**
     * Saves the code, as `lessonProgressRepo.saveCode` does: the server raises the version,
     * a save from an older version is refused with the newer code, and of two parallel
     * saves from the same version exactly one is stored. Every save stores the task's
     * fingerprint of that moment.
     */
    async save(
      courseId: string,
      k: number,
      code: string,
      baseVersion: number,
    ): Promise<SaveResult> {
      const hash = current(courseId, k);
      if (hash === undefined)
        throw new ProgressRefusal("not_found", "practiceCodeRepo: no such task");
      if (!Number.isInteger(baseVersion) || baseVersion < 0 || baseVersion > 2_147_483_647) {
        throw new ProgressRefusal("invalid", "practiceCodeRepo: not a version");
      }
      // Raw SQL because the version check and the write must be one statement. Every value
      // is a bound parameter of the tagged template.
      const rows = await db.$queryRaw<{ code_version: number }[]>`
        INSERT INTO "practice_code" AS p
          ("id", "user_id", "course_id", "task_index", "content_hash", "code", "code_version",
           "created_at", "updated_at")
        VALUES (${crypto.randomUUID()}, ${userId}, ${courseId}, ${k}, ${hash}, ${code}, 1,
          timezone('UTC', now()), timezone('UTC', now()))
        ON CONFLICT ("user_id", "course_id", "task_index") DO UPDATE SET
          "code" = EXCLUDED."code",
          "code_version" = p."code_version" + 1,
          "content_hash" = EXCLUDED."content_hash",
          "updated_at" = EXCLUDED."updated_at"
        WHERE p."code_version" <= ${baseVersion}
        RETURNING "code_version"`;
      const saved = rows[0];
      if (saved) return { saved: true, version: saved.code_version };
      const newer = await db.practiceCode.findUnique({
        where: { userId_courseId_taskIndex: { userId, courseId, taskIndex: k } },
        select: { code: true, codeVersion: true },
      });
      if (!newer) throw new Error("practiceCodeRepo: the save was neither stored nor refused");
      return { saved: false, version: newer.codeVersion, code: newer.code };
    },
  };
}
