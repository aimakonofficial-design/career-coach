# 0032: Owner decision of 2026-12-13, in principle: the repository is public during the build and private again before launch

Date: 2026-12-13. Status: decided by the owner in principle; not in effect. The visibility is
unchanged until security's audit reports and the owner changes it personally. Supersedes nothing.
The rule for going private again (section "The rule for going private again") and the plan for CI
cost (section "CI cost after it is private again") are the architect's, written at the owner's
request; the parts that need the owner's answer are listed under "Questions for the owner".

## Context

Facts reported by the main session on 2026-12-13. The architect has no access to GitHub or to the
account and did not check them.

- **Runs refused for billing.** At 16:32 UTC GitHub refused the CI run of pull request #216, and at
  16:41 UTC the scheduled "Nightly on main" run 49135663508. Every job carried: "The job was not
  started because recent account payments have failed or your spending limit needs to be
  increased." No job ran. A run refused for billing is a hard stop (decision 0022), and a failed
  nightly stops `scripts/ci/merge-ready.sh`.
- **The day's use,** from job durations and not from the billing page: about twenty-three completed
  full runs of about 95 to 98 billed minutes each. All 16 jobs of the five workflows run on
  `ubuntu-latest`.
- **GitHub's documentation, as read by the main session that day.** "The use of standard
  GitHub-hosted runners is free: In public repositories"; larger runners are billed there too. Rates
  per minute on a private repository: Linux 2-core x64 $0.006, Linux 2-core arm64 $0.005, Linux
  1-core x64 ("slim") $0.002. On making a repository public: "The code will be visible to everyone
  who can visit GitHub.com", "Anyone can fork your repository", "Actions history and logs will be
  visible to everyone", "All push rulesets will be disabled", and stars and watchers are erased. On
  making it private again: "Public forks are not made private"; they are detached and stay public.
  With no licence file, others "have the right to view and fork" and "no one may reproduce,
  distribute, or create derivative works".
- **Not stated in the pages read:** what artefact and cache storage costs on a public repository.

Facts the architect read in the repository on 2026-12-13:

- There is no licence file at the root of the repository.
- `ci.yml` starts on `pull_request` and when called by another workflow, with `contents: read`. The
  other workflows start on a schedule, by hand or on a push; none uses `pull_request_target`.
- Two repository secrets are named in the workflows, `BACKUP_DATABASE_URL` and `BACKUP_PASSPHRASE`,
  both in the nightly backup workflow, which does not start on a pull request. Whether any secret is
  reachable from a fork is security's question (point 2 of the owner's words) and is not answered
  here.
- `docs/runbook.md` says nothing is deployed: no Vercel project, no staging or production database
  and no Sentry project. Decision 0028 says the same.
- `docs/SPEC.md` section 11 names Phase 6 "Admin, i18n, launch" and ends it "when a stranger can
  sign up, pay, study and cancel without help". Phase 4 adds Stripe, a runner deployed on Fly.io and
  "the webhook flow with Stripe CLI in CI". No phase before 4 needs an account the owner holds in
  CI.

## Decision

The owner's words, 2026-12-13, whole and unchanged:

> Decision in principle: make the repository public during the build to get free Actions
> minutes, and return it to private before launch (before the first real learner or any
> public announcement). Do not change visibility yet.
>
> Security, before I flip it:
>
> 1. Scan the full git history, every branch and every pull request for secrets, keys,
>    tokens, and personal data. Report anything found and what must be rotated.
> 2. Check every workflow is safe with outside pull requests: no secret reachable from a
>    fork, and outside contributors' runs need approval.
> 3. List the repository settings I should change myself when I flip it, step by step.
> 4. Confirm what stays in my local .env only and has never been committed.
>
> Architect: record this as a decision, including the rule for going private again and
> the plan for CI cost after that (cheaper runners).
>
> Tell me when it's safe and I will change the visibility myself. Billing: I will
> [raise the limit / fix the payment] so the three signed pull requests can merge now.

Recorded without interpretation:

- The last sentence holds a choice in square brackets that was not filled in. It is quoted as sent.
  Which of the two the owner does, and when the refused runs may be started again, is the owner's
  to say.
- It is a decision in principle. Nothing changes until security reports on the four points and the
  owner changes the visibility. No agent changes the visibility or any other repository setting, at
  any time, in either direction.

### Security audit: result recorded here when it reports

Empty on purpose. Security's report on the owner's four points is added here, with its date, by a
later change to this file. Until then nothing in this file says the repository is safe to make
public.

## The rule for going private again

The owner's trigger is "before launch (before the first real learner or any public announcement)".
In the terms of the plan and the spec:

1. **The repository is private before the first of these happens,** whichever phase it falls in:
   - any person other than the owner is invited to, or able to, sign in to a deployment of the app
     (a tester, a friend, the second private user of Phase 6 and a paying learner all count);
   - anything about the product is announced or published outside the repository (a post, a landing
     page at a public address, a waiting list, an email);
   - a production deployment exists, whether or not anyone has been told its address.
2. **Latest point, if none of those has happened:** before the first plan item of Phase 6 is built.
   Phase 6 is the launch phase and its stop condition needs a stranger.
3. **An earlier stop, to be asked each time:** before any plan item stores a secret of an account
   the owner holds in the repository's Actions settings, or connects a deployment to the
   repository. By the spec this first happens in Phase 4 (Stripe CLI in CI, the Fly.io runner) or
   with the first staging deployment, whichever is planned first. The agents stop there and ask the
   owner whether the repository goes private first. The architect recommends that it does; see
   question 2.
4. **Who does it.** The owner, personally. For every agent the visibility is a hard stop under
   decision 0007 (an account the owner holds; publishing). An agent that sees a trigger of point 1
   or 3 coming stops the item that would cause it and tells the owner.
5. **Where the reminder lives (proposed; this file only records it).**
   - Every status note, while the repository is public, carries one line: that it is public, since
     which date, and whether any trigger of points 1 to 3 is within the next phase.
   - Each phase plan written while it is public (`docs/plans/phase-N.md`) names, in its risks, the
     items that would meet point 1 or 3, and the architect marks them "stop: visibility".
   - `docs/runbook.md` gets a short section, "Before the first deployment", whose first step is the
     owner making the repository private; the docs agent writes it when the visibility changes.
   - The main session reads the visibility at the start of each phase and reports it. The command
     is believed to be `gh repo view --json visibility`; the architect did not run it.

### What must not happen while it is public

- No real credential, key or token in a commit, a pull request, an issue, a comment, a workflow log
  or an uploaded artefact. Gitleaks stays a gate; it reads commits and does not read issues,
  comments or logs, so those are each author's care.
- No data about a real person: no learner data, no email address, no export from any database. The
  files in `content/private/` named by the spec for Phase 6 are not committed while it is public.
- No production or staging deployment is connected to the repository, and no deploy key or
  provider token is stored in its settings, without the stop of point 3.
- No agent approves a workflow run of an outside contributor, merges an outside pull request,
  answers an outside issue or changes a repository setting. Those are the owner's.
- Nothing in an issue, a pull request or a status note that the owner would not want read by
  anyone: these are public too, and so are the logs and artefacts of every run still kept by
  GitHub, including those made while it was private.

## CI cost after it is private again

Arithmetic from the rates above and about 97 billed minutes per full run. It is not a bill: the
plan's included minutes, the rounding of each job and the storage charges were not checked against
the account.

| Runner for every job     | Per full run | At 23 full runs a day |
| ------------------------ | ------------ | --------------------- |
| Linux 2-core x64 (today) | about $0.58  | about $13.40          |
| Linux 2-core arm64       | about $0.49  | about $11.20          |

- **arm64 saves one sixth at most,** and only for the jobs that can move. Playwright is 8 of the 16
  jobs after CI6 and most of the minutes.
- **The 1-core runner costs a third of the x64 rate,** but a job on one core may take longer, and a
  job that takes three times as long saves nothing. It can only suit jobs that are short and do
  not start browsers or a database. Their share of the 97 minutes is not known to the architect:
  the status notes report totals.
- **Not known, and to be measured rather than assumed:** whether Playwright's Chromium, Firefox and
  WebKit builds install and pass on the arm64 runner; whether the `postgres:16-alpine` service
  container starts there; whether the 1-core runner supports service containers at all; whether
  Pyodide's course-code job behaves the same on arm64; how long each job takes on each runner.
- **Timings and the 20-minute line (decision 0022).** A slower runner can push a Playwright job
  over 20 minutes, and decision 0029's rule would then split it and add minutes. A job moves only
  if two full runs on the new runner stay under 20 minutes, read from the durations CI5 prints.
- **Lighthouse.** Scores depend on the machine. The Lighthouse job moves only if, on unchanged
  `main`, five runs on the new runner give every address at least 0.90 for performance and
  accessibility by the existing best-of-two rule, with no change to any threshold or setting. If
  not, that job stays on x64.
- **A runner change is proposed, not made.** It could change what a gate measures, so under
  decision 0017 item 10 each move is proposed to the owner with its measurements and waits.
- **Self-hosted runners.** Not on a public repository: a pull request from a fork could run code on
  the machine (the architect's recollection of GitHub's guidance, not read that day). On a private
  repository it is a machine and an account the owner would hold, so it is the owner's matter and
  is not planned here.

Recommended order of trials, none of which replaces a gate job while it is tried:

1. From the last three full runs, a table of billed minutes per job, so each later step has a
   number. This costs nothing.
2. A hand-started trial workflow, on a branch, that runs the non-browser jobs (static, unit,
   content, migrations, security) on arm64. Adopt per job if green on two runs and not slower by
   more than a quarter.
3. The same for the eight Playwright jobs and Lighthouse on arm64, by the two rules above.
4. The 1-core runner for the jobs of step 1 that take under three minutes and use no service
   container.
5. Only then, anything that needs the owner's account.

Whether the trials of steps 2 to 4 are free while the repository is public depends on whether
arm64 and 1-core runners count as "standard" there. The architect does not know; it is checked
before the first trial, and a trial that would be billed is asked first.

## Consequences

- **What the owner accepts by going public.** Going private later recalls nothing that was copied
  or forked while public; forks stay public. That covers `content/` (lesson text, solutions, hidden
  tests, quiz answers), `docs/SPEC.md`, `docs/business/`, the decision records, and the history of
  issues, pull requests and Actions logs. With no licence file, copying is not permitted but is
  not prevented.
- **Push rulesets are disabled on going public,** by GitHub's page as quoted. Which protections the
  repository has now and how each is restored is point 3 of the owner's words to security.
- **Outside pull requests.** The setting that makes an outside contributor's run wait for approval
  is the owner's to set, and each approval is the owner's. No agent approves one.
- **`scripts/ci/merge-ready.sh` is unchanged,** and so is every gate. Free minutes change the cost
  of a run, not what must pass.
- **The spending rule stays.** Larger runners are billed on a public repository too, and all
  runners after it is private again. "Stop and tell me if a run is refused for billing" (decision 0022) stands, with one push per fix round and no re-run of a green run. Whether those two limits
  may relax while runs are free is the owner's to say (question 5).
- **Nothing is built from this file.** It adds no plan item. The reminder of point 5 and the trials
  start only after the owner answers.

## Questions for the owner

1. Is the rule of points 1 and 2 the intended reading of "before launch", and does a staging
   deployment that only the owner can open count as a trigger?
2. Point 3: does the repository go private before the first owner-account secret is stored for CI
   (Phase 4 by the spec), as the architect recommends, or does it stay public through Phases 4 and
   5 with those secrets in its settings?
3. Is the loss described in the first consequence accepted, and is the repository to stay without
   a licence file while public?
4. May the reminder of point 5 be put in place (status-note line, plan risks, runbook section)?
5. While runs are free, do "one push per fix round" and "no re-running green runs" stay as they
   are?
6. May the runner trials be run, and may they be run while the repository is public?
7. Fewer full runs by batching changes is not the architect's to decide and is not proposed here.
   Does the owner want it considered?
8. What does the owner's plan include in free minutes for a private repository? Without it the
   table above is an upper bound.
