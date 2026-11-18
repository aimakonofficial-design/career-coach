#!/usr/bin/env bash
# Restores a dump made by backup.sh into TARGET_DATABASE_URL and verifies it.
# Usage: TARGET_DATABASE_URL=postgresql://... scripts/restore.sh backups/<file>.dump
# The target's public schema is REPLACED. To restore over production, follow
# docs/runbook.md; this script demands CONFIRM_RESTORE=<database name> first.
set -euo pipefail

dump="${1:?Usage: restore.sh <dump file>}"
: "${TARGET_DATABASE_URL:?TARGET_DATABASE_URL is required (never defaults to DATABASE_URL)}"
[ -f "$dump" ] || { echo "No such file: $dump" >&2; exit 1; }

url="${TARGET_DATABASE_URL%%\?*}"
name=$(basename "$url")
if [ "${CONFIRM_RESTORE:-}" != "$name" ]; then
  echo "This replaces everything in database '$name'." >&2
  echo "Re-run with CONFIRM_RESTORE=$name to proceed." >&2
  exit 1
fi

psql "$url" -v ON_ERROR_STOP=1 -q -c 'DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;'
pg_restore --no-owner --no-privileges --exit-on-error --dbname "$url" "$dump"

users=$(psql "$url" -Atc 'SELECT count(*) FROM users')
migrations=$(psql "$url" -Atc 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL')
echo "Restored into '$name': $users user(s), $migrations applied migration(s)."
