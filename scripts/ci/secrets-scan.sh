#!/usr/bin/env bash
# The secrets scan of the CI job "Secrets and dependency audit" (issue #61; decision 0013
# item 2). It scans main's full history and, on a pull request, that pull request's own
# commits (base..head), one commit at a time, then the checked-out files. Commits that
# exist only on other branches are not scanned: a marker on someone else's branch must not
# turn every pull request red.
#
# Inputs, all from the workflow's `env:` and never from text an outsider controls:
#   EVENT_NAME  pull_request or push (anything else fails)
#   BASE_SHA    pull request: the event's base commit hash
#   HEAD_SHA    pull request: the event's head commit hash
#   PUSH_SHA    push to main: the pushed commit hash
#   GITLEAKS    path to the gitleaks binary (outside the checkout, so pass 2 does not read it)
#
# Fails closed: a hash that does not resolve, an empty range, an unknown event, or a
# gitleaks error that gitleaks itself reports with exit code 0 all make the step fail.
set -euo pipefail

GITLEAKS="${GITLEAKS:-gitleaks}"
# The one branch whose history is always scanned. A fixed name, never taken from the event.
MAIN_REF="refs/remotes/origin/main"

fail() {
  echo "::error::secrets scan: $*" >&2
  exit 1
}

# Prints the commit a hash names, or fails. The value is not echoed: only the variable name.
commit_of() {
  local name="$1" value="$2"
  [[ "$value" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]] || fail "$name is not a full commit hash."
  git rev-parse --verify --quiet "${value}^{commit}" >/dev/null ||
    fail "$name does not name a commit in this checkout."
  printf '%s\n' "$value"
}

status=0

# Runs gitleaks once. gitleaks answers 0 when `git log` fails ("failed to scan Git
# repository"), so an error line in its output also fails the step.
run_gitleaks() {
  local label="$1"
  shift
  echo "::group::gitleaks: $label"
  local output code=0
  output="$("$GITLEAKS" detect --source . --redact --verbose --no-color "$@" 2>&1)" || code=$?
  printf '%s\n' "$output"
  echo "::endgroup::"
  if [ "$code" -ne 0 ]; then
    echo "::error::secrets scan: gitleaks found something or failed in: $label (exit $code)." >&2
    status=1
  elif grep -Eq '^[^ ]+ (ERR|FTL) ' <<<"$output"; then
    echo "::error::secrets scan: gitleaks reported an error in: $label." >&2
    status=1
  fi
}

case "${EVENT_NAME:-}" in
  pull_request)
    base="$(commit_of BASE_SHA "${BASE_SHA:-}")"
    head="$(commit_of HEAD_SHA "${HEAD_SHA:-}")"
    main="$(git rev-parse --verify --quiet "${MAIN_REF}^{commit}")" ||
      fail "main is not in this checkout (is fetch-depth still 0?)."
    ;;
  push)
    main="$(commit_of PUSH_SHA "${PUSH_SHA:-}")"
    ;;
  *)
    fail "unknown event; this script handles pull_request and push only."
    ;;
esac

main_count="$(git rev-list --count "$main")"
[ "$main_count" -gt 0 ] || fail "no commit of main to scan."
echo "main ($main): $main_count commits, scanned one by one."

if [ "${EVENT_NAME}" = pull_request ]; then
  pr_count="$(git rev-list --count "$base..$head")"
  [ "$pr_count" -gt 0 ] || fail "the pull request's range base..head holds no commit."
  echo "Pull request ($base..$head): $pr_count commits, scanned one by one."
  skipped="$(git rev-list --count --all --not "$main" "$head")"
  echo "Not scanned: $skipped commits reachable only from other refs in this checkout."
fi

# Pass 1: each commit's own change (`git log -p`), so a secret that a later commit
# removes is still found.
run_gitleaks "main's history" --log-opts="--full-history $main"
if [ "${EVENT_NAME}" = pull_request ]; then
  run_gitleaks "the pull request's commits" --log-opts="--full-history $base..$head"
fi
# Pass 2: the checked-out files, without history. A per-commit walk does not show what a
# merge commit itself introduces; the files do.
run_gitleaks "the checked-out files" --no-git

if [ "$status" -ne 0 ]; then
  echo "A red secrets scan means the value is treated as leaked: rotate it (docs/runbook.md)." >&2
fi
exit "$status"
