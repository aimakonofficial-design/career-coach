-- Reverses migration.sql. Prisma ignores this file; scripts/check-migrations.sh
-- applies it in CI to prove every migration is reversible (SPEC section 14).
-- The default before CK1. The Prisma client of that schema sends the app's clock itself.
ALTER TABLE "quiz_attempts" ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP;
