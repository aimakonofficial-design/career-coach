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

State of things when the message arrived:

- The Phase 2 plan (`docs/plans/phase-2.md`) had been signed off by the reviewer, qa and the
  security agent on its final commit and merged (#42). By the owner's last bullet it is
  therefore approved, as it stood, with the changes this message makes to it.
- The font bug and the layout shift (designer question 24) were fixed together in #43. One
  consequence of how the shift was fixed was not in the status note the owner read, and is
  still open: on a slow first visit a page stays in system fonts until the next full page
  load. It is reported to the owner again; nothing is changed meanwhile.

Changes to the Phase 2 plan. The plan made an assumption for each open question; where the
owner's answer differs, the answer replaces it. The plan is revised in the same pull request
as this file.

| Owner's answer                                                                                                                                         | The plan had assumed                                                             | Effect                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item 2: an `access_grants` table written by every grant                                                                                                | No audit record                                                                  | A new plan item: table, migration, the command writes a row. No undo, no prompt                                                                                                       |
| Item 4: the validator reads `.content/link-status.json`; a link marked dead is a warning on pull requests                                              | Nothing reads the file                                                           | A new plan item in the validator                                                                                                                                                      |
| Item 5: lesson, course and path prototypes approved                                                                                                    | Screens wait                                                                     | The screens drawn in those three prototypes may be built, as amended by the answers. Screens with no prototype still wait for one, shown to the owner in a short note                 |
| Question 1: tapping "Lesson 2 of 11" opens a bottom sheet of lessons                                                                                   | Text and a strip, nothing tappable                                               | Lesson bar on phones                                                                                                                                                                  |
| Question 2: Run is primary until a pass, then Next                                                                                                     | Run never filled                                                                 | Lesson buttons                                                                                                                                                                        |
| Questions 3 and 4: "Explain my result" and "Review my code", 20 free calls                                                                             | Out of Phase 2                                                                   | Still out of Phase 2: the spec's Phase 2 prompt does not include AI feedback (Phase 4). The answers are recorded for that phase; the lesson layout leaves the place under the console |
| Question 7 and 8: expected and got; count and first failing assertion; never the source of passing tests                                               | The same                                                                         | Confirms item R2 as planned                                                                                                                                                           |
| Question 9: Ctrl+Left as well; Esc leaves the editor; Ctrl+Enter everywhere                                                                            | Ctrl+Right only outside the editor                                               | Keys                                                                                                                                                                                  |
| Question 10: scroll the console into view on a phone                                                                                                   | No scrolling                                                                     | Lesson, phone                                                                                                                                                                         |
| Questions 12 and 13: lesson 11 links to a project step that holds the checklist; the checklist is `deliverables`, with `project.deliverables` above it | The project as a block on the course page; one link field per build or ship item | A project page, which needs a prototype                                                                                                                                               |
| Question 14: what each plan's learner is told about review                                                                                             | Not decided                                                                      | Project page text. AI review and mentor comments themselves are later phases                                                                                                          |
| Questions 15, 16, 18, 19, 21: path page behaviour                                                                                                      | Path without dates in Phase 2                                                    | Mostly Phase 3 (the path engine); recorded for it. Phase 2's path page follows the approved prototype as far as its data exists                                                       |
| Question 17 and the first plan bullet: quizzes open on every course and plan; test-out non-sequential                                                  | Sequential: a locked course's quiz was closed                                    | The lock rule: a quiz is never locked; passing it marks the course done                                                                                                               |
| Question 22: every colour a token                                                                                                                      | Light only                                                                       | Tokens now, dark palette later                                                                                                                                                        |
| Actions minutes: 400 to 900 acceptable                                                                                                                 | Reported, not approved                                                           | Approved up to that estimate. Going past the plan's included minutes into billing remains a hard stop                                                                                 |

Not changed by this message: hard stops (changing the spec or an owner decision, money and
accounts, publishing); the security conditions in the plan; the rule that nothing merges
without green CI and sign-offs on its final commit.

Still the owner's, and not answered here: the font trade-off above; the questions in the
plan's section 17 that this message does not touch (the landing exercise and publishing; what
"under 1.5 seconds on 4G" means; the real-device check; tables beyond SPEC section 8; the
sign-in limit's numbers).
