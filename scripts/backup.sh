#!/usr/bin/env bash
# Dumps the database to backups/<name>-<UTC timestamp>.dump (pg_dump custom format).
# Usage: DATABASE_URL=postgresql://... scripts/backup.sh [output-dir]
set -euo pipefail

if [ -z "${DATABASE_URL:-}" ] && [ -f .env ]; then
  DATABASE_URL=$(grep -E '^DATABASE_URL=' .env | head -1 | cut -d= -f2- | tr -d '"')
fi
: "${DATABASE_URL:?DATABASE_URL is required}"

out_dir="${1:-backups}"
mkdir -p "$out_dir"
url="${DATABASE_URL%%\?*}"
name=$(basename "$url")
file="$out_dir/${name}-$(date -u +%Y%m%dT%H%M%SZ).dump"

pg_dump --format=custom --no-owner --no-privileges --file "$file" "$url"
echo "$file"
