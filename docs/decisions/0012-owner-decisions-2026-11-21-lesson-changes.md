# 0012: Owner decisions of 2026-11-21, on what counts as a change to a lesson

Date: 2026-11-21. Status: accepted. The owner answered the hard-stop note about GitHub
Actions billing and question 2 of the Phase 2 plan in one message. Part A is that message,
word for word. Part B is what follows from it, written by the implementer: it is not more of
the owner's words, and it is reviewed with the pull request that carries this file.

## A. The owner's message

> 1. Billing is settled; Actions jobs run again. Re-run CI on main and on every open pull
>    request, then finish the sign-offs and merges in order.
> 2. What counts as a change to a lesson: only a change to the exercise's `tests`, `solution`
>    or `starter` (compare the fingerprint of those three fields). A changed lesson marks a
>    learner's completion as "needs re-check": the lesson shows as done but with a note, and
>    passing it again clears the note. Changes to concept, example, instructions, translations
>    or `checks` text never affect progress. Quiz changes: a changed question (code, answers or
>    correctIndex) does not invalidate a passed quiz; it only affects the spaced-review pool.
> 3. #50: fix the four findings as the reviewer described; the leak of passing-check source is
>    the one I care most about.
> 4. Agent concurrency: cap it at two implementers plus their reviewers at a time, and note
>    the cap in CLAUDE.md.
>
> Continue.

## B. What follows (the implementer's reading)

This part is not the owner's words.

**Item 1.** The CI runs that never started (on `main` at f7098f5 and on #46) were re-run.
Nothing merges without green CI and the sign-offs on its final commit, as before.

**Item 2** replaces assumption N16 of the Phase 2 plan and part of what item CF1 built (#48,
merged). Nothing stores a fingerprint yet, so no learner data is affected.

| The owner's answer                                                                                  | What was built or planned                                                                    | Effect                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A lesson's fingerprint is of the exercise's `tests`, `solution` and `starter`                       | Starter and tests; the solution never                                                        | The solution joins the fingerprint. A new plan item, CF2, changes the build                                                                                                                                                             |
| "Changes to concept, example, instructions, translations or `checks` text never affect progress"    | A lesson without an exercise was fingerprinted by its title and concept                      | A lesson without an exercise has nothing that counts as a change: its completion is never affected by an edit                                                                                                                           |
| "needs re-check": "the lesson shows as done but with a note, and passing it again clears the note"  | A changed lesson did "not count as done anywhere", and the place to continue from ignored it | A completion stays a completion: the lesson, the course's count and the place to continue from treat it as done. The note is new text on an approved screen, so it is shown to the owner with the lesson screen's next note (section 7) |
| A changed quiz question "does not invalidate a passed quiz; it only affects the spaced-review pool" | The same: a pass stays a pass, and a review item whose question changed is removed when met  | Confirms the plan                                                                                                                                                                                                                       |
| A changed question is one whose "code, answers or correctIndex" changed                             | A quiz item was fingerprinted by its question text or code, never by an answer               | The fingerprint of a quiz item is of its code, its answers and its correct index (CF2)                                                                                                                                                  |

Readings the owner did not state, taken as assumptions and listed in the plan for the owner
to overrule:

- **The English source only.** "Translations … never affect progress" is read as: the
  fingerprint is taken from the English file, as now.
- **A quiz question's wording.** The answer names code, answers and the correct index. A
  change to the question's text alone is read as not a change.
- **A multiple-choice item's options.** The answer names code, answers and the correct index;
  a choice item has options and a correct index only. Its options are read as its "answers"
  and are part of its fingerprint; otherwise a choice question replaced outright, with the
  correct option in the same place, would not count as changed.
- **A lesson that was started and not completed.** The answer speaks of completions. For a
  started lesson whose exercise changed, the plan's earlier rule stays: the lesson shows the
  new starter and offers the learner's earlier code.
- **Practice tasks** are not named in the answer. The plan's rule stays (a task's title and
  starter), as an assumption.
- **A lesson inserted before others** still moves the marks of the lessons after it, because
  progress is kept by position. With this answer those lessons show as done with the note,
  not as not done.
- **Two conditions the security agent set on CF1 are touched**: "never of a solution or an
  answer", and that the tests of a `runtime: "torch"` exercise are not part of the
  fingerprint. The security agent reviewed this pull request and withdrew both: a
  fingerprint never leaves the server, and a hash can only confirm text someone already
  holds. Its ruling and the conditions that replace them (a fingerprint is also never
  written to an export, a log or an error report) are in the plan, sections 5.1 and 12.2.

**Item 3.** The four findings are the reviewer's on #50: the test that times out in CI; the
line reported for an assert written over several lines; compile warnings that put a passing
check's source into the error output; and the field named `op` in the code and `operator` in
the plan (the code is renamed to match the plan). The implementer had them before this
message; the third is treated as the first to prove.

**Item 4.** `CLAUDE.md`, "Process", gains the cap. It is read as: at most two plan items
being built or fixed by implementer agents at the same time, each with its reviewer, qa and,
where marked, security agents.
