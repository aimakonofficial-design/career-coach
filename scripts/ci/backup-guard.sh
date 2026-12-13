#!/usr/bin/env bash
# May the nightly backup run? Only while the repository is confirmed private: artefacts of a
# public repository can be downloaded by any signed-in GitHub user (the owner's order of
# 2026-12-13; docs/runbook.md, "Backup").
# Usage: HAS_DATABASE_URL=true|false HAS_PASSPHRASE=true|false \
#          backup-guard.sh <HTTP status of GET /repos/{owner}/{repo}> <file holding its answer>
# Writes decision=proceed|off|fail to $GITHUB_OUTPUT and prints one line saying why:
#   proceed  confirmed private and both secrets set: the backup runs, as before;
#   off      no secret set: nothing runs, the job stays green;
#   fail     a secret set while not confirmed private, or only one of the two set: exits 1
#            before any secret is used. Also exits 1 when $GITHUB_OUTPUT is not set.
# Anything but a 200 whose one JSON object has "private": true (and "visibility", when
# present, "private") is "not confirmed private". A presence flag that is not exactly
# "false" counts as set. Prints nothing of the answer.
set -euo pipefail

if [ -z "${GITHUB_OUTPUT:-}" ]; then
  echo "::error::Backup refused: GITHUB_OUTPUT is not set, so no decision can be recorded."
  exit 1
fi
status="${1:-}"
answer="${2:-}"
set_flag() { [ "${1:-}" != false ]; }
decide() { echo "decision=$1" >>"$GITHUB_OUTPUT"; }
url=false pass=false
if set_flag "${HAS_DATABASE_URL:-}"; then url=true; fi
if set_flag "${HAS_PASSPHRASE:-}"; then pass=true; fi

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
  if [ $url = true ] && [ $pass = true ]; then
    decide proceed
    echo "The repository is private: the backup runs."
  elif [ $url = false ] && [ $pass = false ]; then
    decide off
    echo "The repository is private, but the backup is not configured: it needs both BACKUP_DATABASE_URL and BACKUP_PASSPHRASE."
  else
    missing=BACKUP_PASSPHRASE
    if [ $url = false ]; then missing=BACKUP_DATABASE_URL; fi
    decide fail
    echo "::error::Backup refused: the repository is private, but $missing is missing; the backup needs both BACKUP_DATABASE_URL and BACKUP_PASSPHRASE."
    exit 1
  fi
  exit 0
fi

if [ "$why" = public ]; then
  if [ $url = true ] || [ $pass = true ]; then
    decide fail
    echo "::error::Backup refused: the repository is public, and a backup secret (BACKUP_DATABASE_URL or BACKUP_PASSPHRASE) exists. The backup secrets must not exist while it is: delete them (docs/runbook.md, \"Backup\"). Nothing was read or uploaded."
    exit 1
  fi
  decide off
  echo "::notice::The real backup is off because the repository is public; no backup secret exists, nothing runs."
  exit 0
fi

if [ $url = true ] || [ $pass = true ]; then
  decide fail
  echo "::error::Backup refused: the repository's visibility could not be confirmed ($why), so the backup did not run tonight. If the repository is private, run the workflow again from main; if it is public, delete the two secrets BACKUP_DATABASE_URL and BACKUP_PASSPHRASE (docs/runbook.md, \"Backup\")."
  exit 1
fi
decide off
echo "::notice::The real backup is off because the repository is public or its visibility could not be confirmed private ($why); no backup secret exists, nothing runs."
