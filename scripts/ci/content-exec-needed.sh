#!/usr/bin/env bash
# Reads changed file paths on stdin, one per line, and prints "true" when the job that runs
# course code must run, "false" otherwise. It runs for the content, the validator, the harness
# and the code that executes Python (the owner's decision 1b of 2026-12-08, decision 0025; the
# list awaits his yes), and for nothing else: not for scripts/ci/, ci.yml or the unit tests of
# the content code, which that job never runs. The nightly full run on main covers the rest.
# When in doubt the answer is "true".
set -euo pipefail

# Git puts a path with unusual characters in double quotes: allow for the quote.
# 1, 2: the content and the fixture content. 3, 4: the validator, the harness and the code
# that executes Python.
pattern='^"?(content/|tests/fixtures/content/|scripts/content/|src/content/'
# 5: the validator reads the list of locales from here.
pattern+='|src/i18n/locales\.ts"?$'
# 6: what `pnpm test:content` runs, the one helper it imports and the stub it aliases.
pattern+='|tests/.*\.pyodide\.test\.ts"?$|tests/py-harness-session\.ts"?$|tests/stubs/'
# 7: how those tests and the validator are compiled and resolved.
pattern+='|vitest\.pyodide\.config\.mts"?$|tsconfig\.json"?$'
# 8: Pyodide's version and packages, tsx, vitest and ajv (a patch changes the lock file too).
pattern+='|package\.json"?$|pnpm-lock\.yaml"?$|pnpm-workspace\.yaml"?$'
# 9: the job's own steps.
pattern+='|\.github/workflows/content-exec\.yml"?$)'

# Read everything first (so nothing upstream is cut off), and drop carriage returns.
input="$(tr -d '\r')"
if grep -Eq "$pattern" <<<"$input"; then echo true; else echo false; fi
