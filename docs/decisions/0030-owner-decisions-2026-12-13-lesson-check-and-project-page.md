# 0030: Owner decisions of 2026-12-13, third message: the lesson check, the project page without "Next: Quiz", and the five items

Date: 2026-12-13. Status: decided by the owner, in part; the five items are not decided.

## Context

Decision 0029 approved moving `lesson-run.spec.ts` and `lesson-drafts.spec.ts` into two new
Playwright jobs (plan item CI6), and recorded that qa found no existing check judges those two
files. A check for the new jobs was proposed to the owner, and CI6 waited for the answer.

Three questions were open. They are the main session's, as put to the owner:

- **The check.** "The new check for the lesson jobs (A: add it, which I recommend; B: split without
  it)." The check is row CI6's: after each of the two new lesson jobs, every test of every
  `LESSON_SPECS` file is in the report, none is skipped, each passed once at its first attempt; it
  fails on an unknown project, on zero tests, or on a stale or missing report.
- **The project page.** "Any objection to the project page shipping without 'Next: Quiz' until the
  quiz page is linked." Plan rows J1b-1 and QZ2b-3; decision 0027, P2 (a), asked for a filled
  "Next: Quiz" at all times.
- **The five items** listed in decision 0028: the quiz wording, the last-attempt line, the
  small-phone trim, the Free-plan project sentence and the Python palette.

## Decision

The owner's words, 2026-12-13, the third message of the day:

> Decisions:
>
> 1. Lesson jobs: A, add the new check. Say in the next status note what it adds per full
>    run.
> 2. Project page: no objection to shipping without "Next: Quiz" until the quiz page is
>    linked, provided the page still has a visible way back to the course. Add "Next: Quiz"
>    in the pull request that links the quiz page.
> 3. Show me the five wording and palette items now, in full, in one message: for each, the
>    exact proposed text or colours, the alternatives, and your recommendation. For the
>    palette, include a screenshot of a lesson's code in the proposed colours on desktop and
>    phone.
>
> Continue.

## Consequences

Each is the main session's or the architect's reading of the owner's words, not the owner's.

- **(a) The main session's reading: CI6 is built with the new check.** The next status note says what the check adds per full run, as the owner asked: an estimate if CI6 has no full run yet, and the measured figure in the first note after CI6's first run.
- **(b) The main session's reading: the project page ships without "Next: Quiz" until QZ2b-3.**
  The owner's condition, "provided the page still has a visible way back to the course", is met by the "Back to course" control in row J1b-1 (the designer's choice): filled, or a plain link in the one state where another control is filled (the course done, "Go to Course N"; the architect's ruling), and never removed. It must be kept by any
  later change to that page, with a journey that asserts the control is visible. "Next: Quiz" is
  added in QZ2b-3, "the pull request that links the quiz page". For the project page this settles
  the departure from decision 0027's P2 (a) for the period before QZ2b-3.
- **(c) The main session's reading: the five items are still not decided.** The owner asked to see
  them in full in one message, with a screenshot of a lesson's code in the proposed colours on
  desktop and on a phone. L2c still cannot merge before the owner approves the palette.
