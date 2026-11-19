# 0006: How the validator runs content code

Date: 2026-11-19 · Status: accepted

## Context

SPEC section 6 says every quiz snippet is executed and its output must equal the stored answer.
Phase 2 runs learners' code in the browser with Pyodide, so the validator should judge code
with the same interpreter. Plan section 5.3 left several points "to be confirmed".

## Decision

- **Interpreter:** the `pyodide` npm package, version 314.0.8, which is Python 3.14.2. Course 1
  needs 3.12 or later (`itertools.batched`); confirmed to work.
- **One fresh interpreter per snippet.** A snippet cannot depend on what an earlier one imported
  or changed, so "passes" means "passes on its own". Measured cost: about 0.95 s per fresh
  interpreter.
- **Worker threads.** Python runs synchronously inside Pyodide, so a snippet that never ends
  can only be stopped by terminating its worker. `scripts/content/pyodide-pool.ts` runs up to
  4 workers, stops a snippet after 10 seconds, and replaces a worker after 25 jobs to bound
  memory. The worker itself is plain JavaScript (`pyodide-worker.mjs`) so it loads without a
  TypeScript loader.
- **One harness for Node and the browser:** `src/content/py-harness.ts`. A job is a list of parts
  run in order in one namespace (a solution, then its tests); output is captured in Python with
  `contextlib.redirect_stdout` and `redirect_stderr`; the source is registered in `linecache`
  so `inspect.getsource` works in tests.
- **Packages:** `loadPackagesFromImports` fetches what a snippet imports. numpy 2.4.6 and
  sqlite3 are fetched from the Pyodide CDN on first use and cached in `node_modules/pyodide`;
  CI caches that folder.
- **What cannot run** is listed in `content/schemas/not-executed.json` (the location the owner
  chose), tied to the exact code by SHA-256. Listed code is syntax-checked only and counted as
  "not executed (needs runner)", never as passed. Code that needs a missing module and is not
  listed is an error; so is a list entry that no longer matches any code.
- **Host access:** Python in Pyodide can import `js` and reach the host. Rule X9 rejects code
  that imports `js`, `pyodide` or `pyodide_js` before running it. This is a check on the source
  text, not a sandbox: the CI job that runs content code must hold no secrets.

## Measured on the real package (2026-11-19, 8-core laptop)

All 248 quiz output snippets: **214 executed and printed exactly their stored answer, 0
mismatches, 34 not executed**: 28 import torch, 2 import jax, 3 call `asyncio.run`, 1 starts
threads. Full `pnpm content:validate`: 66 seconds. Structure rules alone: under 1 second.

## Consequences

- The stored answers were produced on CPython; Python 3.14 in Pyodide agreed with every one
  that could run.
- **For Phase 2 and Course 2:** `asyncio.run` fails in Pyodide under Node ("WebAssembly stack
  switching not supported"); it needs JSPI. Whether Course 2's async lessons can run in the
  learner's browser depends on the browser's JSPI support and on how the lesson runner calls
  Python. This must be settled before Course 2's screens are written. Threads do not work in
  Pyodide at all.
- Phase 4's server runner (real CPython with torch) removes the not-executed list.
