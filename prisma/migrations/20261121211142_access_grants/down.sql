-- Reverses migration.sql. Prisma ignores this file; scripts/check-migrations.sh
-- applies it in CI to prove every migration is reversible (SPEC section 14).
-- This deletes the audit record of every grant made so far: take a backup first.
DROP TABLE IF EXISTS "access_grants";
DROP TYPE IF EXISTS "GrantAction";
