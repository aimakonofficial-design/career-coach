# 0006: How the validator runs content code

Date: 2026-11-19 · Status: accepted

## Context

SPEC section 6 says every quiz snippet is executed and its output must equal the stored answer.
Phase 2 runs learners' code in the browser with Pyodide, so the validator should judge code
with the same interpreter. Plan section 5.3 left several points "to be confirmed".

## Decision

- **Interpreter:** the `pyodide` npm package, version 314.0.8, which is Python 3.14.2. Course 1
  needs 3.12 or later (`itertools.batched`); confirmed to work.
- **One worker thread and one fresh interpreter per job**
  (`scripts/content/pyodide-pool.ts`, `pyodide-worker.mjs`). A job cannot depend on what an
  earlier one imported or changed, and nothing a job schedules for later can touch the next
  job or the validator: review of the first version showed both happening with reused
  workers. Up to 4 jobs run at once. Python runs synchronously inside Pyodide, so code that
  never ends is stopped by terminating its thread; the 10-second limit counts from the moment
  Pyodide is ready, and start-up has its own 60-second limit.
- **One harness for Node and the browser:** `src/content/py-harness.ts`. A job is a list of
  parts run in order in one real `__main__` module (a solution, then its tests), so pickle,
  doctest and type hints behave as in ordinary Python; output is captured in Python; the
  source is registered in `linecache` so `inspect.getsource` works on functions. Everything the
  harness uses is bound before content runs, so content cannot forge a result by replacing
  `json.dumps`, `compile` and the like.
- **Packages:** `loadPackagesFromImports`, per part that will run, fetches what the code
  imports. numpy 2.4.6 and sqlite3 come from the Pyodide CDN on first use and are kept in
  `node_modules/pyodide`.
- **What cannot run** is listed in `content/schemas/not-executed.json` (the location the owner
  chose), tied to the exact code by SHA-256. Listed code is syntax-checked only and counted as
  "not executed (needs runner)", never as passed. Code that needs a missing module and is not
  listed is an error; so is a list entry that no longer matches any code.

## Running content code is not sandboxed

Pyodide in Node gives Python a way to the host. What the validator does about it:

- Rule X9: the harness parses each part and refuses code that imports `js`, `pyodide`,
  `pyodide_js` or `_pyodide` before anything runs, and closes the run-time routes to them
  (`__import__`, `importlib`, `exec`, `run_js`).
- The worker has an empty environment, and the Node functions that start processes are
  switched off in it: `os.system()` used to run a real shell on the host; now it ends the job
  as a crash.

This stops accidents. It is not a boundary. The reviewer agent demonstrated two deliberate
routes that still reach the JavaScript global from ordinary modules
(`sys.modules["pyodide.ffi"].register_js_module.__self__.jsproxies["js"]` and a function
constructor reached through `pyodide.webloop`), and from there wrote a file on the host, read
`/etc/hosts`, and started a shell through `process.binding("spawn_sync")`. Node's permission
model cannot be used to contain this: Pyodide 314 calls `process.binding`, which that model
forbids, and does not start under it.

The owner settled the rule in SPEC section 7 on 2026-11-20: "the validator and build execute
course code from the repository in a Node-hosted Pyodide pool that prevents accidents but is not
a security sandbox; it runs only content that passed review in a pull request. Code written by a
learner runs in exactly two places: Pyodide inside the learner's own browser, and the isolated
container runner for torch exercises. Learner code never runs in the validator, the build, or
any server process of the web app."

So the rules are:

- **Only validate content you have read.** On a developer's machine `pnpm content:validate`
  runs course code with that person's privileges.
- **The CI job that runs content code never holds secrets or write access.** It has
  `permissions: contents: read` and nothing after it publishes or deploys. Its exposure is the
  runner's filesystem and network.
- Real isolation needs a container or a separate machine. That belongs with the Phase 4 runner
  for torch exercises, which needs one anyway.

Also known: wheels fetched by Pyodide are not checked against the hashes in `pyodide-lock.json`
when running in Node; the CI content job verifies them itself. Output written below Python's
`sys.stdout` (`os.write(1, ...)`) is not captured. `SystemExit` always counts as a failure,
also with code 0. `inspect.getsource` on a class defined in an earlier part fails.

## Measured on the real package (2026-11-19, 8-core laptop)

All 248 quiz output snippets: **214 executed and printed exactly their stored answer, 0
mismatches, 34 not executed**: 28 import torch, 2 import jax, 3 call `asyncio.run`, 1 starts
threads. Full `pnpm content:validate`: about 90 seconds with one worker per job (66 seconds when workers
were reused). Structure rules alone: under 1 second.

## Consequences

- The stored answers were produced on CPython; Python 3.14 in Pyodide agreed with every one
  that could run.
- **For Phase 2 and Course 2:** `asyncio.run` fails in Pyodide under Node ("WebAssembly stack
  switching not supported"); it needs JSPI. Whether Course 2's async lessons can run in the
  learner's browser depends on the browser's JSPI support and on how the lesson runner calls
  Python. This must be settled before Course 2's screens are written. Threads do not work in
  Pyodide at all.
- Phase 4's server runner (real CPython with torch) removes the not-executed list.
