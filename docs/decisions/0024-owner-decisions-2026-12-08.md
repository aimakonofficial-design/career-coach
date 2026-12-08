# 0024: Owner decisions of 2026-12-08: six Playwright jobs, the activity rule, issue #167

Date: 2026-12-08. Status: decided by the owner. Recorded with plan item CI3.

## Context

Decision 0022 kept four Playwright jobs and set the line at 20 minutes. Since then both runner
jobs have passed that line on real runs: the runner's Chromium job (`runner-desktop` and
`runner-mobile`) once took 22m15s, and the Firefox and WebKit job took 20m08s, 23m01s and
23m54s. Each of those jobs holds two projects, so the only split that changes no project is one
runner project per job, which makes six jobs.

Separately, qa found that typing in a completed lesson (a draft saved by L3a, #165) made that
lesson the learner's current one on the path and the course page.

Issue #167 is a flaky journey (`e2e/lesson.spec.ts` reads the page title before it has
streamed) and carries smaller follow-ups from the reviews of #164.

## Decision

The owner's words:

> "Playwright: go to six jobs, not eight. Keep the 20-minute line."

> "Activity: typing counts as activity for a lesson that is not completed. For a completed
> lesson, typing alone does not make it the current lesson; a Run does. Drafts are still saved
> in both cases."

> "Issue #167: fine to fix with the next pull request that touches those files."

## Consequences

- Playwright runs in six parallel jobs (plan 11.4 and 11.8; item CI3): desktop with the fixture
  server; mobile with the fixture server; the runner in Chromium on desktop, followed by both
  Lighthouse steps; the runner in Chromium on mobile; the runner in Firefox; the runner in
  WebKit. This replaces decision 0022's "four Playwright jobs". The eight projects, the
  journeys, the checks after each run, Lighthouse's addresses, thresholds and best of two, one
  worker and no retries do not change.
- Decision 0022's other rules stand: the line is 20 minutes, and a job that passes it on a real
  run is split with the owner's approval, never trimmed and never retried; Lighthouse judges
  each address by the best of its two runs; one push per fix round, no re-run of a green run,
  job-minutes in every status note; a run refused for billing is a hard stop.
- Two more jobs repeat their set-up on every run: about 6 more job-minutes a run, by the
  architect's estimate (not measured). The first three real runs of the six jobs are reported
  (plan row CI3).
- If the repository requires status checks by name, four names change and two are new:
  "Playwright desktop (with the fixture server) and Lighthouse" becomes "Playwright desktop
  (with the fixture server)"; "Playwright runner (Chromium, desktop and mobile)" becomes
  "Playwright runner (Chromium, desktop) and Lighthouse" and "Playwright runner (Chromium,
  mobile)"; "Playwright runner (Firefox and WebKit)" becomes "Playwright runner (Firefox)" and
  "Playwright runner (WebKit)". The owner holds those settings.
- `CLAUDE.md` still says "three jobs" in two places. It is the owner's file; the proposed
  wording goes to him with CI3's pull request, and it is not edited until he approves.
- The activity rule is built by its own plan item, ACT1 (#169), not by CI3: the column
  `lesson_progress.activity_at`, set by a Run's report, a reading and a save to a lesson that
  is not completed, orders the resume rule and the course page (plan 7.0, resume rule 1; "As
  built (ACT1)" in section 4.4).
- Issue #167's fix and its follow-ups go with the next pull request that touches those files.
  ACT1 (#169) took the title wait, the centred wrapped labels and the journey for the next
  course already started. CI3 does not rename the Lighthouse step #167 mentions: the step moves
  byte for byte.
