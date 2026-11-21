#!/usr/bin/env bash
# Reads changed file paths on stdin, one per line, and prints "true" when the job
# that runs course code must run, "false" otherwise (owner decision, 2026-11-21:
# run it only when the content, the runner or the validator change; a nightly run
# on main covers everything else). When in doubt the answer is "true".
set -euo pipefail

pattern='^(content/'
pattern+='|scripts/content/|src/content/|scripts/ci/'
pattern+='|tests/fixtures/content/|tests/content-|tests/py-harness|tests/pyodide-|tests/verify-wheels'
pattern+='|vitest\.pyodide\.config\.mts$'
pattern+='|package\.json$|pnpm-lock\.yaml$|pnpm-workspace\.yaml$'
pattern+='|\.github/workflows/(ci|content-exec|content-nightly)\.yml$)'

if grep -Eq "$pattern"; then echo true; else echo false; fi
