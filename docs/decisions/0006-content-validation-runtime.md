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
  source is registered in `linecache` so `inspect.getsource` works on functions. The built-ins
  and functions the harness calls by name (`compile`, `exec`, `eval`, `getattr`, `repr`,
  `json.dumps`, the redirects and the like) are bound before content runs, so code that
  replaces one of those names by accident does not change the verdict. That is all it does:
  code that sets out to forge a result can, for example through the harness's own frame or
  the JSON encoder (corrected 2026-11-22; the earlier text said content "cannot forge a
  result", which was never true).
- **One judge for exercises, from phase 2 item R2 (2026-11-21):** an exercise's `tests` run in
  the harness's part mode `"checks"`: one top-level statement at a time, in the namespace the
  code under test left, stopping at the first that raises. The result carries a report (how
  many checks, how many passed, which statement failed, and for an `assert` with one
  comparison the operator and `repr` of both sides). The validator uses this mode for X4 and
  X6, and the lesson page will use the same text in the learner's browser, so the two cannot
  judge differently. A checks part is the last part of a job. The report is read through
  `parseSnippetResult`, which accepts only the exact shape. It is not evidence: code under
  test runs in the interpreter that writes the report and can make it say anything (a test
  demonstrates one way), which is why completion stays self-reported (phase 2 plan, 4.5).
- **How `"checks"` compares with `"run"` on the same tests.** What holds, and is tested on
  about sixty cases and on every Course 1 solution, starter and wrong answer
  (`tests/*checks.pyodide.test.ts`): the same pass or fail; the same `error` (part, type,
  message, line, module); the same stdout and stderr. Everything is compiled before the first
  step runs and outside the capture of output, so a syntax error runs nothing and a compile
  warning is in neither result. What is known to differ:
  - The text of the tests is not registered in `linecache`, so a warning or a traceback
    printed while a check runs shows `<tests>` and the line number but does not quote the
    line (under `"run"` it does). This is deliberate: the source of a check that passed is
    never in the result. For the same reason `inspect.getsource` on a function that the tests
    themselves define fails under `"checks"`; on the code under test it works.
  - Each statement is its own code object: the call stack is two or three frames deeper
    (visible to `sys._getframe`, `traceback.extract_stack`, a recursion limit); module-level
    annotations in the tests are set up per statement, not once.
  - On a failed comparison the two operands live until their `repr` has been taken, so a
    `__del__` or a generator's clean-up runs slightly later.
  - What `__str__` of the exception and `__repr__` of the operands print while the failure is
    described is discarded (under `"run"` `__str__` runs outside the capture as well).
  - A line reported for an `assert` with one comparison that fails inside the harness (false,
    or the comparison raises) is the line where the comparison starts, which is what `"run"`
    gives in every case tested; a comparison spread over lines in a way not tested could
    differ by a line.
- **Packages:** `loadPackagesFromImports`, per part that will run, fetches what the code
  imports. numpy 2.4.6 and sqlite3 come from the Pyodide CDN on first use and are kept in
  `node_modules/pyodide`.
- **What cannot run** is listed in `content/schemas/not-executed.json` (the location the owner
  chose), tied to the exact code by SHA-256 within its course (the `file` and `item` fields are
  for the reader and are not checked; one entry covers every item of that course with the same
  code). Listed code is run as well and has to fail: a listed snippet that runs here is an
  error (X8), so the list cannot switch the check off for code that works. A listed snippet
  that fails is counted as "not executed (needs runner)", never as passed, and its stored
  answer is not verified by anything until the Phase 4 runner exists. Code that needs a
  missing module and is not listed is an error; so is a list entry that no longer matches any
  code. The plan (5.4) said listed code is "compiled only" while its X8 row said "listed but
  does run: error"; the X8 row is what is built.
- **The list as the owner confirmed it** (2026-11-21, decision 0010): 34 entries: 28 need
  torch, 2 need jax, three use `asyncio.run` and one starts a thread (neither works in
  Pyodide under Node). The Phase 4 container runner executes all of them; until then they
  are reported as "not executed", never as passed.
- Only what a snippet prints to stdout is compared; output on stderr is ignored.

## Running content code is not sandboxed

Pyodide in Node gives Python a way to the host. What the validator does about it:

- Rule X9: the harness parses each part and refuses code that imports `js`, `pyodide`,
  `pyodide_js` or `_pyodide` before anything runs. At run time only `js` and `pyodide_js`
  are unavailable (`__import__("js")` fails and is reported as X9; `run_js` raises).
  `pyodide` and `_pyodide` can still be imported at run time, for example with
  `__import__("pyodide")`, `importlib.import_module("_pyodide")` or `exec("import pyodide")`:
  X9 catches the import statement, not a determined author.
- The worker is started with an empty environment (Python sees only Pyodide's own default
  variables), and the Node functions that start processes are
  switched off in it: `os.system()` used to run a real shell on the host; now it ends the job
  as a crash.

This stops accidents. It is not a boundary. The reviewer agent demonstrated two deliberate
routes that still reach the JavaScript global from ordinary modules
(`sys.modules["pyodide.ffi"].register_js_module.__self__.jsproxies["js"]` and a function
constructor reached through `pyodide.webloop`), and from there wrote a file on the host, read
`/etc/hosts`, and started a shell through `process.binding("spawn_sync")`. Node's permission
model cannot be used to contain this: Pyodide 314 calls `process.binding`, which that model
forbids, and does not start under it.

The owner settled the rule in SPEC section 6 on 2026-11-20: "the validator and build execute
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
when running in Node. `pnpm content:verify-wheels` does that check, and the CI content job
runs it on the restored cache before any content code and again at the end. It protects
against a corrupted or compromised download, and against a bad package file saved to the cache
by an earlier run. It does not protect against course code: that runs without a sandbox in the
same job and could rewrite a package, the lock file or the check itself, so a green check at
the end says nothing about malicious content. The defence against that is review of content
before it merges, and a job that holds no secrets and cannot write.

Output written below Python's
`sys.stdout` (`os.write(1, ...)`) is not captured. `SystemExit` always counts as a failure,
also with code 0. `inspect.getsource` on a class defined in an earlier part fails.

## Measured in CI (2026-11-21, GitHub-hosted runner, run 44894694032)

The content job took 26 min 46 s: the Pyodide tests 12 min 56 s and `pnpm content:validate`
13 min 15 s (about 100 s on the laptop). The pool then used one worker fewer than the machine
has cores, which is a single worker on a small runner; it now uses one per core. The plan
(section 5.6) says that above 5 minutes the pool size is revisited first; that is done here,
and validation then took 9 min 55 s and 5 min 42 s in the two runs below. The whole job has since been measured at
23 min 11 s on a pull request (run 44902079110, Pyodide tests 12 min 34 s) and 13 min 26 s on
`main` (run 44904236337, started by hand), so expect 13 to 23 minutes. The owner then
decided (decision 0010) not to pay for larger runners: course code runs on a pull request only
when the content, the runner or the validator changed, and every night on `main`.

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

## Parsing is not running (owner, 2026-11-24; decision 0015)

Parsing and compiling course code with Python's own parser (validator rule X10) is not running
it: it happens in a worker thread of the validator, with and without `--no-exec`, on content
that has not been reviewed yet, and executes no statement of that content.
