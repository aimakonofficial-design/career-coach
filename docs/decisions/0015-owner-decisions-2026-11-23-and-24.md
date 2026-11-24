# 0015: Owner decisions of 2026-11-23 (a later message) and 2026-11-24

Date: 2026-11-24. Status: accepted. The owner sent one more message on 2026-11-23, later the
same day as decision 0014, and one on 2026-11-24. Part A is those two messages, word for word,
and the two texts the owner approved by reference (proposed by the security agent and by the
reviewer, and shown to the owner before the second message). Part B is what follows from them,
written by the implementer: it is not more of the owner's words, and it is reviewed with the
pull request that carries this file.

## A. The owner's messages

### A.1 2026-11-23, later the same day as decision 0014

> Decisions:
>
> 1. Retired ids per course for deliberate removals: agreed.
> 2. Quiz reveal and attempt limits stay as assumed (N3, N4). A pass remains self-reported.
> 3. Delete the .DS_Store files under content/.
>
> Continue.

### A.2 2026-11-24

> Decisions:
>
> 1. Approved: add security's sentence (the worker-thread wording) to CLAUDE.md "Where code
>    runs" and to decision 0006.
> 2. Approved: the proposed --no-exec wording in CLAUDE.md's commands table, and add the
>    kept-ids check to the gate list and pnpm content:kept-ids to the commands. Keep
>    CLAUDE.md under 150 lines; tighten other lines if needed and show me what was cut.
> 3. docs/content-spec.md: you may fix the stale --no-exec wording and complete the list of
>    nesting forms to match rule X10 (except\*, the async forms, elif, a loop's else).
> 4. Courses: a published course id is never renamed; change its title instead. A deliberate
>    removal is recorded in a list of retired course ids, which are never reused. Without
>    that entry, CI refuses a removed or renamed course, as now.
> 5. Lesson 8: I will send a content fix that removes the hand-raised AssertionError.
>    Nothing to do until it arrives.
>
> Continue.

### A.3 The two texts approved by reference in A.2, items 1 and 2

These are the agents' proposals. The owner approved them in A.2; they are not the owner's own
wording.

Security's sentence (the security agent's proposal):

> Parsing and compiling course code with Python's own parser (validator rule X10) is not
> running it: it happens in a worker thread of the validator, with and without `--no-exec`, on
> content that has not been reviewed yet, and executes no statement of that content.

The `--no-exec` wording (the reviewer's proposal):

> `--no-exec` for the structure rules plus X10, which parses exercise tests with Python and
> runs no course code

## B. What follows (the implementer's reading)

This part is not the owner's words.

**A.1, item 1.** "Retired ids per course for deliberate removals" is read as plan item DK1's
`retired_deliverable_ids`: a deliverable id that was published and is removed on purpose is
listed in its course, is never reused, and is then not an error for the kept-ids check. DK1's
first part, the ids for the 62 courses, is on main (#89); the deliverable-id check and
`retired_deliverable_ids` are on main (#90).

**A.1, item 2.** Assumptions N3 (after a failed quiz only which answers were wrong are shown)
and N4 (five quiz attempts an hour per course and 20 an hour per learner) of the Phase 2 plan
are now decisions, and a pass stays self-reported (plan section 4.5). QZ1 (#87, merged) was
built to them. The plan marks them as decided.

**A.1, item 3.** Done on 2026-11-23 in the development checkout only: the two `.DS_Store`
files under `content/` were git-ignored and never in the repository, so no commit carries the
deletion. The implementer suggests, as a follow-up and not as a decision, that
`tests/content-sanitize.test.ts` skip such files, so that a stray `.DS_Store` does not fail it
on the owner's machine.

**A.2, items 1 to 3** are this pull request. Item 1: the sentence is added to the "Where code
runs" bullet of `CLAUDE.md` and to decision 0006 (as a section marked with the date and this
decision, without a change to the text already there). Item 2: the `--no-exec` clause of the
`pnpm content:validate` row in `CLAUDE.md` takes the approved wording, `pnpm content:kept-ids <base>`
is added to the commands (on the row of `pnpm content:build`, to keep the file under 150
lines) and the kept-ids check to the list of CI gates; some other lines of `CLAUDE.md` were
re-wrapped or tightened to stay under 150 lines, and the pull request description lists each,
as the owner asked. Item 3: `docs/content-spec.md` says that `--no-exec` runs the structure
rules plus X10 (about two seconds, where it said "a second or less"), and the list of forms
an `assert` must not be nested in is completed with `except*`, `async def`, `async for`,
`async with`, `elif` and the `else` of a loop.

**A.2, item 4.** The retired course ids are on main (#95): a list in
`content/retired-courses.json`, with rule C5 and the kept-ids check. The check refuses a removed
or renamed course unless the course's id is in that list; an id in the list is never reused, and
without the entry the check fails, as it did before. A published course id is never renamed: its
title is changed instead.

**A.2, item 5.** Nothing is done until the owner's content fix arrives. Rule X10 (plan item
VA1) is on main (#91) and does not flag a hand-raised `AssertionError`, so lesson 8 is left as it is.

**Numbering.** The decisions the Phase 2 plan promised for its last item (the runner, and
progress with fingerprints) were to be 0015 and 0016. This file takes 0015, so they are
renumbered 0016 and 0017 in the plan.
