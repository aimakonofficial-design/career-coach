-- Reverses migration.sql. Prisma ignores this file; scripts/check-migrations.sh
-- applies it in CI to prove every migration is reversible (SPEC section 14).
-- The defaults after ACT1 and CK1: the lesson's as ACT1 created it, the pass's as CK1 set it.
ALTER TABLE "lesson_progress" ALTER COLUMN "activity_at" SET DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "quiz_attempts" ALTER COLUMN "created_at" SET DEFAULT timezone('UTC'::text, now());
