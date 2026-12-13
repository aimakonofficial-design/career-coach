# 0027: Owner decisions of 2026-12-12: resuming merges after the 10 December nightly, and the 32 open items

Date: 2026-12-12. Status: decided by the owner. Recorded with the approval of the five new-screen
prototypes (plan items DS4 to DS8).

## Context

**The nightly hard stop.** The nightly full run on `main` of 10 December (run 48602344655, `main`
2737dfc, issue #183) failed on one `runner-webkit` journey. qa diagnosed it from the run's report as
a test fault: the journey typed into the lesson editor before the page had hydrated. The main
session stopped merging and asked: "May I resume merging pull requests now that the 10 December
nightly failure is diagnosed as a test timing fault and recorded in issue #183?" The nightlies of
11 and 12 December passed on the same commit. The fix goes first, as a test-only pull request
(branch `test/p2-journey-waits`).

**The 32 open items.** The designer's two notes (`docs/business/design/note-new-screens-project-quiz.md`
and `docs/business/design/note-new-screens-practice-review-landing.md`) put 6 questions on the
project page (P1 to P6), 7 on the quiz page (Q1 to Q7), 6 on the practice page, 5 on the review
page and 6 on the landing page, each with a recommended option. Two more were open from earlier: the
editor (CodeMirror was parked as plan item L2b after failing the lesson Lighthouse step twice;
decision 0023 and issue #152; the four options, A to D, are as put to the owner in the main
session's status note of 2026-12-07, after the architect's ruling on #152, because decision 0023 and
#152 do not word option D) and the lesson page's top bar (the architect's ruling on issue #160,
section 8.4).

## Decision

The owner's words, 2026-12-12, to the question about the nightly:

> "yes"

The owner's words on the 32 open items:

> Decisions on the 32 open items:
>
> 1. Code editor: A. No CodeMirror in Phase 2. Build the Python colours for the plain editor
>    (#155) and measure them on the lesson page before merging. I will change the SPEC
>    sentence.
> 2. Lesson top bar: the shared bar.
> 3. Project page: P1 (b), and remove the rubric promise from the Free sentence until
>    rubrics exist; P2 (a); P3 (a); P4 (a) with a length limit; P5 (a); P6 general wording.
> 4. Quiz page: Q1 (a); Q2 (a); Q3 (a); Q4 (a) for now; Q5 (a); Q6 (b), under the same
>    per-user rules security set for lesson drafts; Q7 (a).
> 5. Practice page: 1 (a); 2 (a); 3 (b), consistent with lessons; 4 yes; 5 (a); 6 (a), with
>    a line saying why there is no Run.
> 6. Review page: 1 (a); 2 (a); 3 (a); 4 (a) for Phase 2; 5 (a), free on every plan. I will
>    change SPEC 9.
> 7. Landing page: 1 (a); 2 (b); 3 (a), and I will send the exercise content; 4 (a); 5 (a);
>    6 (a).
>
> The five prototypes are approved on these answers. Open them in my browser as well, so I
> can look; if I want a change I will say so before each page's pull request merges.
>
> Continue.

What each answer means. The option texts are the designer's, from the two notes; for items 1 and 2
they are from decision 0023, issue #152 and issue #160. Where the owner added a condition, it is
quoted.

| Item              | Answer                       | What it means                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Code editor    | A, with a condition          | A: no CodeMirror in Phase 2; the plain editor everywhere, with Python colours from our own small code. (The other options, as put in that status note, were B, CodeMirror on desktop only; C, CodeMirror on request; D, loosen the lesson page's check.) Owner's condition: "Build the Python colours for the plain editor (#155) and measure them on the lesson page before merging. I will change the SPEC sentence." |
| 2. Lesson top bar | The shared bar               | The lesson page takes the shared bar (Path, Course, Continue) and loses its own "N of M lessons done" bar and its language switch. (The other option was to keep its own bar with a Continue link added.)                                                                                                                                                                                                               |
| 3. Project, P1    | (b), with a condition        | Each plan's sentence is followed by "Not available yet." (the other options: (a) the owner's three sentences alone; (c) no sentence until Phase 4). Owner's condition: "remove the rubric promise from the Free sentence until rubrics exist".                                                                                                                                                                          |
| 3. Project, P2    | (a)                          | "Next: Quiz" is the filled button at all times (the other option: an outline until every item is ticked).                                                                                                                                                                                                                                                                                                               |
| 3. Project, P3    | (a)                          | Saving a link ticks the item; the learner can still untick by hand and the link stays; clearing the link does not untick (the other option: the tick always follows the link).                                                                                                                                                                                                                                          |
| 3. Project, P4    | (a), with a condition        | Any address starting with https:// is accepted (the other options: also http://; only known sites). Owner's condition: "with a length limit" (the designer's note leaves the limit to the architect).                                                                                                                                                                                                                   |
| 3. Project, P5    | (a)                          | Once the course is done, the filled button is "Go to Course N", the next course not done (the other option: no filled button).                                                                                                                                                                                                                                                                                          |
| 3. Project, P6    | General wording              | The "Page not found" sentence becomes general ("This page does not exist or is not open to you."), not the one that speaks of a lesson number.                                                                                                                                                                                                                                                                          |
| 4. Quiz, Q1       | (a)                          | After a fail, the answers are kept for the next try (the other option: cleared).                                                                                                                                                                                                                                                                                                                                        |
| 4. Quiz, Q2       | (a)                          | The attempt limit is shown only when reached, with the time of the next try (the other option: one line in the lead).                                                                                                                                                                                                                                                                                                   |
| 4. Quiz, Q3       | (a)                          | A learner may retake a passed quiz for practice; a new result never undoes "done" (the other option: no retake).                                                                                                                                                                                                                                                                                                        |
| 4. Quiz, Q4       | (a), for now                 | After a test-out pass, "Go to ..." follows the plan's one rule everywhere: the next course of the track that is not done (the other option: send the learner back to the course they were working in, which would change the resume rule). Owner's condition: "for now".                                                                                                                                                |
| 4. Quiz, Q5       | (a)                          | "Not passed" is a neutral card (the other option: red).                                                                                                                                                                                                                                                                                                                                                                 |
| 4. Quiz, Q6       | (b), with a condition        | Unsent answers are kept on the device until they are submitted, so they survive signing in again from the email link (the other option: keep them in the tab only). Owner's condition: "under the same per-user rules security set for lesson drafts".                                                                                                                                                                  |
| 4. Quiz, Q7       | (a)                          | The line "These questions come back in your daily review, starting tomorrow." is shown only once the review page (V2) exists (the other option: never).                                                                                                                                                                                                                                                                 |
| 5. Practice, 1    | (a)                          | As drawn: output only, with one line saying practice is not checked (the other option: wait until tests exist for every practice task).                                                                                                                                                                                                                                                                                 |
| 5. Practice, 2    | (a)                          | A list on the course page and one page per task, with Next task and Previous task (the other options: all tasks on one long page; one "Practice" link that opens task 1).                                                                                                                                                                                                                                               |
| 5. Practice, 3    | (b), consistent with lessons | When a task changed after the learner wrote code, the learner's code stays in the editor and one line says the task changed (the other options: (a) the new starter with "Show my earlier code", as drawn; (c) say nothing).                                                                                                                                                                                            |
| 5. Practice, 4    | Yes                          | Ctrl+Right and Ctrl+Left move between practice tasks as between lessons when the editor is not focused.                                                                                                                                                                                                                                                                                                                 |
| 5. Practice, 5    | (a)                          | The Practice section sits after the quiz on the course page (the other option: between the lessons and the project).                                                                                                                                                                                                                                                                                                    |
| 5. Practice, 6    | (a), with a condition        | Tasks that need PyTorch are listed and open, with a sentence and no Run (the other option: hide them until Phase 4's server runner exists). Owner's condition: "with a line saying why there is no Run".                                                                                                                                                                                                                |
| 6. Review, 1      | (a)                          | "Review" is always in the top bar, with no number (the other options: always, with the number waiting; only on days with questions waiting).                                                                                                                                                                                                                                                                            |
| 6. Review, 2      | (a)                          | At 320px the bar wraps to two lines (the other options: shorter labels; leave Review out of the bar on narrow screens).                                                                                                                                                                                                                                                                                                 |
| 6. Review, 3      | (a)                          | The review holds quiz questions only; lessons that need a re-check stay on the lesson and course pages (the other option: a second list of them).                                                                                                                                                                                                                                                                       |
| 6. Review, 4      | (a), for Phase 2             | Review days count in UTC, with the time shown on the learner's own clock (the other option: the learner's local day, from Phase 3's profile).                                                                                                                                                                                                                                                                           |
| 6. Review, 5      | (a), with a condition        | Review is free on every plan from Phase 3 (the other option: Learner and Coached only, as SPEC 9 says). Owner's condition: "I will change SPEC 9."                                                                                                                                                                                                                                                                      |
| 7. Landing, 1     | (a)                          | Built now behind the flag; published only once Phase 3's questionnaire exists (the other option: publish in Phase 2 as drawn). Publishing stays the owner's separate decision.                                                                                                                                                                                                                                          |
| 7. Landing, 2     | (b)                          | Python (about 6 MB) downloads at the first click into the editor, on this page only (the other option: at idle, as on lessons).                                                                                                                                                                                                                                                                                         |
| 7. Landing, 3     | (a), with a condition        | The prototype's exercise, SPEC 13's own example, is used (the other option: wait for the owner's text). Owner's condition: "and I will send the exercise content".                                                                                                                                                                                                                                                      |
| 7. Landing, 4     | (a)                          | A browser that cannot run Python gets a notice, no filled button, and "Sign in" stays in the bar (the other option: "Sign in to continue" as the filled button).                                                                                                                                                                                                                                                        |
| 7. Landing, 5     | (a)                          | The visitor's code is not kept after signing in, as planned (the other option: kept on the visitor's device and offered after sign-in, which needs a security ruling).                                                                                                                                                                                                                                                  |
| 7. Landing, 6     | (a)                          | Headline, exercise and three "who it is for" lines (the other options: headline and exercise only; a longer page).                                                                                                                                                                                                                                                                                                      |

## Consequences

- **Merging resumes.** The 10 December nightly failure is a recorded test timing fault (issue
  #183). The fix goes first as a test-only pull request, branch `test/p2-journey-waits`.
- **Practice question 3 differs from the designer.** The owner chose (b), keep the learner's code
  and add a line. The designer recommended (a), and `prototype-practice.html` draws (a). The
  prototype's "task changed" state is built as (b), consistent with lessons (decision 0026).
- **P1.** The Free sentence loses its rubric promise until rubrics exist. The new wording is the
  designer's to propose and the owner's to see before the project page merges.
- **Q6 (b).** Unsent quiz answers are kept on the device under the same per-user rules security set
  for lesson drafts. Security rules on it before it is built. It replaces the plan's "answers kept
  in `sessionStorage` until submitted" (plan 7.3).
- **Practice 6 (a).** A PyTorch task is listed and opens, with a line saying why there is no Run.
- **The SPEC changes are the owner's to make.** They are the places where `docs/SPEC.md` names
  CodeMirror (two, below) and SPEC 9's spaced review under the Learner plan. No agent edits
  `docs/SPEC.md`. Until the owner does, the plan records the disagreement.
- **CodeMirror is named in two places in the SPEC.** The owner wrote "I will change the SPEC
  sentence", in the singular. Both places would need changing. In SPEC 7, the stack table row reads
  "Editor | CodeMirror 6 with Python mode | Light, accessible, mobile-tolerant". In SPEC 11, the
  Phase 2 prompt reads "In the right pane: CodeMirror 6 editor with Python mode, a Run button …".
  The main session has told the owner.
- **Syntax colours (#155)** are built for the plain editor and measured on the lesson page before
  merging.
- **The landing page** is built behind its flag and published only once Phase 3's questionnaire
  exists. Publishing stays a separate owner decision. The exercise content will come from the
  owner; SPEC 13's example is used meanwhile.
- **Review is free on every plan.** That is a pricing decision by the owner.
- **The owner can ask for a change before each page's pull request merges.** The owner's words are
  only: "if I want a change I will say so before each page's pull request merges." Showing each pull
  request with screenshots before it merges is the main session's way of doing that, not something
  the owner asked for. The five prototypes are approved on these answers. As the owner asked, the main
  session opened the five prototypes in the owner's browser on 2026-12-12.
- **Plan items that were waiting on these answers** (docs/plans/phase-2.md): J1 (project page,
  DS8), QZ2 (quiz page, DS4), X1 (practice page, DS5), V2 (review page, DS6) and LD2 (landing page,
  DS7), the five the plan's "Order" paragraph says waited on a new screen, and G1 and Z1, which
  the plan says come last and wait on those; L2b (the editor), a hard stop on the owner's choice,
  and #155 (highlighting), which the plan says depends on L2b; and the plan's 7.0 sentence that
  keeps the lesson page's own bar "until the owner answers whether it takes the shared bar". The
  plan does not mark L4 or H1 as waiting on the bar, although their rows speak of the lesson bar;
  they are the architect's to reconcile with answer 2.
- **P1 overrides decision 0011, answer 14, for the Free sentence.** Decision 0011, answer 14, reads: "Review
  by plan: Free sees a self-check against the rubric; Learner gets AI review; Coached gets AI review
  plus a mentor comment within 48 hours. Say exactly that on the project page per plan." The owner's
  P1 answer ("remove the rubric promise from the Free sentence until rubrics exist") overrides it as
  far as the Free sentence goes. The Learner and Coached sentences stand.
- **Quiz Q4 is to be revisited.** It was given as "(a) for now". The owner set no date.
- **P4's length limit is not the owner's number.** The owner answered "(a) with a length limit" and
  named no number. The working limit is 500 characters, chosen by the main session, and the owner has
  been told they can change it.
- **Plan text still to reconcile (architect).** These sentences of `docs/plans/phase-2.md` now
  disagree with the answers; fixing them needs design judgement, so only their statuses were
  updated:
  1. Section 7.0 (the top bar) still says the lesson page keeps its own bar and language switch.
     Answer 2 makes it the shared bar. The T2 text that says the lesson page keeps its own
     switcher needs the same look.
  2. Rows H1 ("a Continue on the lesson bar") and L4 ("Lesson bar and flow", "the phone bar and its
     sheet") assume the lesson's own bar. The plan does not mark them as waiting.
  3. Section 8's "one click from another lesson" rows and `prototype-lesson.html` still draw the
     old bar.
  4. Section 7.3: quiz answers kept in `sessionStorage` conflict with Q6 (b), which needs security's
     rules.
  5. The plan's lines on the Free plan's "self-check against the rubric" (the Q14 quotation, the
     table row for question 7, row v of the disagreements table, and the question 7 paragraph)
     conflict with P1, which removes the rubric promise until rubrics exist.
  6. Section 4.3 and the "parked" paragraphs describe the editor choice as open, and #155 is not
     yet specified for the plain editor (build it, measure it on the lesson page).
  7. Row X1 and section 4.4's note for a changed exercise: practice question 3 (b) keeps the
     learner's code and adds one line; the wording of that line is to be written.
  8. Row 10 of the feature table (spaced review) and SPEC 9 disagree: review is free on every plan.
     The SPEC change is the owner's.
  9. Row LD2 does not yet say that Python downloads at the first click into the editor (landing 2
     (b)), nor row X1 that a PyTorch task carries a line saying why there is no Run (practice 6),
     nor row QZ2 that the quiz's review line waits for V2 (Q7).
     The architect has reconciled these in the plan by pull request #187 (2026-12-13). The nine points above are kept as the record of what disagreed.
- **Landing 5 (a) and SPEC 13.** Answer 5 (a) means the visitor's code is not kept after signing in,
  as planned. SPEC 13, item 1, reads: "Running works without an account; saving progress asks for an
  email." The designer's note lists this as a disagreement. The owner did not say the SPEC would
  change here, so it stands as a disagreement with no SPEC change promised. The main session has
  told the owner.
- **Quiz Q6 (b) makes two strings of the approved quiz prototype untrue.** In
  `prototype-quiz.html`, the quiz lead ends "There is no time limit; your answers stay in this tab
  until you submit." and the signed-out error ends "Your answers stay in this tab." Under Q6 (b) the
  answers are kept on the device. The designer proposes new wording, and the owner sees it before
  the quiz page (QZ2) merges.
- **P4 needs a message for a link that is too long.** The only link error the project prototype
  draws is the not-a-full-web-address one. The project page (J1) needs a too-long message, with
  wording from the designer.
- **States the answers do not cover (for the architect).** The owner has not decided any of these:
  1. Quiz Q4 when every course is done. The designer suggested "Go to your path"; unanswered.
  2. Whether a retake of a passed quiz counts toward the five submissions an hour (the designer's
     note, Q3, says "I assume yes (same server rule)").
  3. Landing 2 (b): a Run pressed before any click into the editor must also start the download.
  4. The landing page with the flag on but no landing file. The prototype recommends the sign-in
     page.

See 0030: for the project page, the owner had no objection on 2026-12-13 to shipping without "Next: Quiz" until the quiz page is linked (P2 (a)), provided the page still has a visible way back to the course.

See 0031: the owner chose on 2026-12-13, answer 4 B, one sentence and no second line for the Free plan's project sentence, which changes P1 (b) for the Free plan only.
