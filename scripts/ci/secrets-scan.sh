#!/usr/bin/env bash
# The secrets scan of the CI job "Secrets and dependency audit" (issue #61; decision 0013
# item 2). It scans main's full history and, on a pull request, that pull request's own
# commits (base..head): every commit's own change, merge commits included, then the
# checked-out files. Commits that exist only on other branches are not scanned: a marker
# on someone else's branch must not turn every pull request red.
#
# Inputs, all from the workflow's `env:` and never from text an outsider controls:
#   EVENT_NAME  pull_request, or schedule or workflow_dispatch for the nightly full run on
#               main (anything else fails; CI no longer runs on a push, decision 0025)
#   BASE_SHA    pull request: the event's base commit hash
#   HEAD_SHA    pull request: the event's head commit hash
#   MAIN_SHA    nightly: the commit of main being tested
#   GITLEAKS    path to the gitleaks binary (outside the checkout, so pass 2 does not read it)
#
# Fails closed: a shallow checkout, a hash that does not resolve, an empty range, an
# unknown event, or a gitleaks error (also one gitleaks reports with exit code 0) all make
# the step fail. The last line says whether a value was found or the scanner failed.
set -euo pipefail

GITLEAKS="${GITLEAKS:-gitleaks}"
# The one branch whose history is always scanned. A fixed name, never taken from the event.
MAIN_REF="refs/remotes/origin/main"
# gitleaks' exit code when it finds something (its --exit-code). A code nothing else uses,
# so a finding and a failure are told apart: gitleaks 8.21.2 exits 1 on a fatal error and
# 126 on an unknown flag, Go's runtime exits 2 on a panic, the shell gives 126, 127 and
# 128+N (a signal). Any other non-zero exit is a scanner error, never a finding.
FOUND_CODE=42
# `git log -p` prints no change for a merge commit. With this, a merge is shown as its
# change against its first parent, so a value that only a merge commit brings in (and a
# later commit removes) is found. Each merge is read once, so a finding is not doubled.
# gitleaks splits --log-opts on single spaces: keep exactly one space between options.
MERGES="--diff-merges=first-parent"

# Writes to stderr: it is also called inside $(…), whose output is captured.
fail() {
  echo "::error::secrets scan: $*" >&2
  echo "SCANNER ERROR: the scan did not run. This is not a finding (docs/runbook.md, \"Secrets scan\")." >&2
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

found=0
errored=0

# Runs gitleaks once. gitleaks answers 0 when `git log` fails ("failed to scan Git
# repository"), so an error line in its output also counts as a scanner error.
run_gitleaks() {
  local label="$1"
  shift
  echo "::group::gitleaks: $label"
  local output code=0
  output="$("$GITLEAKS" detect --source . --redact --verbose --no-color \
    --exit-code "$FOUND_CODE" "$@" 2>&1)" || code=$?
  printf '%s\n' "$output"
  echo "::endgroup::"
  if [ "$code" -eq "$FOUND_CODE" ]; then
    echo "::error::secrets scan: gitleaks found a value in: $label."
    found=1
  elif [ "$code" -ne 0 ]; then
    echo "::error::secrets scan: gitleaks failed (exit $code) in: $label."
    errored=1
  fi
  if grep -Eq '^[^ ]+ (ERR|FTL) ' <<<"$output"; then
    echo "::error::secrets scan: gitleaks reported an error in: $label."
    errored=1
  fi
}

# A shallow clone would hide history while every count still looked plausible.
[ "$(git rev-parse --is-shallow-repository)" = false ] ||
  fail "the checkout is shallow (is fetch-depth still 0?)."

case "${EVENT_NAME:-}" in
  pull_request)
    base="$(commit_of BASE_SHA "${BASE_SHA:-}")"
    head="$(commit_of HEAD_SHA "${HEAD_SHA:-}")"
    main="$(git rev-parse --verify --quiet "${MAIN_REF}^{commit}")" ||
      fail "main is not in this checkout (is fetch-depth still 0?)."
    ;;
  schedule | workflow_dispatch)
    main="$(commit_of MAIN_SHA "${MAIN_SHA:-}")"
    ;;
  *)
    fail "unknown event; this script handles pull_request, schedule and workflow_dispatch only."
    ;;
esac

main_count="$(git rev-list --count "$main")"
[ "$main_count" -gt 0 ] || fail "no commit of main to scan."
echo "main ($main): $main_count commits ($(git rev-list --count --merges "$main") merges)."

if [ "${EVENT_NAME}" = pull_request ]; then
  pr_count="$(git rev-list --count "$base..$head")"
  [ "$pr_count" -gt 0 ] || fail "the pull request's range base..head holds no commit."
  pr_merges="$(git rev-list --count --merges "$base..$head")"
  echo "Pull request ($base..$head): $pr_count commits ($pr_merges merges)."
  skipped="$(git rev-list --count --all --not "$main" "$head")"
  echo "Not in either history: $skipped commits in this checkout, not scanned (other" \
    "branches' commits, and the test merge commit GitHub checks out, whose files pass 2 reads)."
fi
echo "gitleaks prints its own \"commits scanned\" below. It can be lower than these counts:" \
  "in our runs it left out commits whose change only deletes lines."

# Pass 1: each commit's own change (`git log -p`), merges against their first parent, so a
# secret that a later commit removes is still found.
run_gitleaks "main's history" --log-opts="--full-history $MERGES $main"
if [ "${EVENT_NAME}" = pull_request ]; then
  run_gitleaks "the pull request's commits" --log-opts="--full-history $MERGES $base..$head"
fi
# Pass 2: the checked-out files, without history: what the merged result holds.
run_gitleaks "the checked-out files" --no-git

if [ "$found" -ne 0 ]; then
  echo "FOUND: a value was found. It is treated as leaked: rotate it (docs/runbook.md, \"Secrets scan\")."
fi
if [ "$errored" -ne 0 ] && [ "$found" -ne 0 ]; then
  echo "SCANNER ERROR: also, gitleaks did not scan everything, in addition to the finding above. The finding stands."
elif [ "$errored" -ne 0 ]; then
  echo "SCANNER ERROR: gitleaks did not scan everything. This is not a finding; see docs/runbook.md, \"Secrets scan\"."
fi
if [ "$found" -eq 0 ] && [ "$errored" -eq 0 ]; then
  echo "No value found."
  exit 0
fi
exit 1
