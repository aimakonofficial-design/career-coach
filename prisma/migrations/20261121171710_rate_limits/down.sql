-- Reverses migration.sql. Prisma ignores this file; scripts/check-migrations.sh
-- applies it in CI to prove every migration is reversible (SPEC section 14).
DROP TABLE IF EXISTS "rate_limits";
