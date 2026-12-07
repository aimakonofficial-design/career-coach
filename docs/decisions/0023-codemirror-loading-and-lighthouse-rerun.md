# 0023: How CodeMirror loads, "no second chunk", and one re-run of a failed Lighthouse job

Date: 2026-12-07. Status: decided by the owner, on the architect's ruling on #152. Recorded with
plan item L2 (#152).

## Context

L2 loads CodeMirror at the first idle moment after the page's `load` event and swaps it in over
the textarea (plan phase 2, section 4.3). On head 43efdd7 of #152 the lesson Lighthouse step
failed: English 0.82 and 0.93, Russian 0.82 and 0.77 (best 0.82, under 0.90), with total
blocking times of 740, 308, 733 and 1093 ms. The same step had passed on the earlier head
ec30891 (English best 0.98, Russian best 0.97).

Local measurements (production builds, 4x CPU throttling, the Russian and English lesson 2):

- The fix round between ec30891 and 43efdd7 added no measurable main-thread work: long tasks and
  blocking time were the same on both heads.
- L2 itself added one long task that main does not have: CodeMirror's second chunk (`967`,
  219 kB) evaluated in a single task of 62 to 70 ms, and the page became interactive about
  0.7 s later than main in the local Lighthouse runs.

The architect ruled on #152 (the PR comment "Architect's ruling: L2, when and how CodeMirror
loads"): keep loading at idle after `load`, but evaluate CodeMirror in several tasks, one group
of packages per task with a real yield between them. Loading on the learner's first touch of
the editor, and waiting for a quiet main thread, were refused: the first puts the work under
the learner's hand, the second only moves it out of the measurement. Changing nothing and
re-running was refused too.

## Decision

The owner's words, 2026-12-07:

> 1. "L2: the architect's ruling stands — fix the cause, don't relocate it. Proceed."
>
> 2. "'No second chunk' (from #155) means no added package and no bloat, not a ban on
>    splitting; the editor arriving as several small files of the same total size is fine."
>
> 3. "Lighthouse re-run: approved as proposed — one re-run of the single failed job, only when
>    local measurements show the page costs no more than main, both results reported, a second
>    failure treated as real and stopped. No need to ask me before that one re-run."

## Consequences

- CodeMirror is evaluated at idle after the load event in several tasks, one group of packages
  per task, with an idle moment between them, and the editor is made in a task of its own. It
  is never loaded on the learner's first touch of the editor, and never held back to fall
  outside a measurement. No task of the editor's loading may run longer than 50 ms at the
  throttle the lesson Lighthouse step is measured with locally (plan 4.3, "As built (L2)").
- For syntax highlighting (#155), "no second chunk" reads "no added package and no bloat". The
  editor already arrives as several chunks of about the same total size.
- One re-run of a single failed lesson Lighthouse job is allowed, without asking the owner,
  only when local measurements show that the page costs no more than main. Both runs' results
  are reported. If the re-run fails too, the failure is treated as real: no third run and no
  push to try again. A green run is still never re-run (decision 0022).

## Outcome (2026-12-07)

- **The split was built and failed.** On head a90abb1 of #152 CodeMirror was evaluated in six
  groups, one per task at idle after load, and the lesson Lighthouse step failed again: English
  0.78 and 0.85, Russian 0.82 and 0.84 (blocking 1038, 605, 715 and 663 ms).
- **The raw traces showed why.** At 4x CPU locally no task of the editor's loading was over
  50 ms. At 18x, the stand-in for CI's machines, every group was still a long task of its own
  (`state` 51 to 61 ms, `view` 117 to 166, `language` 65 to 78, `commands` 26 to 34, Python 106
  to 132, making the editor 186 to 218), and blocking in the first 5 seconds was main 429 to
  574 ms, the single-chunk head 816 to 1077 ms and the split head 780 to 1037 ms. `view` is one
  module and cannot be divided further. Lighthouse run locally at 18x had stopped measuring
  before these tasks, which is why it looked fine.
- **CodeMirror is parked.** The architect ruled again on #152: no design is in sight that keeps
  CodeMirror loading unprompted and passes, and the choice is the owner's (no CodeMirror in
  Phase 2 with highlighting by an overlay on the textarea; CodeMirror on desktop only; at the
  learner's request; or a changed measurement). #152 is reduced to the textarea editor (plan
  item L2a); CodeMirror is plan item L2b, a hard stop for the owner's choice, kept on the branch
  `park/p2-l2b-codemirror` (a90abb1). #155 depends on it.
- **The single-re-run rule stands as the owner gave it.** It was not used on a90abb1: the local
  measurements showed a page that costs more than main, and that was the second failure.
