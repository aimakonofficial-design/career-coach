# 0032: Owner decision of 2026-12-13: the repository is public during the build and private again before launch

Date: 2026-12-13. Status: decided by the owner; in effect since 2026-12-13, when the repository was made public
by the main session under the owner's override, the single flip described in "The
single flip the owner authorised" (the main session's record, in that section). That used up the
authorisation: going private again, and any further visibility or settings change, is the owner's
action only. Supersedes nothing.
The rule for going private again (section "The rule for going private again") and the plan for CI
cost (section "CI cost after it is private again") are the architect's, written at the owner's
request; the questions that needed the owner's answer, and the answers, are under "Questions for the owner, and the answers of 2026-12-13".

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
- Two repository secrets are named in the workflows (named, not set), `BACKUP_DATABASE_URL` and `BACKUP_PASSPHRASE`,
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

```text
Decision in principle: make the repository public during the build to get free Actions
minutes, and return it to private before launch (before the first real learner or any
public announcement). Do not change visibility yet.

Security, before I flip it:
1. Scan the full git history, every branch and every pull request for secrets, keys,
   tokens, and personal data. Report anything found and what must be rotated.
2. Check every workflow is safe with outside pull requests: no secret reachable from a
   fork, and outside contributors' runs need approval.
3. List the repository settings I should change myself when I flip it, step by step.
4. Confirm what stays in my local .env only and has never been committed.

Architect: record this as a decision, including the rule for going private again and
the plan for CI cost after that (cheaper runners).

Tell me when it's safe and I will change the visibility myself. Billing: I will
[raise the limit / fix the payment] so the three signed pull requests can merge now.
```

Recorded without interpretation (the last two paragraphs of the quotation are overtaken by the
owner's second message below: "Tell me when it's safe and I will change the visibility myself" by
the single authorised flip, and the bracket by the owner's billing answer):

- The last sentence holds a choice in square brackets that was not filled in. It is quoted as sent.
  Which of the two the owner does, and when the refused runs may be started again, is the owner's
  to say.
- What held at the first message: it was a decision in principle, and nothing changed until
  security reported on the four points and the owner changed the visibility. Apart from the single
  flip the owner authorised in their second message (below), no agent changes the visibility or
  any other repository setting, in either direction.

## The owner's answers, 2026-12-13 (second message)

The owner's words, whole and unchanged:

```text
Decisions:

Billing: I am not adding money. Do not start any run now. Keep working locally until
the repository is public.

Audit: you may install gitleaks with Homebrew for this scan, this once. If that is not
possible, give me the exact command to run myself.

Owner override, this one time: when the security audit reports nothing that must be
fixed or rotated, you do the flip yourself:
- make the repository public,
- set "Require approval for all external contributors",
- turn on GitHub's secret scanning and push protection.
If the audit finds anything at all, stop and tell me instead. If a setting cannot be
changed from the command line, give me the exact clicks for that one only. Update
record 0032 to say I authorised this single flip; going private again stays my action
only.

After the flip, re-run the refused nightly (49135663508) and, if green, merge #212,
#214, #213 in that order.

Record 0032:
1. Your reading of "before launch" is right. A staging deployment only I can open is
   not a trigger.
2. Agreed: private again before the first owner-account secret is stored for CI, so
   before Phase 4.
3. Accepted: nothing copied or forked while public can be recalled. No licence file.
4. Yes to the reminder in status notes, phase plans and the runbook.
5. "One push per fix round" and "no re-running green runs" stay as they are.
6. Cheaper-runner trials: yes, after current Phase 2 work, only where they cost nothing
   while public, and no third-party account without asking me.
7. I am on GitHub Free: 2,000 included minutes a month for private repositories.

Continue.
```

## The owner's third message, 2026-12-13

The owner's words, whole and unchanged:

```text
Decisions:

1. I accept that the two personal email addresses in the commit history become public.
   No new repository. From now on, set commits to use my GitHub noreply address so no
   more are added; tell me if I need to change an account setting for that myself.
2. Yes, delete the 7 unexpired Playwright report artefacts before the flip.
3. The backup guard is the first pull request after the flip, ahead of other new work.
   No repository secret is added while public.
4. Batching full runs: not needed while runs are free. Raise it again before the
   repository goes private.

With that, do the flip under my override as you described, with Actions off during the
change. Then re-run the nightly and, if green, merge #212, #214, #213 in that order.

Continue.
```

What it decides, with the owner's number:

1. The two personal email addresses in the commit history become public: accepted. No new
   repository. From now on commits use the owner's GitHub noreply address; the owner asked to be
   told of any account setting they must change themselves (see "Left for the owner").
2. The 7 unexpired Playwright report artefacts are deleted before the flip.
3. The backup guard (see the audit's "To do") is the first pull request after the flip, ahead of
   other new work. No repository secret is added while the repository is public.
4. Batching full runs is closed for now ("not needed while runs are free") and is raised again before
   the repository goes private (point 6 of the rule).

The flip itself was then done, as the section below records.

## The single flip the owner authorised

The owner authorised the main session, this one time, to make the repository public, to set "Require approval for all external contributors" and to turn on GitHub's secret scanning and push protection. The condition is in the owner's words: "when the security audit reports nothing that must be fixed or rotated", and "If the audit finds anything at all, stop and tell me instead." A setting that cannot be changed from the command line is given to the owner as exact clicks, for that one only. Going private again stays the owner's action only. After the flip, the refused nightly run 49135663508 is re-run and, if it is green, pull requests #212, #214 and #213 are merged in that order.

**What happened (the main session's record, 2026-12-13).** The audit reported one thing to decide, the email addresses (next section), and the main session stopped and told the owner. The owner answered in a third message (above), and the flip was done under the override, with Actions off during the change. The main session:

1. deleted the 7 unexpired Playwright report artefacts;
2. looked inside the 9 remaining artefacts (`link-status`: the link checker's text reports) and found only link reports, no address and no scanner hit;
3. set this repository's local commit address to the account's GitHub noreply address;
4. switched Actions off;
5. made the repository public;
6. set fork pull request approval to "all external contributors" (read back from the API as `all_external_contributors`);
7. turned on secret scanning and push protection (read back as enabled; 0 alerts at that time);
8. confirmed default workflow permissions read-only, pull request approval by Actions off, 0 secrets, 0 variables, 0 forks and one collaborator (the owner's account);
9. switched Actions back on;
10. re-ran the refused nightly 49135663508 (attempt 2).

All three settings could be changed from the command line; none was left to the owner as clicks. **This used up the single authorisation.** Any further visibility or settings change is the owner's. The nightly re-run was green at attempt 2, and #212, #214 and #213 merged in that order on 2026-12-13 (see the plan, section 11.8).

### Security audit: the findings, 2026-12-13

These are the security agent's and the main session's findings. They are not the owner's words and
the owner answered the question under "Found" in their third message.

**Covered.**

- 988 commits (151 merge commits and 837 others) on 66 branches and 145 pull request heads, 4,497 file versions; 145 pull requests, 71
  issues, 113 comments; the five workflows and the one of pull request #214; 24 job logs from 3 of
  the 515 runs.
- First by pattern search. Then, with the owner's permission (their second message), gitleaks 8.30.1
  was installed with Homebrew on 2026-12-13 and run over all refs (gitleaks reported 833 commits scanned; it
  does not diff the 151 merge commits, which the pattern search covered by file version; the
  difference of four from the 837 others is not explained: the main session did not find out which
  four, and the pattern search covered every file version of all 988) and over
  the saved pull request, issue, comment and log text. Three hits, all deliberate fakes: the
  `ghp_FAKE...` marker of issue #61's proof in `ci1-proof-marker.txt`, quoted in one pull request,
  and a test constant in `tests/sentry-output.test.ts`.

**Result for secrets.**

- No real credential was found; nothing needs rotating.
- `.env` was never committed and is ignored; no key file, dump or Google client-secret file was ever
  committed.
- The repository has no Actions secrets, variables or environments. No workflow uses
  `pull_request_target`. The workflows' tokens are read-only.

**Found, and the reason the flip was not made at once.** Two personal email addresses are the author and
committer addresses of the commits (about 850 and 136 commits: the security agent's approximate counts of commits by author address, not a partition of the 988) and would become public. They cannot
be removed without rewriting history, and pull request references cannot be rewritten. The owner
decided in their third message (above): accepted, no new repository.

**To do before or at the flip.**

- The owner's GitHub email-privacy setting, for future commits (see "Left for the owner").
- Seven unexpired Playwright report artefacts (not opened): deleted with the owner's OK (done, see
  above).
- A guard so that `nightly-backup.yml` refuses to run while the repository is public (its artefact,
  an encrypted dump, would be downloadable), and no repository secret added while it is public.
- The 21 design screenshots were opened and show no personal data.

**Recommended, not blocking.** Actions pinned by commit rather than by tag; `persist-credentials:
false` in `nightly-backup.yml`; old run logs.

**Not verified.** 512 of the 515 run logs; the contents of artefacts; unreachable commits on GitHub;
the edit history of pull request and issue text; binary files other than the screenshots; whether
the app refuses the CI-only `AUTH_SECRET` outside tests.

## Left for the owner (not done by any agent)

- **The account setting "Keep my email addresses private"** (GitHub account Settings, then Emails;
  the label was not verified today). It is needed because the commits GitHub itself creates when a
  pull request is squash-merged use the account's address, which the local git setting does not
  control.
- **From the audit's checklist, not part of the override and so not done:**
  - a ruleset on `main` blocking force pushes and deletion;
  - restricting which actions may run;
  - Dependabot alerts;
  - private vulnerability reporting;
  - interaction limits to collaborators.

## The rule for going private again

The owner's trigger is "before launch (before the first real learner or any public announcement)".
In the terms of the plan and the spec:

1. **The repository is private before the first of these happens (the owner's answer 1: this reading of "before launch" is right; a staging deployment only the owner can open is not a trigger),** whichever phase it falls in:
   - any person other than the owner is invited to, or able to, sign in to a deployment of the app
     (a tester, a friend, the second private user of Phase 6 and a paying learner all count);
   - anything about the product is announced or published outside the repository (a post, a landing
     page at a public address, a waiting list, an email);
   - a production deployment exists, whether or not anyone has been told its address.
2. **Latest point, if none of those has happened:** before the first plan item of Phase 6 is built.
   Phase 6 is the launch phase and its stop condition needs a stranger. In practice this point is overtaken by point 3, since Phase 4 comes first.
3. **An earlier trigger, now the rule (the owner's answer 2, 2026-12-13):** the repository is
   private again before the first secret of an account the owner holds is stored in the repository's
   Actions settings for CI, so before Phase 4. Connecting a deployment to the repository without
   storing such a secret is not covered by the owner's answer: the agents stop that item and ask the
   owner (the architect's stop, unchanged). A staging deployment only the owner can open is not by
   itself a trigger (answer 1).
4. **Who does it.** The owner, personally. For every agent the visibility is a hard stop under
   decision 0007 (an account the owner holds; publishing). An agent that sees a trigger of point 1
   or 3 coming stops the item that would cause it and tells the owner.
5. **Where the reminder lives (approved by the owner's answer 4, 2026-12-13; this file records the approval, and the edits to status notes, phase plans and the runbook were made with this change, PR #218).**
   - Every status note, while the repository is public, carries one line: that it is public, since
     which date, and whether any trigger of points 1 to 3 is within the next phase.
   - Each phase plan written while it is public (`docs/plans/phase-N.md`) names, in its risks, the
     items that would meet point 1 or 3, and the architect marks them "stop: visibility".
   - `docs/runbook.md` gets a short section, "Before the first deployment (repository visibility)", which
     gives the triggers, one step before going private and one check after it; written with this change (PR #218).
   - The main session reads the visibility at the start of each phase and reports it. The command
     is believed to be `gh repo view --json visibility`; the architect did not run it.
6. **Before the owner makes it private (the owner's third message, answer 4):** batching full runs
   to save minutes is raised with the owner again. It was closed for now as "not needed while runs
   are free".

### What must not happen while it is public

- No real credential, key or token in a commit, a pull request, an issue, a comment, a workflow log
  or an uploaded artefact. Gitleaks stays a gate; it reads commits and does not read issues,
  comments or logs, so those are each author's care.
- No data about a real person: no learner data, no email address, no export from any database. The
  files in `content/private/` named by the spec for Phase 6 are not committed while it is public.
- No repository secret is added while it is public (the owner's third message, answer 3: "No
  repository secret is added while public").
- No production or staging deployment is connected to the repository, and no deploy key or
  provider token is stored in its settings, without the stop of point 3.
- No agent approves a workflow run of an outside contributor, merges an outside pull request,
  answers an outside issue or changes a repository setting. Those are the owner's, apart from the single flip above.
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

**The owner's plan (answer 7, 2026-12-13):** GitHub Free, with 2,000 included minutes a month for
private repositories. As arithmetic only, at about 97 billed minutes a full run that is about 20
full runs a month. For comparison, the day of 2026-12-13 alone used about 2,100 job-minutes by job
durations as run (unrounded); the same runs rounded up per job, as billing does, come to roughly 2,200 (not a bill). The owner is not adding money (their billing answer), so no run was started
until the repository was public.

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
before the first trial, and a trial that would be billed is asked first. By the owner's answer 6 the trials start after the current Phase 2 work, a trial that would cost anything is not run while public, and no third-party account is used without asking.

## Consequences

- **What the owner accepts by going public.** Going private later recalls nothing that was copied
  or forked while public; forks stay public. That covers `content/` (lesson text, solutions, hidden
  tests, quiz answers), `docs/SPEC.md`, `docs/business/`, the decision records, and the history of
  issues, pull requests and Actions logs. With no licence file, copying is not permitted but is
  not prevented.
- **Push rulesets are disabled on going public,** by GitHub's page as quoted. Which protections the
  repository has now and how each is restored is point 3 of the owner's words to security.
- **Outside pull requests.** The setting that makes an outside contributor's run wait for approval
  was set under the owner's override (the flip above); each approval of an outside run remains the owner's. No agent approves one.
- **`scripts/ci/merge-ready.sh` is unchanged,** and so is every gate. Free minutes change the cost
  of a run, not what must pass.
- **The spending rule stays.** Larger runners are billed on a public repository too, and all
  runners after it is private again. "Stop and tell me if a run is refused for billing" (decision 0022) stands, with one push per fix round and no re-run of a green run. The owner's answer 5 (2026-12-13) keeps both as they are while runs are free.
- **Nothing is built from this file.** It adds no plan item. The reminder of point 5 (approved) was
  made with this change (PR #218); the trials (approved, answer 6) are later changes.

## Questions for the owner, and the answers of 2026-12-13

The numbers in "Answer" are the owner's own numbering in their second message; it does not match
this list after question 6.

1. Is the rule of points 1 and 2 the intended reading of "before launch", and does a staging
   deployment that only the owner can open count as a trigger? **Answered (owner's answer 1):** the
   reading is right; a staging deployment only the owner can open is not a trigger.
2. Point 3: does the repository go private before the first owner-account secret is stored for CI
   (Phase 4 by the spec), or does it stay public through Phases 4 and 5? **Answered (owner's answer
   2):** private again before the first owner-account secret is stored for CI, so before Phase 4.
   This is now the rule, not a recommendation.
3. Is the loss described in the first consequence accepted, and is the repository to stay without a
   licence file while public? **Answered (owner's answer 3):** accepted that nothing copied or
   forked while public can be recalled; no licence file.
4. May the reminder of point 5 be put in place (status-note line, plan risks, runbook section)?
   **Answered (owner's answer 4):** yes, in status notes, phase plans and the runbook.
5. While runs are free, do "one push per fix round" and "no re-running green runs" stay as they are?
   **Answered (owner's answer 5):** they stay as they are.
6. May the runner trials be run, and may they be run while the repository is public? **Answered
   (owner's answer 6):** yes, after the current Phase 2 work, only where they cost nothing while
   public, and no third-party account without asking the owner.
7. Fewer full runs by batching changes is not the architect's to decide and is not proposed here.
   Does the owner want it considered? **Closed for now (third message, answer 4):** "not needed while runs are free"; raised again before the repository goes private (point 6 of the rule).
8. What does the owner's plan include in free minutes for a private repository? **Answered (owner's
   answer 7):** GitHub Free, 2,000 included minutes a month for private repositories (the cost
   section gives the arithmetic).

The audit's question about the email addresses is closed: see "The owner's third message".
