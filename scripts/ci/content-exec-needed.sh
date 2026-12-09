#!/usr/bin/env bash
# Reads changed file paths on stdin, one per line, and prints "true" when the job that runs
# course code must run, "false" otherwise. A path is listed only if the job's own commands
# execute or import it, or check it as content (the owner's decisions 1b of 2026-12-08 and
# 2026-12-09, decision 0025); tests/ci-content-exec-graph.test.ts fails when the list misses a
# file they reach or names one they do not. Not scripts/ci/, ci.yml, src/runner/ or the
# content unit tests: the job runs none of them. The nightly full run covers everything.
set -euo pipefail

# Git puts a path with unusual characters in double quotes: allow for the quote.
# 1, 2: the content and the fixture content the job checks.
pattern='^"?(content/|tests/fixtures/content/'
# 3: the validator and the code that executes Python, file by file.
pattern+='|scripts/content/(validate|discover|report|link-status|execute|pyodide-pool|python-parse'
pattern+='|verify-wheels)\.ts"?$|scripts/content/(pyodide-worker|assert-scan-worker)\.mjs"?$'
# 4: the validator's rules, all of them, and what they and the harness import.
pattern+='|src/content/rules/|src/content/(assert-placement|findings|host-list|html-rules|html-scan'
pattern+='|json|link-check|link-status|links|py-harness|python|schema-validator|test-messages|tree'
pattern+='|types|words)\.ts"?$|src/i18n/locales\.ts"?$'
# 5: what `pnpm test:content` runs, and the one helper it imports.
pattern+='|tests/.*\.pyodide\.test\.ts"?$|tests/py-harness-session\.ts"?$'
# 6: how those tests and the validator are compiled and resolved.
pattern+='|vitest\.pyodide\.config\.mts"?$|tsconfig\.json"?$'
# 7: the packages and their versions (a patch changes the lock file's hash); the install's
# postinstall, `prisma generate`, executes prisma.config.ts; pnpm's configuration and install
# hooks (neither exists yet).
pattern+='|package\.json"?$|pnpm-lock\.yaml"?$|pnpm-workspace\.yaml"?$|prisma\.config\.ts"?$'
pattern+='|\.npmrc"?$|\.pnpmfile\.cjs"?$'
# 8: the job's own steps.
pattern+='|\.github/workflows/content-exec\.yml"?$)'

# Read everything first (so nothing upstream is cut off), and drop carriage returns.
input="$(tr -d '\r')"
if grep -Eq "$pattern" <<<"$input"; then echo true; else echo false; fi
