-- Reverses migration.sql. Prisma ignores this file; scripts/check-migrations.sh
-- applies it in CI to prove every migration is reversible (SPEC section 14).
-- The table holds only keyed hashes of the last day's sign-in requests: nothing to back up.
DROP TABLE IF EXISTS "sign_in_attempts";
DROP TYPE IF EXISTS "SignInAttemptKind";
