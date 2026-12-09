#!/usr/bin/env bash
# The CI job "What needs to run?" (plan item CI4; decision 0025). Writes two outputs:
#   exec  "true" when course code must run (content-exec-needed.sh decides)
#   full  "false" only when the change is docs only (docs-only.sh decides); the Playwright
#         jobs and the migrations job are then skipped
# Inputs from the workflow's env, never from text an outsider controls: EVENT_NAME, and BASE
# (the pull request's base.sha). Whenever it cannot tell, both are "true": not a pull request
# (the nightly full run), no usable base commit, or a comparison that fails.
set -euo pipefail
out="${GITHUB_OUTPUT:?GITHUB_OUTPUT is not set}"
dir="$(dirname "$0")"

answer() {
  printf 'exec=%s\nfull=%s\n' "$1" "$2" >>"$out"
  echo "Course code will run: $1. Every job will run: $2. $3"
  exit 0
}

[ "${EVENT_NAME:-}" = pull_request ] || answer true true "Not a pull request: everything runs."
base="${BASE:-}"
# The checkout is the test merge commit: its first parent is the base branch as merged, which
# can be newer than base.sha (as in the deliverable-id step). Without one, base.sha is used.
if git rev-parse -q --verify 'HEAD^2' >/dev/null; then base="$(git rev-parse 'HEAD^1')"; fi
if [ -z "$base" ] || ! git cat-file -e "$base^{commit}" 2>/dev/null; then
  answer true true "No base commit to compare with: everything runs."
fi
# Renames are listed as a deletion and an addition, so a file moved out of a watched folder
# still counts.
if ! changed="$(git -c core.quotepath=off diff --no-renames --name-only "$base"...HEAD)"; then
  answer true true "Could not compare with the base commit: everything runs."
fi
exec="$(printf '%s\n' "$changed" | "$dir/content-exec-needed.sh")" || exec=true
docs="$(printf '%s\n' "$changed" | "$dir/docs-only.sh")" || docs=false
[ "$exec" = false ] || exec=true
full=true
[ "$docs" != true ] || full=false
answer "$exec" "$full" "Compared with ${base:0:12}."
