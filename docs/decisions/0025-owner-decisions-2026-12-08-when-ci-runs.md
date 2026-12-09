# 0025: Owner decisions of 2026-12-08: when the CI gates run

Date: 2026-12-08; the owner's answers of 2026-12-09 are under "Answers". Status: decided by the
owner. Recorded with plan item CI4. Amends decision 0010, items 2 and 4.

## Context

On 7 December CI used 3,366 job-minutes in 43 runs. Thirteen of those were full runs on
`main` after a merge (about 1,020), and the course-code job (about 26 minutes a run) started
29 times, often for changes that it never executes (journey pin lists under `scripts/ci/`,
`ci.yml`). Pull requests that change only documentation ran the six Playwright jobs as well.

## Decision

The owner's words:

> "1\. Spend, approved changes to when gates run (what each gate checks stays the same):
>
> a. No full CI run on main after a merge. A pull request merges only when the latest main is
> merged into it and CI is green on that exact commit. The nightly full run on main stays, and
> a failure there is a hard stop.
>
> b. Course-code job: trigger only on content/, the validator, the harness and the code that
> executes Python. A change to journey pin lists or other files under scripts/ci/ does not
> trigger it. Propose the exact path list and wait for my yes before merging.
>
> c. A pull request that changes only .md files runs format, lint and the content rules, not
> Playwright, Lighthouse or course code.
>
> d. Cancel a run when a newer commit is pushed to the same pull request.
>
> Build a to d as one small CI pull request with the usual reviews, security included.
>
> 2\. The hold is lifted once #171 merges. Push the CLAUDE.md change together with the CI pull
> request above, not on its own."

## Consequences

**(a) No run on a push to `main`.** `ci.yml` runs on pull requests and when the nightly calls
it (`workflow_call`), not on a push.

- There was no nightly full run: "Content nightly" ran course code only. So that "the nightly
  full run on main stays", "Nightly on main" (`content-nightly.yml`, 02:41 UTC) now calls the
  whole of `ci.yml`, course code included, once; its own course-code call is gone. A failure
  opens or updates the issue "nightly: the full run failed on main", from a separate job that
  checks nothing out and can only write issues. That issue is a hard stop.
  The owner approved its spend, about 80 job-minutes a night more than before, on 2026-12-09
  (answer 1a).
- On the nightly the event is `schedule`, so "What needs to run?" answers "everything" and the
  secrets scan reads `main`'s history at the tested commit (`MAIN_SHA`); a `push` event is
  now refused by the scan as unknown.
- "Latest main merged in and green on that exact commit" is enforced at merge time by `main`'s
  copy of `scripts/ci/merge-ready.sh` (the runbook, "Merging a pull request"), not by a CI
  job. Before the merge it refuses unless: the pull request is based on `main` and holds
  `main`'s tip, fetched by name; the newest pull-request run of that head and branch has
  finished with every job named in `main`'s `ci.yml`, each a success or skipped only where
  `main`'s own copies of the filters allow it; the run was not re-run, or re-run once for the
  Lighthouse job alone (the owner's rule of 2026-12-07; the first result is printed to be
  reported); no open issue is found by the nightly reporter's own search, under its title now
  or before CI4; and the latest finished nightly run on `main` succeeded less than 36 hours
  ago. A failed nightly cannot be waived; a missing or older one is refused unless the owner
  waives it, and the script is run with `NIGHTLY_WAIVER="<his words and date>"`, which it
  prints. It warns when the pull request changes `.github/workflows/` or `scripts/ci/`. After
  the merge, `--after` proves that `main`'s new commit has the tip seen as its parent and the
  tree CI tested. A difference is a hard stop. Merges are one at a time. Tried on the merge of
  #170: `main` 6791870 has the tree of the tested head 87f07f7.
- A re-run is told from the jobs' start times: on run 48056740952 (2026-12-08), after the
  Lighthouse job alone was re-run, attempt 2 listed every other job with attempt 1's start
  time and the re-run job with a new one. That is one observed run; when the times cannot tell,
  the script refuses.
- The pull request that brings the script, #172, cannot be checked by it: `main` then has no
  `docs-only.sh` and still names the job "Does course code need to run?". It is checked by
  hand against the same list. It changes `content-exec.yml` (the header comment), which is on
  the course-code list before and after, so its final run executes course code through the
  changed `ci.yml`.
- A skipped job reports "Success" to GitHub's status checks and does not block a merge even
  when it is required (GitHub's documentation, "Using conditions to control job execution").
  So required checks alone could not tell a skip from a pass; the script reads each job's
  conclusion.
- Caches saved on `main` (the pnpm store, the Pyodide wheels) are now saved only by the
  nightly; a pull request opened after a lock-file change merged that day installs without
  a cache. Slower, not wrong.

**(b) The course-code trigger** (`scripts/ci/content-exec-needed.sh`, the one place it is
listed). By the owner's answer 1b of 2026-12-09, a path is listed only if the job's own commands
execute or import it, or check it as content. What they execute and import was traced from the
job's steps through TypeScript's own resolver, and `tests/ci-content-exec-graph.test.ts` keeps
it so: it fails when the list misses a file they reach or names a tracked file they do not.
The list:

- the content they check: `content/`, `tests/fixtures/content/`;
- the validator and the code that executes Python: `scripts/content/` `validate.ts`,
  `discover.ts`, `report.ts`, `link-status.ts`, `execute.ts`, `pyodide-pool.ts`,
  `python-parse.ts`, `verify-wheels.ts`, `pyodide-worker.mjs`, `assert-scan-worker.mjs`;
- the rules and the harness: `src/content/rules/`, and `src/content/` `assert-placement.ts`,
  `findings.ts`, `host-list.ts`, `html-rules.ts`, `html-scan.ts`, `json.ts`, `link-check.ts`,
  `link-status.ts`, `links.ts`, `py-harness.ts`, `python.ts`, `schema-validator.ts`,
  `test-messages.ts`, `tree.ts`, `types.ts`, `words.ts`; `src/i18n/locales.ts`;
- the harness's tests: `tests/**/*.pyodide.test.ts`, `tests/py-harness-session.ts`;
- how they are compiled and resolved: `vitest.pyodide.config.mts`, `tsconfig.json`;
- the packages: `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, and
  `prisma.config.ts`, which the install's postinstall (`prisma generate`) executes;
- the job's own steps: `.github/workflows/content-exec.yml`.

Against the list the owner was shown on 2026-12-08, the trace removed `tests/stubs/` (the
configuration aliases the stub, nothing imports it) and the files of `scripts/content/` and
`src/content/` that nothing the job runs reaches (`build.ts`, `check-urls.ts`, `kept-ids.ts`,
`out-dir.ts`; `compile.ts`, `compiled.ts`, `deliverable-id.ts`, `fallback.ts`,
`fingerprint.ts`, `sanitize.ts`), and added `prisma.config.ts`. Nothing under `src/runner/` is
reached, so none of it is listed. Packages under `node_modules` are not followed: the manifest
and the lock file stand for them. An `import()` of anything but a literal fails the test.
`prisma/schema.prisma` is read by `prisma generate` but neither executed nor imported, so it is
out. Not listed either: `scripts/ci/`, `ci.yml`, `content-nightly.yml`, the content unit tests
(`tests/content-*.test.ts`, `tests/py-harness.test.ts`, `tests/verify-wheels.test.ts`),
`scripts/pyodide/`, `public/`, `patches/`; the nightly runs the job on everything. A patch
under `patches/` cannot change alone: the lock file records each patch file's SHA-256, and a
frozen install refuses a patch that does not match it (checked on a scratch copy), so a patch
always arrives with a lock-file change, which starts the job.

**(c) Pull requests that change only `.md` files.** "Docs only" is true only when every
changed path (renames as two paths) ends in `.md`, none is quoted by git, and none is under
`content/` or `tests/fixtures/`; in every other case, a failed comparison included, every job
runs (`scripts/ci/docs-only.sh`, `scripts/ci/changes.sh`). Such a pull request skips the six
Playwright jobs (Lighthouse is inside one), the migrations job and course code. It still runs
typecheck, lint and format, the content rules, the unit tests, and the secrets scan and dependency audit (one job), as the
owner confirmed on 2026-12-09 (answer 1c). He did not name the migrations job; skipping it for
a docs-only pull request is the architect's ruling's reading of his list, and he can overrule
it (the two lines `needs: changes` and `if: needs.changes.outputs.full != 'false'` come off
`migrations`).

**(d) Cancel on a newer push** was already in place (`cancel-in-progress` for pull requests,
grouped by the pull request's ref); it is now pinned by the gate test. The nightly's call is
never cancelled by it. A cancelled run's minutes up to the cancel are still billed.

**Secrets.** A direct push to `main` (none is planned; merges are squash-merges of pull
requests) is no longer scanned at once: its history is scanned on the next pull request's run
and by the nightly (security's review of #172, section 6).

**The first night.** qa's nine-point checklist for the first nightly full run is a comment on
#172; the first run is reported against it, not started by hand.

**What each gate checks is unchanged.** What changes is when: `main` itself is tested at night
and by the tree check after each merge; `pnpm audit` on `main` shows a new advisory on the
next pull request or the nightly; documentation-only pull requests are not held to
Playwright, Lighthouse, migrations and database tests; course code no longer runs for
changes under `scripts/ci/`, to `ci.yml` or to the validator's unit tests.

**Amends decision 0010:** item 2 (the trigger list above replaces "the change touches …, or
the workflows themselves", and "a pull request or a push to `main`" becomes "a pull request");
item 4 (the merge rule gains "with the latest `main` merged in, checked by
`scripts/ci/merge-ready.sh`").

**`CLAUDE.md`.** Its two six-jobs sentences and the four sentences below go with this pull
request. The owner approved the four on 2026-12-09 (answer 1d) on condition that the reviewer
confirms each describes the built behaviour and the file stays under 150 lines (149). The
reviewer of #172 confirmed sentences 1, 3 and 4 and the first half of sentence 2. The docs-only
half of sentence 2, as first worded, left out `tests/fixtures/` and the dependency audit; the
reviewer's corrected wording was approved by the owner the same day (the second quote under "Answers") and is the one applied.

1. Autonomy: "Squash-merge once the latest `main` is merged into the branch, CI is green on that
   exact commit and both agents have signed off on it (`scripts/ci/merge-ready.sh`;
   `docs/decisions/0025`)." Confirmed, applied.
2. CI gates, after "Do not propose relaxing a gate to move faster.": "CI runs on pull requests
   and nightly on `main`, not on a push to `main`. A pull request that changes only `.md` files
   outside `content/` and `tests/fixtures/` runs typecheck, lint, format, the content rules, the
   unit tests and the secrets scan and dependency audit, not Playwright, Lighthouse, migrations
   or course code." The first half confirmed by the reviewer; the second in the reviewer's
   wording, approved by the owner. Applied.
3. CI gates: "course code (`pnpm content:validate`, `pnpm test:content`) when content, the
   validator, the harness or the code that runs Python change, and in the nightly full run on
   `main` (`docs/decisions/0010`, `0025`)". Confirmed, applied, as approved: it says when the
   job runs, and the list in (b) is what those words cover, with the packages and configuration
   that code is built from.
4. Stop and ask the owner, added to the list: "a failed nightly run on `main`". Confirmed,
   applied.

**Not verified:** how GitHub treats `ci.yml`'s own `concurrency:` when it is called (GitHub's
documentation does not say; its group, `ci-refs/heads/main` with no cancelling, differs from
the nightly's `content-nightly`, so it cannot cancel its caller by name); and that the nested
call of `content-exec.yml` behaves as on a direct run (GitHub allows ten levels of nesting, and
a nested workflow's permissions can only be the same or narrower). The first night proves both;
it is reported, not started by hand.

## Answers

The owner, 2026-12-09, verbatim:

> "1\. #172:
>
> a. Nightly full run on main: yes. A failure there is a hard stop.
>
> b. Course-code paths: include a path only if the course-code job's own commands execute or
> import it. src/runner/ stays out unless that job's tests import from it; if they do, include
> only those files. Add a test that fails when the job imports something outside the list. Put
> the final list in the status note.
>
> c. Docs-only pull requests keep unit tests and the security scan, plus format, lint and the
> content rules. No Playwright, Lighthouse or course code.
>
> d. The four CLAUDE.md wordings are approved if the reviewer confirms each describes the built
> behaviour and the file stays under 150 lines. Quote them in the status note."

The owner, 2026-12-09, later the same day, verbatim:

> "Approved: put the reviewer's corrected docs-only sentence into CLAUDE.md, provided the full
> sentence still lists format, lint, unit tests and the content rules among what a docs-only
> pull request runs, together with the secrets scan and dependency audit. Quote the final
> sentence in the next status note. Merge #172 when its reviews confirm."

How each is built is in (a) to (d) above. Question 5 (if checks are ever required by name, a
skipped job counts as passed) was for information and needs no answer.
