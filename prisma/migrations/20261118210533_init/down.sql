-- Reverses migration.sql. Prisma ignores this file; scripts/check-migrations.sh
-- applies it in CI to prove every migration is reversible (SPEC section 14).
DROP TABLE IF EXISTS "verification_tokens";
DROP TABLE IF EXISTS "sessions";
DROP TABLE IF EXISTS "accounts";
DROP TABLE IF EXISTS "subscriptions";
DROP TABLE IF EXISTS "users";
DROP TYPE IF EXISTS "SubscriptionStatus";
DROP TYPE IF EXISTS "Plan";
DROP TYPE IF EXISTS "Locale";
DROP TYPE IF EXISTS "Role";
