# 0028: Owner decisions of 2026-12-13: the 20-minute line for the fixture jobs, deployment, and what comes next

Date: 2026-12-13. Status: decided by the owner, in part; what the owner has not answered is listed
under Consequences.

## Context

**The 20-minute line.** Decision 0022 set the line at 20 minutes for a Playwright job: a job that
passes it on a real run is split, never trimmed and never retried, and a split adds billed minutes,
so it is the owner's to approve. Run 49096626087 (PR #202) had the two fixture jobs at 20m00s
(desktop) and 20m01s (mobile). Both passed; nothing was retried or trimmed. The main session
reported it under decision 0022.

**Deployment.** Security's ruling on the window between QZ2b-1 and QZ2b-2 (plan section 7.3, W2)
needs no learner to be able to reach the quiz page until QZ2b-2 merges. The plan rested that on the
runbook's "Status (Phase 1)", and neither security nor the reviewer can confirm from the repository
that no deployment exists outside it, because the accounts are the owner's.

**Five items waiting for the owner.** The designer's wording proposals for the quiz and the last
attempt's line, the small-phone trim, the Free-plan project sentence and the Python palette were
open, each with a recommendation.

## Decision

The owner's words, 2026-12-13:

> 1. Fixture Playwright jobs: do not split yet. Wait for CI5 and bring me its first run's durations
>    with the slowest tests named. If either fixture job goes over 20 minutes on two more full runs
>    before CI5 reports, split into four without asking again.
> 2. No deployment exists outside the repository.
> 3. Put these in one message, each with your recommendation: the quiz wording proposals and the
>    last-attempt line, the small-phone trim, the Free-plan project sentence, and the Python
>    palette.
> 4. The two SPEC sentences and the landing exercise are coming from me.

## Consequences

- **No split was made.** The two full runs after the decision were 17.9 and 19.3 minutes (#203's run 49104239808) and 17m02s and 19m41s (CI5's run 49104412461). None was over 20 minutes. CI5
  reported, so the conditional permission to split lapsed unused.
- **A split still needs the owner's approval.** CI5's first-run figures were given to the owner with
  the main session's recommendation to split by file (`lesson-run.spec.ts` in its own job on desktop
  and mobile). The owner has not answered that. The architect's design, if the owner approves it, is
  in the plan, section 11.8, marked not approved.
- **W2 now rests on the owner's sentence** that no deployment exists outside the repository, not on
  the runbook alone. If a deployment is created before QZ2b-2 merges, the quiz page goes behind a
  flag that is off there, or the alternative in plan section 7.3 applies.
- **The five items of point 3 were sent to the owner in one message with recommendations on
  2026-12-13 and are unanswered.** Nothing in them is approved: not the quiz wording proposals, the
  last-attempt line, the small-phone trim, the Free-plan project sentence or the Python palette.
- **The SPEC sentences and the landing exercise are awaited from the owner.** No agent edits
  `docs/SPEC.md`, and no agent writes the landing exercise.

Superseded in part by 0029: the split by file was approved the same day.

Answered in 0031.
