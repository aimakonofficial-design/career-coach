-- Reverses migration.sql. Prisma ignores this file; scripts/check-migrations.sh
-- applies it in CI to prove every migration is reversible (SPEC section 14).
-- The learners' activity times are lost: their place is then ordered by updated_at again.
DROP INDEX IF EXISTS "lesson_progress_user_id_activity_at_idx";
ALTER TABLE "lesson_progress" DROP COLUMN IF EXISTS "activity_at";
CREATE INDEX "lesson_progress_user_id_updated_at_idx" ON "lesson_progress"("user_id", "updated_at" DESC);
