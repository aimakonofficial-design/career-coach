#!/usr/bin/env bash
# Is a pull request ready to squash-merge? (plan item CI4; decision 0025; docs/runbook.md,
# "Merging a pull request"). Run main's copy, by the one who merges, one merge at a time:
#   git show origin/main:scripts/ci/merge-ready.sh | bash -s -- <pr>
#     refuses unless the pull request is based on main and holds main's tip (fetched now);
#     the newest CI run of that head and branch has finished with every job of main's ci.yml
#     present and a success, or skipped where main's own filters allow it, after no re-run
#     but one of the Lighthouse job; no nightly failure issue is open; and the latest nightly
#     run on main is green and recent. Then prints the merge command and the check after it.
#   ... | bash -s -- --after <head> <main-tip-seen>
#     refuses unless main's new commit has the tip seen as its parent and the head's tree:
#     what is on main is what CI tested. A refusal here is a hard stop.
# Reads hashes, numbers, states, job names and the branch name from gh; prints no title.
set -euo pipefail
NIGHTLY_TITLES=("nightly: the full run failed on main" "content: nightly code execution failed on main")
# Scheduled runs start hours late (02:41 UTC started from 03:35 to 12:07 in December 2026).
NIGHTLY_MAX_HOURS=36
LIGHTHOUSE_JOB="Playwright runner (Chromium, desktop) and Lighthouse"
# The jobs a docs-only change skips (docs-only.sh), and the course-code job (content-exec-needed.sh).
DOCS_SKIP='^(Playwright .+|Migrations on a fresh database)$'
# A skipped called workflow is listed under the caller's name alone.
EXEC_SKIP='^Content code execution$'
JOBS='.jobs[] | "\(.conclusion)\t\(.startedAt)\t\(.name)"'

refuse() {
  echo "NOT READY: $*" >&2
  exit 1
}
full_hash() { [[ "${2:-}" =~ ^[0-9a-f]{40}$ ]] || refuse "$1 is not a full commit hash."; }
# Main is fetched by name into origin/main, so a stale origin/main cannot pass; with gh's
# credentials, as gh does for the rest.
fetch() {
  git -c credential.helper= -c 'credential.helper=!gh auth git-credential' fetch -q origin \
    "+refs/heads/main:refs/remotes/origin/main" "$@" || refuse "could not fetch from origin."
}

if [ "${1:-}" = --after ]; then
  full_hash head "${2:-}"
  full_hash "the main tip seen" "${3:-}"
  fetch
  parent="$(git rev-parse 'refs/remotes/origin/main^')"
  [ "$parent" = "$3" ] || refuse "HARD STOP: main's new commit has the parent $parent, not $3."
  tree="$(git rev-parse 'refs/remotes/origin/main^{tree}')"
  [ "$tree" = "$(git rev-parse "$2^{tree}")" ] ||
    refuse "HARD STOP: main's tree $tree is not the tree of $2 that CI tested."
  echo "Merged as tested: main $(git rev-parse refs/remotes/origin/main) has the tree of $2."
  exit 0
fi

pr="${1:-}"
[[ "$pr" =~ ^[1-9][0-9]*$ ]] || refuse "usage: merge-ready.sh <pr> | --after <head> <main-tip-seen>"
info="$(gh pr view "$pr" --json headRefOid,baseRefName,headRefName \
  --jq '"\(.headRefOid) \(.baseRefName) \(.headRefName)"')" || refuse "gh could not read #$pr."
read -r head base branch <<<"$info" || true
full_hash "the head of #$pr" "${head:-}"
[ "${base:-}" = main ] || refuse "#$pr is based on '${base:-}', not main."
[ -n "${branch:-}" ] || refuse "gh gave no branch for #$pr."
fetch "+refs/pull/$pr/head:refs/remotes/origin/pr/$pr"
[ "$(git rev-parse "refs/remotes/origin/pr/$pr")" = "$head" ] ||
  refuse "#$pr's head on origin is not $head: pushed since? Run again."
main="$(git rev-parse refs/remotes/origin/main)"
git merge-base --is-ancestor "$main" "$head" ||
  refuse "main's tip $main is not merged into $head: merge main into the branch (never rebase), push once, wait for CI."

# Main's own filters and job list, never the branch's: a branch cannot widen its own skips.
show() { git show "$main:$1" || refuse "main has no $1."; }
docs_only="$(show scripts/ci/docs-only.sh)" || exit 1
exec_needed="$(show scripts/ci/content-exec-needed.sh)" || exit 1
ci_yml="$(show .github/workflows/ci.yml)" || exit 1
changed="$(git -c core.quotepath=off diff --no-renames --name-only "$main...$head")"
docs="$(bash -c "$docs_only" docs-only <<<"$changed")"
exec="$(bash -c "$exec_needed" exec <<<"$changed")"
names="$(awk '/^  [A-Za-z0-9_-]+:$/ { j = 1; next }
  j && /^    name: / { sub(/^    name: /, ""); print } { j = 0 }' <<<"$ci_yml")"
[ -n "$names" ] || refuse "found no job names in main's ci.yml."
ci="$(git -c core.quotepath=off diff --name-only "$main" "$head" -- .github/workflows scripts/ci)"
if [ -n "$ci" ]; then
  echo "WARNING: #$pr changes CI itself; its run was decided by its own copy. Read these first:"
  sed 's/^/  /' <<<"$ci"
fi

runs="$(gh run list --workflow ci.yml --commit "$head" --branch "$branch" --event pull_request \
  --limit 1 --json databaseId,status,attempt,headSha,headBranch \
  --jq '.[] | "\(.databaseId) \(.status) \(.attempt) \(.headSha) \(.headBranch)"')" ||
  refuse "gh could not list the CI runs of $head."
read -r run status attempt run_head run_branch <<<"$runs" || true
[[ "${run:-}" =~ ^[0-9]+$ ]] || refuse "no CI run for $head on $branch."
[ "$run_head" = "$head" ] && [ "$run_branch" = "$branch" ] ||
  refuse "CI run $run is not #$pr's (it ran $run_head on $run_branch)."
[ "$status" = completed ] || refuse "CI run $run for $head has not finished ($status)."
jobs="$(gh run view "$run" --json jobs --jq "$JOBS")" || refuse "gh could not read run $run's jobs."
jobs="$(tr -cd '[:print:]\t\n' <<<"$jobs")"
[ -n "$jobs" ] || refuse "CI run $run has no jobs."

# A re-run keeps the jobs it did not re-run, with their first start time; only the owner's
# one re-run of the Lighthouse job is allowed (2026-12-07), and both results are reported.
case "$attempt" in
  1) ;;
  2)
    first="$(gh run view "$run" --attempt 1 --json jobs --jq "$JOBS")" ||
      refuse "gh could not read the first attempt of run $run."
    first="$(tr -cd '[:print:]\t\n' <<<"$first")"
    again="$(comm -13 <(cut -f2,3 <<<"$first" | sort) <(cut -f2,3 <<<"$jobs" | sort) | cut -f2)"
    [ "$again" = "$LIGHTHOUSE_JOB" ] ||
      refuse "CI run $run was re-run, and not only \"$LIGHTHOUSE_JOB\": re-run ${again:-cannot be told}."
    echo "RE-RUN: \"$LIGHTHOUSE_JOB\" was $(awk -F'\t' -v n="$LIGHTHOUSE_JOB" '$3 == n { print $1 }' <<<"$first") on the first attempt; report both results."
    ;;
  *) refuse "CI run $run is at attempt '$attempt': at most one re-run, of the Lighthouse job." ;;
esac

while IFS= read -r name; do
  awk -F'\t' -v n="$name" '$3 == n || index($3, n " / ") == 1 { f = 1 } END { exit !f }' <<<"$jobs" ||
    refuse "CI run $run has no job \"$name\", which main's ci.yml has."
done <<<"$names"
while IFS=$'\t' read -r conclusion _ name; do
  if [ "$conclusion" = success ]; then continue; fi
  if [ "$conclusion" = skipped ]; then
    if [ "$docs" = true ] && [[ "$name" =~ $DOCS_SKIP ]]; then continue; fi
    if [ "$exec" = false ] && [[ "$name" =~ $EXEC_SKIP ]]; then continue; fi
  fi
  refuse "CI run $run: \"$name\" is $conclusion (docs only: $docs; course code needed: $exec)."
done <<<"$jobs"

# The nightly's own search, for its title now and before CI4.
for title in "${NIGHTLY_TITLES[@]}"; do
  found="$(gh issue list --state open --search "in:title \"$title\"" --json number --jq '.[].number')" ||
    refuse "gh could not search the issues."
  [ -z "$found" ] || refuse "issue #$(head -1 <<<"$found" | tr -cd 0-9) says the nightly run failed on main: a hard stop."
done
nightly="$(gh run list --workflow content-nightly.yml --branch main --status completed --limit 1 \
  --json databaseId,conclusion,createdAt \
  --jq '.[] | "\(.databaseId) \(.conclusion) \(now - (.createdAt | fromdateiso8601) | floor)"')" ||
  refuse "gh could not list the nightly runs."
read -r night night_end night_age <<<"$nightly" || true
waived=""
if [[ "${night:-}" =~ ^[0-9]+$ ]] && [ "$night_end" != success ]; then
  refuse "the latest nightly run on main, $night, is $night_end: a hard stop."
elif ! [[ "${night:-}" =~ ^[0-9]+$ ]]; then
  stale="no finished nightly run on main"
elif ! [[ "$night_age" =~ ^[0-9]+$ ]] || [ "$night_age" -gt $((NIGHTLY_MAX_HOURS * 3600)) ]; then
  stale="the latest nightly run on main, $night, is older than $NIGHTLY_MAX_HOURS hours"
fi
if [ -n "${stale:-}" ]; then
  [ -n "${NIGHTLY_WAIVER:-}" ] || refuse "$stale. Merging without it needs the owner's go-ahead; with it, run again with NIGHTLY_WAIVER=\"<his words and date>\"."
  waived=" WAIVED BY THE OWNER: $stale ($NIGHTLY_WAIVER)."
  echo "WARNING:$waived"
fi

echo "Ready: #$pr at $head holds main $main; CI run $run is green (docs only: $docs; course code needed: $exec).$waived"
echo "Merge:  gh pr merge $pr --squash --match-head-commit $head"
echo "Then:   git show origin/main:scripts/ci/merge-ready.sh | bash -s -- --after $head $main"
