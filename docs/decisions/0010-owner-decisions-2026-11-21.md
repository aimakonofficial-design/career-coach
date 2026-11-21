# 0010: Owner decisions of 2026-11-21

Date: 2026-11-21. Status: accepted. The owner's words are quoted; what follows each quote is
how it is built.

## 1. Course access is gated by enrolment

> "Issue #27: gate course access now. A signed-in user may open a course only if they are
> enrolled in a track that contains it, or have role admin. Unenrolled users get a 404, not a
> 403, so the internal track's existence is not revealed. Add the enrollment check to the
> content loader's access layer so every page goes through it, with tests for enrolled,
> unenrolled, admin, and internal track. For now the only enrollment is my admin user on the
> Frontier track; Phase 3 creates enrollments from the path engine."

How it is built is the implementer's proposal within that decision, not more of the owner's
words; it is reviewed with the pull request that builds it:

- Learner state is a table: `enrollments` (user, track). Users already have a `role`
  (`learner`, `mentor`, `admin`).
- Pages do not call the content store directly. They ask an access layer in `src/server`
  that takes the signed-in user, answers "not found" for a course the user may not open, and
  only then reads content. A course the user may not open and a course that does not exist
  look the same.
- Proposed, for the owner to confirm: the owner's account is made admin and enrolled on
  Frontier with a command the owner runs with their own email address, so that no address is
  stored in the repository.

As built (pull request "course access"):

- `src/server/course-access.ts`: `courseAccess(userId)` gives a page the three content reads
  it needs (`getCourse`, `getScreens`, `getScreen`), each answering `null` for a course the
  user may not open. The role and the enrolments are read once per request, on every
  request, so a change takes effect on the next page load.
- An enrolment in an internal track opens its courses: the enrolment is the permission.
  A mentor is treated as a learner. A session whose user row is gone opens nothing.
- ESLint forbids every file under `src` outside `src/server` to import the content store,
  the Prisma client or the operator repository, by alias, relative path or dynamic import
  (`tests/import-rules.test.ts` lints examples of each and checks that, in `src`, only the
  access layer imports the content store). What it does not stop: a page importing
  `@/server/db` (the home page does, since Phase 0), or a new file inside `src/server`
  that re-exports the store. Review has to catch those.
- `pnpm course-access admin <email>` and `pnpm course-access enroll <email> <track>` (see
  the runbook). The first version was named `pnpm access`, which is a command of pnpm
  itself and never reached the script; review caught it before merge.
  `src/server/repositories/admin.ts` is the one repository that looks a user up by email
  address; it is for the command line only.
- Known limits, for the owner: no confirmation is asked before making someone admin (the
  command prints the database it acts on); there is no undo command and no audit record;
  a learner who follows a shared link to a course they may not open sees "Page not found",
  as decided, and will think the link is broken; a page already open in a tab stays
  readable after access is removed until it is reloaded. `docs/SPEC.md` does not mention
  enrolments; this decision is the record until the owner amends the spec.
- Not covered: the home page does not list courses yet, so there is nothing to filter there;
  when a track or dashboard page arrives it must list only what `courseAccess` opens.

## 2. Course code runs in CI only when it can have changed, and every night

> "CI: run the code-execution job only when files under content/, the runner, or the validator
> change (path filters), plus a nightly run on main that opens an issue on failure. Keep the
> schema and rule validation on every PR; it is fast. Do not pay for larger runners."

- Every pull request: the job "Content rules and build" runs `pnpm content:validate --no-exec`
  (every structure rule) and `pnpm content:build`. No course code runs in it.
- The job that runs course code (the Pyodide tests and `pnpm content:validate` with execution,
  13 to 23 minutes as measured on 2026-11-21) runs on a pull request or a push to `main` only when the change touches
  `content/`, `scripts/content/`, `src/content/`, their tests and fixtures, the Pyodide test
  configuration, the package manifest or lockfile, or the workflows themselves
  (`scripts/ci/content-exec-needed.sh`, tested). Without a base commit to compare with, it runs.
- "Content nightly" runs the same job on `main` every night and opens or updates one issue
  when it fails. The issue is opened by a separate job that checks nothing out, because the
  job that runs course code must not be able to write anything (decision 0006).
- This replaces the gate "`pnpm content:validate` with code execution on every pull request".
  A change that cannot affect course code or its runner is no longer held to it; the nightly
  run is the backstop.
- Proven so far: the nightly workflow was started by hand on `main` after the merge and
  passed (run 44904236337). Not yet proven: its issue-opening job, which has only ever been
  skipped. A nightly run costs 13 to 23 minutes, roughly 400 to 700 Actions minutes a month.

## 3. The not-executed list is confirmed

> "Not-executed list: confirmed as it stands (28 torch, 2 jax, 3 asyncio.run, 1 threads).
> Phase 4's container runner executes all of them; until then they report as 'not executed',
> never as passed."

`content/schemas/not-executed.json` stays as reviewed. The validator's summary keeps the
"not executed" count apart from "executed".

## 4. Merging without branch protection

> "Branch protection: I will upgrade the GitHub plan. Until then the merge rule in CLAUDE.md
> is the gate; do not merge anything whose final commit lacks green CI and both sign-offs."

Unchanged in practice: every merge so far has had both sign-offs and green CI on its final
commit. Advice for when the plan is upgraded, not a decision: require the always-on jobs,
including "Content rules and build" and "Does course code need to run?" (if that job fails,
the code-execution job is skipped). The code-execution job is skipped on changes that do not
need it; how a skipped called workflow appears to a required-check setting has not been
verified.
