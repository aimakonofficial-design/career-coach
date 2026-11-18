#!/usr/bin/env bash
# Proves migrations apply to a fresh database and are reversible:
#   1. every migration folder has a down.sql
#   2. apply all migrations (up)
#   3. apply every down.sql, newest first; nothing of ours may remain
#   4. apply all migrations again
# Usage: DATABASE_URL=postgresql://... scripts/check-migrations.sh
# DESTRUCTIVE: only ever point this at a scratch database.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point at a scratch database}"
case "$DATABASE_URL" in
  *_test*|*_ci*|*scratch*) ;;
  *) echo "Refusing to run: database name must contain _test, _ci or scratch." >&2; exit 1 ;;
esac

# psql does not understand Prisma's ?schema= parameter.
PSQL_URL="${DATABASE_URL%%\?*}"

for dir in prisma/migrations/*/; do
  [ -f "${dir}down.sql" ] || { echo "Missing ${dir}down.sql" >&2; exit 1; }
done

psql "$PSQL_URL" -v ON_ERROR_STOP=1 -q -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
pnpm exec prisma migrate deploy

for dir in $(ls -d prisma/migrations/*/ | sort -r); do
  echo "Reverting ${dir}"
  psql "$PSQL_URL" -v ON_ERROR_STOP=1 -q -f "${dir}down.sql"
done

leftover=$(psql "$PSQL_URL" -Atc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name <> '_prisma_migrations'")
types=$(psql "$PSQL_URL" -Atc "SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typtype='e'")
if [ "$leftover" != "0" ] || [ "$types" != "0" ]; then
  echo "down.sql left $leftover table(s) and $types enum type(s) behind" >&2
  exit 1
fi

psql "$PSQL_URL" -v ON_ERROR_STOP=1 -q -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
pnpm exec prisma migrate deploy
echo "Migrations apply to a fresh database and are reversible."
