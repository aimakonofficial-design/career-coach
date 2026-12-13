# 0029: Owner decisions of 2026-12-13, later that day: the Playwright split by file, and a standing rule

Date: 2026-12-13. Status: decided by the owner. Supersedes in part decision 0028, whose point 1 said
not to split yet.

## Context

Decision 0028 recorded the owner's instruction to wait for CI5, which prints each test's duration and
the slowest tests per job, and to bring its first run's durations. CI5 merged as #204. Its two runs
with durations:

- **First run, 49104412461.** The desktop job took 17m02s: `desktop` (128 tests) 777.8 s and
  `fixture-desktop` (22 tests) 89.6 s. The mobile job took 19m41s: `mobile` 904.2 s and
  `fixture-mobile` 104.8 s. `lesson-run.spec.ts` took 391 s and 459 s on the two devices and
  `lesson-drafts.spec.ts` 170 s and 194 s.
- **Second run, 49111461855,** the same journeys plus one runner journey from #203, with no change to
  these jobs' tests. The desktop job took 19m26s, with 93.2 s before the first test: `desktop`
  892.6 s and `fixture-desktop` 96.5 s. The mobile job took 19m03s, with 88.8 s before the first
  test: `mobile` 869.9 s and `fixture-mobile` 102.5 s.

So the same 128 desktop tests took 778 s and 893 s on unchanged code. A split by project would move
only about 90 to 105 s. The main session therefore recommended, and the architect designed, a split
by file: the two lesson spec files run in their own jobs. The architect estimated it at 5 to 8 more
billed minutes per full run (arithmetic from one run; the per-job rounding of billing was not checked
against the account).

A correction to 0028, whose body is not edited: its Consequences give #203's run 49104239808 as 17.9
and 19.3 minutes. The figures are 17m59s and 19m21s.

## Decision

The owner's words, 2026-12-13, after the durations were reported:

> 1. Approved: move lesson-run.spec.ts and lesson-drafts.spec.ts into two new Playwright jobs, one
>    desktop and one mobile.
> 2. Standing rule for later splits: when a Playwright job exceeds 20 minutes on two full runs and
>    the durations show which files cause it, you may split it without asking, if the split adds no
>    more than 10 billed minutes per full run. Report it in the next status note with before and
>    after times. Anything larger, ask me.
> 3. The five wording and palette items: put them in one message, each with its options and your
>    recommendation.

## Consequences

- **Plan item CI6 builds the split,** which makes eight Playwright jobs. It changes which job runs
  which journeys and no journey, check, worker count, retry or timeout.
- **The standing rule replaces "a split is the owner's to approve" of decision 0022 only within its
  limits:** two full runs over 20 minutes; the durations name the files; at most 10 more billed
  minutes per full run, by estimate; an estimate is all there is before a split, so if the measured times after it show more than 10, that is reported to the owner as exceeding the rule; reported in the next status note with before and after times.
  Anything larger is asked. The 20-minute line itself is unchanged.
- **The first status note after CI6's first run** reports before and after times.
- **`CLAUDE.md`'s sentence on the Playwright jobs** is the owner's to change and is not edited.
- **The five items of point 3** were sent to the owner again in one message with options and
  recommendations. They remain unanswered and unapproved: the quiz wording proposals and the
  last-attempt line, the small-phone trim, the Free-plan project sentence and the Python palette.
- **qa's reading the same day found that no existing check judges the two lesson files.** A check
  for the new jobs is proposed to the owner and CI6 waits for the answer (plan row CI6).

Followed by 0030: the check proposed for the new lesson jobs was approved the same day.
