# 0025: Owner decisions of 2026-12-08: when the CI gates run

Date: 2026-12-08. Status: decided by the owner; three points of how it is built await his
answers (below). Recorded with plan item CI4. Amends decision 0010, items 2 and 4.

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
  **Awaiting the owner (question 1):** the nightly's spend, about 80 job-minutes a night more
  than before, every night. If he says no, the nightly goes back to calling the course-code
  workflow only, one line in `content-nightly.yml`.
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
listed). It runs for: `content/`; `tests/fixtures/content/`; `scripts/content/`;
`src/content/`; `src/i18n/locales.ts`; `tests/**/*.pyodide.test.ts`,
`tests/py-harness-session.ts` and `tests/stubs/`; `vitest.pyodide.config.mts` and
`tsconfig.json`; `package.json`, `pnpm-lock.yaml` and `pnpm-workspace.yaml`;
`.github/workflows/content-exec.yml`. Not for `scripts/ci/`, `ci.yml`, `content-nightly.yml`,
the content unit tests (`tests/content-*.test.ts`, `tests/py-harness.test.ts`,
`tests/verify-wheels.test.ts`), `src/runner/`, `scripts/pyodide/`, `public/` or `patches/`;
the job runs none of those files, and the nightly runs it on everything. A patch under
`patches/` cannot change alone: the lock file records each patch file's SHA-256, and a frozen
install refuses a patch that does not match it (checked on a scratch copy), so a patch always
arrives with a lock-file change, which starts the job. **Awaiting the owner (question 2):** his
yes to this list; nothing merges before it.

**(c) Pull requests that change only `.md` files.** "Docs only" is true only when every
changed path (renames as two paths) ends in `.md`, none is quoted by git, and none is under
`content/` or `tests/fixtures/`; in every other case, a failed comparison included, every job
runs (`scripts/ci/docs-only.sh`, `scripts/ci/changes.sh`). Such a pull request skips the six
Playwright jobs (Lighthouse is inside one), the migrations job and course code. It still runs
typecheck, lint and format, the content rules, the unit tests and the secrets scan.
**Awaiting the owner (question 3):** the unit tests and the secrets scan are kept because an
`.md` change can fail them (a unit test reads `docs/business/design/tokens.md`; gitleaks reads
documents), and migrations are skipped. If he wants exactly "format, lint and the content
rules", the two lines `needs: changes` and `if: needs.changes.outputs.full != 'false'` go on
`unit` and `security` too.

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

**`CLAUDE.md`.** Its two six-jobs sentences, approved by the owner, go with this pull request.
Four more sentences become untrue; the wording below is **proposed, not applied**, and awaits
the owner (question 4):

1. Autonomy: "Squash-merge once CI is green and both agents have signed off on the final
   commit." Proposed: "Squash-merge once the latest `main` is merged into the branch, CI is
   green on that exact commit and both agents have signed off on it
   (`scripts/ci/merge-ready.sh`; `docs/decisions/0025`)."
2. CI gates, after "Do not propose relaxing a gate to move faster.": "CI runs on pull requests
   and nightly on `main`, not on a push to `main`. A pull request that changes only `.md` files
   outside `content/` runs typecheck, lint, format, the content rules, the unit tests and the
   secrets scan, not Playwright, Lighthouse, migrations or course code."
3. CI gates: "course code (`pnpm content:validate`, `pnpm test:content`) when content, the
   runner or the validator change, and nightly on `main` (`docs/decisions/0010`)" becomes
   "course code (`pnpm content:validate`, `pnpm test:content`) when content, the validator, the
   harness or the code that runs Python change, and in the nightly full run on `main`
   (`docs/decisions/0010`, `0025`)".
4. Stop and ask the owner, added to the list: "a failed nightly run on `main`".

**Not verified:** how GitHub treats `ci.yml`'s own `concurrency:` when it is called (GitHub's
documentation does not say; its group, `ci-refs/heads/main` with no cancelling, differs from
the nightly's `content-nightly`, so it cannot cancel its caller by name); and that the nested
call of `content-exec.yml` behaves as on a direct run (GitHub allows ten levels of nesting, and
a nested workflow's permissions can only be the same or narrower). The first night proves both;
it is reported, not started by hand.

## Answers

Questions 1 to 4, and question 5 (if checks are ever required by name, a skipped job counts
as passed), are with the owner. His answers are recorded here with their date.
