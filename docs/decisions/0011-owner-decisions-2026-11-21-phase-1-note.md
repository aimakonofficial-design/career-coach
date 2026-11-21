# 0011: Owner decisions of 2026-11-21, on the Phase 1 status note

Date: 2026-11-21. Status: accepted. The owner read the Phase 1 status note and answered it in
one message. Part A is that message, word for word. Part B is what follows from it, written
by the implementer: it is not more of the owner's words, and it is reviewed with the pull
request that carries this file.

The owner also supplied an updated `docs/SPEC.md` with the same message. It differs from the
previous one in two places only: section 6 gains a paragraph on enrolment, and "Prompt 1:
content pipeline" in section 11 now compiles content "into a server-only `.content/` folder".
It was copied in unchanged.

## A. The owner's message

> Phase 1 status note: read, and accepted. Decisions:
>
> Items 1–7
>
> 1. Done: I ran the two course-access commands.
> 2. Grant-by-command: acceptable until Phase 6, with one addition now: every grant writes a
>    row to an access_grants table (who, what, when, by which command) so there is an audit
>    record. No undo or confirmation prompt needed yet.
> 3. Yes: docs/SPEC.md is updated by me (the Prompt 1 sentence now says .content/ server-only,
>    and section 6 has an enrolment paragraph). Re-read it.
> 4. Links: your reading is right. Make the validator consult .content/link-status.json so a
>    link marked dead there becomes a warning on pull requests; nothing else reads it.
> 5. Prototypes: approved for the lesson, course and path pages, with the answers below.
> 6. Uzbek: strings stay marked draft until I name a native speaker.
> 7. Branch protection: I will upgrade the plan; until then the CLAUDE.md rule holds.
>
> Designer's questions
>
> 1. Phone lesson dots: the strip is not tappable (as drawn); tapping "Lesson 2 of 11" opens a
>    bottom sheet listing the lessons with their done state.
> 2. Run is the filled primary button until the tests pass; after a pass, Next becomes primary
>    and Run becomes secondary. One primary at a time.
> 3. "Explain my result" sits under the console (as drawn). After a pass it also appears,
>    labelled "Review my code", and returns the code-quality comment only.
> 4. Not paid-only. Free plan has 20 calls total; show "17 left" on the button; when exhausted
>    the button shows "Paid plan" as drawn. Section 9 governs; I will align section 3's
>    wording.
> 5. Console below the editor at every width.
> 6. Yes, Next is allowed before passing; the lesson stays incomplete and its dot stays grey.
> 7. Yes, show the actual value next to the expected one. Run asserts through a small harness
>    that evaluates both sides of a comparison and reports them, as pytest does. Worth the
>    extra runner work.
> 8. Hidden means not shown before Run. After Run show the count and the first failing
>    assertion with expected and got (as drawn). Never show the test source for passing tests.
> 9. Ctrl+Right/Left for lessons works only when the editor is not focused; Esc leaves the
>    editor. Ctrl+Enter runs everywhere.
> 10. On a phone after Run: scroll the console into view and show the one-line verdict in the
>     bar.
> 11. Breakpoint 1024px.
> 12. Lesson 11 is a reading screen that introduces the project and links to the project
>     step; the project step holds the checklist. Keep both.
> 13. The real checklist items already exist: course.json `deliverables` (the
>     learn/read/build/ship items) are the checklist; project weeks also have
>     `project.deliverables`, shown as the headline outcomes above the checklist. No
>     placeholders needed.
> 14. Review by plan: Free sees a self-check against the rubric; Learner gets AI review;
>     Coached gets AI review plus a mentor comment within 48 hours. Say exactly that on the
>     project page per plan.
> 15. The plan recomputes by itself after each weekly check-in (with a one-click Undo for 7
>     days) and also on demand from the Reschedule button.
> 16. Keep the pace projection, Undo and the "Done by quiz" label. Hide the Reschedule button
>     when the learner is ahead or on plan.
> 17. Yes: show both the lock and "Test out available". Quizzes are open on every course on
>     every plan, including Free; only lessons, projects and AI features are plan-gated.
>     Test-out is non-sequential: any course's quiz may be taken at any time, and passing
>     marks that course done.
> 18. A visitor who finishes the questionnaire sees this same path page in a read-only
>     preview, with "Save my path" as the only primary button; that is the sign-up.
> 19. Use the AI Engineer track as the public example once its track file exists (Phase 3
>     content); until then keep the Frontier data as a placeholder with the "internal" chip
>     hidden.
> 20. Collapse phases that are far away, as drawn; the current and next phase are expanded.
> 21. Streaks: one line inside the "Where you are" box on the path page ("Studied 7 of the
>     last 10 days"). Nowhere else.
> 22. Dark mode after the brand decision, but build every colour as a token now so it is a
>     palette change, not a rebuild.
> 23. Brand: undecided; keep the neutral placeholder. I will give you a name, logo and colour
>     before Phase 6.
> 24. Keep Geist; fix the font bug (#30) and the layout shift (#35) together.
>
> Phase 2 plan questions
>
> - Test-out: non-sequential, as in 17.
> - Actions minutes: 400–900 for the phase is acceptable.
> - Approve the plan once reviewer, qa and security sign off; nineteen screenless items may
>   proceed now. For each new screen, show me the designer's prototype in a short note and I
>   will answer within the day.
>
> Continue.

## B. What follows (the implementer's reading)

This part is not the owner's words. It was corrected once, before review, where the architect
found that it misread Part A; the corrections are marked.

State of things when the message arrived:

- The Phase 2 plan (`docs/plans/phase-2.md`) had been signed off by the reviewer, qa and the
  security agent on its final commit and merged (#42). By the owner's last bullet it is
  therefore approved, as it stood, with the changes this message makes to it.
- The font bug and the layout shift (designer question 24) were fixed together in #43. One
  consequence of how the shift was fixed was not in the status note the owner read, and is
  still open: on a slow first visit a page stays in system fonts until the next full page
  load. It is reported to the owner again; nothing is changed meanwhile.
- "Nineteen screenless items" was the count in the plan the owner read. Two of them are
  merged since (the font fix and per-run test users), and this message adds items.

Changes to the Phase 2 plan. The plan made an assumption for each open question; where the
owner's answer differs, the answer replaces it. The plan is revised in the same pull request
as this file, and the plan, not this table, says how each answer is built.

| Owner's answer                                                                                                                                                                                | The plan had assumed                                                             | Effect                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item 2: an `access_grants` table written by every grant                                                                                                                                       | No audit record                                                                  | A new plan item: table, migration, the command writes a row. No undo, no prompt. The table is not in SPEC section 8's list. How "who" is known on a command line is a question for the owner                                                                |
| Item 4: the validator reads `.content/link-status.json`; a link marked dead is a warning on pull requests                                                                                     | Nothing reads the file                                                           | A new plan item in the validator. The file is git-ignored and written by the weekly workflow, so the plan has to say how a pull request's checks get it without calling an outside site                                                                     |
| Item 5: lesson, course and path prototypes approved                                                                                                                                           | Screens wait                                                                     | The screens drawn in those three prototypes may be built, as amended by the answers. Screens with no prototype still wait for one, shown to the owner in a short note                                                                                       |
| Question 1: tapping "Lesson 2 of 11" opens a bottom sheet of lessons                                                                                                                          | Text and a strip, nothing tappable                                               | Lesson bar on phones                                                                                                                                                                                                                                        |
| Question 2: Run is primary until a pass, then Next                                                                                                                                            | Run never filled                                                                 | Lesson buttons. SPEC section 13 and Prompt 2 still say Next is the only primary button; that wording is the owner's to align                                                                                                                                |
| Questions 3 and 4: "Explain my result" and "Review my code", 20 free calls                                                                                                                    | Out of Phase 2                                                                   | Still out of Phase 2, as a reading the owner can overrule: the spec's Phase 2 prompt does not include AI feedback (Phase 4). The answers are recorded for that phase; the lesson layout keeps the place under the console                                   |
| Questions 5, 6 and 11: console below the editor; Next allowed before passing; 1024px                                                                                                          | The same                                                                         | Confirm the plan                                                                                                                                                                                                                                            |
| Questions 7 and 8: both sides of a comparison, "as pytest does"; the count and the first failing assertion; never the source of passing tests                                                 | Expected and got for `==` only                                                   | (Corrected.) Wider than item R2 was planned: both sides are reported for any single comparison, not only `==`                                                                                                                                               |
| Question 9: Ctrl+Left as well; Esc leaves the editor; Ctrl+Enter everywhere                                                                                                                   | Ctrl+Right only outside the editor                                               | Keys                                                                                                                                                                                                                                                        |
| Question 10: scroll the console into view on a phone                                                                                                                                          | No scrolling                                                                     | Lesson, phone                                                                                                                                                                                                                                               |
| Questions 12 and 13: lesson 11 links to a project step that holds the checklist; the checklist is `deliverables`, with `project.deliverables` above it                                        | The project as a block on the course page; one link field per build or ship item | A project page, which needs a prototype. The approved course prototype draws the project inline; the answer is followed                                                                                                                                     |
| Question 14: what each plan's learner is told about review                                                                                                                                    | Not decided                                                                      | Project page text. (Corrected.) "Free sees a self-check against the rubric": no course file holds a rubric today, which is a question for the owner. AI review and mentor comments themselves are later phases                                              |
| Question 17 and the first plan bullet: quizzes open on every course and plan; "only lessons, projects and AI features are plan-gated"; test-out non-sequential; passing marks the course done | Sequential: a locked course's quiz was closed                                    | The lock rule: a quiz is never locked, and passing it marks the course done. (Corrected.) A quiz pass must never clear a plan gate; practice is not named in the answer, and the plan says how it treats it                                                 |
| Question 20: far phases collapsed, the current and next expanded                                                                                                                              | Current part open, others folded                                                 | (Corrected: this row was missing.) Applies to Phase 2's path page                                                                                                                                                                                           |
| Questions 16 and 19: "Done by quiz" label; "internal" chip hidden                                                                                                                             | Not decided                                                                      | (Corrected.) Buildable on Phase 2's path page                                                                                                                                                                                                               |
| Questions 15 and 18, and the rest of 16: recompute, Undo, Reschedule, pace projection, the preview before sign-up                                                                             | Path without dates in Phase 2                                                    | The path engine and onboarding (Phase 3); recorded for it                                                                                                                                                                                                   |
| Question 21: one streak line in "Where you are"                                                                                                                                               | Not decided                                                                      | (Corrected.) Streaks are built by the spec's Phase 5 prompt, and nothing records study days today; whether to start recording them is a question for the owner                                                                                              |
| Question 22: every colour a token                                                                                                                                                             | Light only                                                                       | Tokens now, dark palette later                                                                                                                                                                                                                              |
| Actions minutes: "400–900 for the phase is acceptable"                                                                                                                                        | Reported, not approved                                                           | Accepted up to that estimate. (Corrected.) That going past the minutes included in the GitHub plan into billing is a hard stop is the implementer's addition, from decision 0007's "anything that spends money"; the owner's words are only the ones quoted |

Not changed by this message: hard stops (changing the spec or an owner decision, money and
accounts, publishing); the security conditions in the plan; the rule that nothing merges
without green CI and sign-offs on its final commit.

Still the owner's, and not answered here (the plan's section 17 holds the current list): the
font trade-off above; the landing exercise and publishing; what "under 1.5 seconds on 4G"
means; the real-device check; tables and columns beyond SPEC section 8, and what editing a
lesson does to progress stored with a fingerprint; the sign-in limit's numbers; when the
security agent audits; and the new questions these answers raise (the rubric; whether there is
a lock besides the plan's; recording study days; who "who" is in the audit of grants).
