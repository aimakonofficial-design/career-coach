#!/usr/bin/env bash
# Reads changed file paths on stdin, one per line (`git diff --no-renames --name-only`), and
# prints "true" only when the change is documentation alone (plan item CI4; decision 0025):
# at least one path, every path ends in ".md", none is quoted by git, none is under content/
# (course content) or tests/fixtures/. Anything else, a carriage return included, prints
# "false", and every job runs. The list of what counts is here and nowhere else.
set -euo pipefail

# Read everything first, so nothing upstream is cut off; blank lines are not paths.
paths="$(grep -v '^$' || true)"
if [ -z "$paths" ] ||
  grep -Eq '^("|content/|tests/fixtures/)' <<<"$paths" ||
  grep -vEq '\.md$' <<<"$paths"; then
  echo false
else
  echo true
fi
