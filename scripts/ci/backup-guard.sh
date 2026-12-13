#!/usr/bin/env bash
# May the nightly backup run? Only while the repository is confirmed private: artefacts of a
# public repository can be downloaded by any signed-in GitHub user (the owner's order of
# 2026-12-13; docs/runbook.md, "Backup").
# Usage: HAS_DATABASE_URL=true|false HAS_PASSPHRASE=true|false \
#          backup-guard.sh <HTTP status of GET /repos/{owner}/{repo}> <file holding its answer>
# Writes decision=proceed|off|fail to $GITHUB_OUTPUT and prints one line saying why:
#   proceed  confirmed private and both secrets set: the backup runs, as before;
#   off      confirmed private without both secrets (not configured, as before), or not
#            confirmed private with no secret: nothing runs, the job stays green;
#   fail     not confirmed private and either secret set: exits 1 before any secret is used.
# Anything but a 200 whose one JSON object has "private": true (and "visibility", when
# present, "private") is "not confirmed private". A presence flag that is not exactly
# "false" counts as set. Prints nothing of the answer.
set -euo pipefail

status="${1:-}"
answer="${2:-}"
set_flag() { [ "${1:-}" != false ]; }
decide() {
  if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "decision=$1" >>"$GITHUB_OUTPUT"; fi
}

why=""
if [ "$status" != 200 ]; then
  why="the API answered '${status//[^A-Za-z0-9 ]/}', not 200"
elif ! [ -f "$answer" ]; then
  why="there was no answer"
else
  verdict="$(jq -rs 'if length == 1 and (.[0] | type) == "object" then .[0] |
      if .private == true and ((has("visibility") | not) or .visibility == "private") then "private"
      elif .private == false then "public" else "unclear" end
    else "unclear" end' "$answer" 2>/dev/null)" || verdict="unreadable"
  case "$verdict" in
    private) ;;
    public) why="public" ;;
    *) why="the answer was $verdict" ;;
  esac
fi

if [ -z "$why" ]; then
  if [ "${HAS_DATABASE_URL:-}" = true ] && [ "${HAS_PASSPHRASE:-}" = true ]; then
    decide proceed
    echo "The repository is private: the backup runs."
  else
    decide off
    echo "The repository is private, but the backup is not configured: it needs both BACKUP_DATABASE_URL and BACKUP_PASSPHRASE."
  fi
  exit 0
fi

if [ "$why" = public ]; then
  state="the repository is public"
else
  state="the repository is public or its visibility could not be confirmed private ($why)"
fi
if set_flag "${HAS_DATABASE_URL:-}" || set_flag "${HAS_PASSPHRASE:-}"; then
  decide fail
  echo "::error::Backup refused: $state, and a backup secret (BACKUP_DATABASE_URL or BACKUP_PASSPHRASE) exists. The backup secrets must not exist while it is: delete them (docs/runbook.md, \"Backup\"). Nothing was read or uploaded."
  exit 1
fi
decide off
echo "::notice::The real backup is off because $state; no backup secret exists, nothing runs."
