#!/usr/bin/env bash
# Reads changed file paths on stdin, one per line (`git diff --no-renames --name-only`), and
# prints "true" only when the change is documentation alone (plan item CI4; decision 0025):
# at least one path, every path ends in ".md", none is quoted by git, none is under content/
# (course content) or tests/fixtures/. Anything else, a carriage return included, prints
# "false", and every job runs. The list of what counts is here and nowhere else.
set -euo pipefail

# Read everything first, so nothing upstream is cut off.
input="$(cat)"
count=0
while IFS= read -r path; do
  [ -n "$path" ] || continue
  case "$path" in
    '"'* | content/* | tests/fixtures/*) echo false && exit 0 ;;
    *.md) count=$((count + 1)) ;;
    *) echo false && exit 0 ;;
  esac
done <<<"$input"
if [ "$count" -gt 0 ]; then echo true; else echo false; fi
