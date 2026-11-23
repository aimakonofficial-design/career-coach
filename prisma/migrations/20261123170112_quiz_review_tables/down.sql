-- Reverses migration.sql. Prisma ignores this file; scripts/check-migrations.sh
-- applies it in CI to prove every migration is reversible (SPEC section 14).
-- This deletes every learner's quiz attempts, review queue and project checklist, and with
-- the attempts every "course done by quiz": take a backup first.
DROP TABLE IF EXISTS "projects";
DROP TABLE IF EXISTS "review_items";
DROP TABLE IF EXISTS "quiz_attempts";
