#!/usr/bin/env bash
# Reads changed file paths on stdin, one per line, and prints "true" when the job
# that runs course code must run, "false" otherwise (owner decision, 2026-11-21:
# run it only when the content, the runner or the validator change; a nightly run
# on main covers everything else). When in doubt the answer is "true".
set -euo pipefail

# Git puts a path with unusual characters in double quotes: allow for the quote.
pattern='^"?(content/'
pattern+='|scripts/content/|src/content/|scripts/ci/'
# The validator reads the list of locales from here.
pattern+='|src/i18n/locales\.ts"?$'
pattern+='|tests/fixtures/content/|tests/stubs/|tests/content-|tests/py-harness|tests/verify-wheels'
pattern+='|tests/.*\.pyodide\.test\.ts"?$'
pattern+='|vitest\.pyodide\.config\.mts"?$|tsconfig\.json"?$'
pattern+='|package\.json"?$|pnpm-lock\.yaml"?$|pnpm-workspace\.yaml"?$'
pattern+='|\.github/workflows/(ci|content-exec|content-nightly)\.yml"?$)'

# Read everything first (so nothing upstream is cut off), and drop carriage returns.
input="$(tr -d '\r')"
if grep -Eq "$pattern" <<<"$input"; then echo true; else echo false; fi
