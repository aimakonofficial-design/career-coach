#!/usr/bin/env bash
# Is a pull request ready to squash-merge? (plan item CI4; decision 0025; docs/runbook.md,
# "Merging a pull request"). Run by the one who merges, one merge at a time:
#   scripts/ci/merge-ready.sh <pr>
#     refuses unless main's tip is in the pull request's head, the newest CI run of that head
#     (pull_request event) has finished with every job a success, or skipped where main's own
#     copies of the filters allow it, and no nightly failure issue is open; then prints the
#     merge command and the check to run after it.
#   scripts/ci/merge-ready.sh --after <head> <main-tip-seen>
#     refuses unless main's new commit has the tip seen as its parent and the head's tree:
#     what is on main is what CI tested. A refusal here is a hard stop.
# Reads only hashes, numbers and job names from gh; never a title, body or branch name.
set -euo pipefail
NIGHTLY_TITLE="nightly: the full run failed on main"
# The jobs a docs-only change skips (docs-only.sh), and the course-code job (content-exec-needed.sh).
DOCS_SKIP='^(Playwright .+|Migrations on a fresh database)$'
EXEC_SKIP='^Content code execution( / .+)?$'

# The fetches authenticate with gh's own credentials, as gh does for the rest.
fetch() { git -c credential.helper= -c 'credential.helper=!gh auth git-credential' fetch -q origin "$@"; }
refuse() {
  echo "NOT READY: $*" >&2
  exit 1
}
full_hash() { [[ "${2:-}" =~ ^[0-9a-f]{40}$ ]] || refuse "$1 is not a full commit hash."; }

if [ "${1:-}" = --after ]; then
  full_hash head "${2:-}"
  full_hash "the main tip seen" "${3:-}"
  fetch main
  parent="$(git rev-parse 'origin/main^')"
  [ "$parent" = "$3" ] || refuse "HARD STOP: main's new commit has the parent $parent, not $3."
  [ "$(git rev-parse 'origin/main^{tree}')" = "$(git rev-parse "$2^{tree}")" ] ||
    refuse "HARD STOP: main's tree $(git rev-parse 'origin/main^{tree}') is not the tree of $2 that CI tested."
  echo "Merged as tested: main $(git rev-parse origin/main) has the tree of $2."
  exit 0
fi

pr="${1:-}"
[[ "$pr" =~ ^[1-9][0-9]*$ ]] || refuse "usage: merge-ready.sh <pr> | --after <head> <main-tip-seen>"
head="$(gh pr view "$pr" --json headRefOid --jq .headRefOid)"
full_hash "the head of #$pr" "$head"
fetch main "refs/pull/$pr/head"
main="$(git rev-parse origin/main)"
git cat-file -e "$head^{commit}" 2>/dev/null || refuse "the head $head is not in this clone."
git merge-base --is-ancestor "$main" "$head" ||
  refuse "main's tip $main is not merged into $head: merge main into the branch (never rebase), push once, wait for CI."

# Main's own filters, never the branch's: a branch cannot widen its own skips.
changed="$(git -c core.quotepath=off diff --no-renames --name-only "$main...$head")"
docs="$(bash -c "$(git show origin/main:scripts/ci/docs-only.sh)" docs-only <<<"$changed")"
exec="$(bash -c "$(git show origin/main:scripts/ci/content-exec-needed.sh)" exec <<<"$changed")"

read -r run status < <(gh run list --workflow ci.yml --commit "$head" --event pull_request \
  --limit 1 --json databaseId,status --jq '.[] | "\(.databaseId) \(.status)"') || true
[[ "${run:-}" =~ ^[0-9]+$ ]] || refuse "no CI run for $head."
[ "${status:-}" = completed ] || refuse "CI run $run for $head has not finished (${status:-unknown})."
jobs="$(gh run view "$run" --json jobs --jq '.jobs[] | "\(.conclusion)\t\(.name)"' | tr -cd '[:print:]\t\n')"
[ -n "$jobs" ] || refuse "CI run $run has no jobs."
while IFS=$'\t' read -r conclusion name; do
  if [ "$conclusion" = success ]; then continue; fi
  if [ "$conclusion" = skipped ]; then
    if [ "$docs" = true ] && [[ "$name" =~ $DOCS_SKIP ]]; then continue; fi
    if [ "$exec" = false ] && [[ "$name" =~ $EXEC_SKIP ]]; then continue; fi
  fi
  refuse "CI run $run: \"$name\" is $conclusion (docs only: $docs; course code needed: $exec)."
done <<<"$jobs"

# Captured first: if gh fails, the script stops here instead of reading "no issue".
issues="$(gh issue list --state open --search "in:title \"$NIGHTLY_TITLE\"" --json title --jq '.[].title')"
if grep -Fxq "$NIGHTLY_TITLE" <<<"$issues"; then
  refuse "the nightly full run failed on main (an open issue \"$NIGHTLY_TITLE\"): a hard stop."
fi

echo "Ready: #$pr at $head holds main $main; CI run $run is green (docs only: $docs; course code needed: $exec)."
echo "Merge:  gh pr merge $pr --squash --match-head-commit $head"
echo "Then:   scripts/ci/merge-ready.sh --after $head $main"
