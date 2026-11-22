-- Reverses migration.sql. Prisma ignores this file; scripts/check-migrations.sh
-- applies it in CI to prove every migration is reversible (SPEC section 14).
-- This deletes every learner's lesson progress and saved code: take a backup first.
DROP TABLE IF EXISTS "practice_code";
DROP TABLE IF EXISTS "lesson_progress";
DROP TYPE IF EXISTS "LessonStatus";
