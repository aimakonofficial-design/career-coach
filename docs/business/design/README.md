# Design: tokens and prototypes for the lesson, course and path pages

Status: **approved by the owner with the answers in decision 0011; the lesson, course and path pages are being built from them (Phase 2).** Written by the designer agent on 2026-11-19 and revised on 2026-11-20 after review and QA.

Who checked what: the designer agent cannot open a browser. It computed the contrast ratios and checked the HTML structure by script. The implementer renders the pages, takes the screenshots and measures overflow, target sizes and text positions; that account is in "Screenshots" at the end and is the only place rendering results are reported.

## Files

| File                    | What it is                                                                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `tokens.md`             | The design tokens in the code today, plus additions marked PROPOSED. No brand name, logo or brand colour: those are owner decisions (SPEC 12.1) |
| `prototype-lesson.html` | The lesson page (SPEC 3 and 13), using lesson 2 of Course 1, "Generators: one item at a time"                                                   |
| `prototype-course.html` | The course page for Course 1, "Python that runs unattended"                                                                                     |
| `prototype-path.html`   | The path page for the Frontier Research Engineer track                                                                                          |
| `screenshots/`          | Rendered by the implementer                                                                                                                     |

File names: the agent file (`.claude/agents/business-designer.md`) names `system.md` and `prototypes/<screen>.html`. The brief for this work asked for `tokens.md` and flat files, so those names are kept here; the agent file will be aligned separately.

How to open: double-click a file, or open it in any browser. Each is a single file with inline CSS, the system font stack and no network request. Target sizes: 1440×900 and 412×915.

## States and URL fragments

| Prototype | Fragment           | State                                                                                                                                                                                  |
| --------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| lesson    | none or `#initial` | (a) Not yet run: starter code, console says nothing has run                                                                                                                            |
| lesson    | `#failed`          | (b) Failing test: the assert, then expected and got on their own lines; "Explain my result" opened with one hint; on a phone, a one-line verdict in the fixed bar                      |
| lesson    | `#passed`          | (c) All tests pass: dot 2 green, Next filled and carrying the next title, next-lesson hook, the pause note; on a phone, a one-line verdict in the fixed bar                            |
| course    | none               | One state: lessons 1 to 3 done, lesson 4 current, the rest not started                                                                                                                 |
| path      | none               | Phase 2 revision (T2b, after the answers on #160): mid-course, Course 1 Active with 3 of 11 done; Course 2 onward Locked with "Test out available"; Phases 0 and 1 open, 2 to 4 closed |
| path      | `#none`            | "Where you are" with no activity yet: "Start: Lesson 1 · …"                                                                                                                            |
| path      | `#all-lessons`     | Every lesson of Course 1 done, quiz not passed: "Go to Course 1"                                                                                                                       |
| path      | `#course-done`     | Course 1 done, Course 2 open (no lessons yet): "Go to Course 2"                                                                                                                        |
| path      | `#all-done`        | Everything done: no filled control                                                                                                                                                     |

The state is chosen by CSS `:target` alone, so every state loads from its URL with JavaScript off. The dashed strip at the top of the lesson and path pages links to the states and is not part of the design. Each page has a few lines of inline JavaScript:

- all three pages: links to pages that are not prototyped (`data-stub`) do nothing, so they neither jump to the top nor clear the state;
- lesson: Run is a `<button>` and moves initial → failed → passed by changing the fragment; Ctrl+Enter presses Run and Ctrl+Right follows Next;
- path: no script of its own since the Phase 2 revision: the "Where you are" states are `:target` states and the Reschedule and Undo buttons are gone (Phase 3).

Known inconsistencies, on purpose: the lesson prototype shows lesson 2 as current (the brief fixed that screen), while the course and path pages show lesson 4 as current. The path's earlier `#rescheduled`, `#later` and `#free` states were removed with the Phase 2 revision and return with a Phase 3 revision.

Size: the files are 355, 186 and 274 lines as written. After the repository's formatter they are longer than the 450 lines asked for (the formatter puts every CSS declaration and most attributes on their own line; the first revision was already 937, 560 and 741 lines formatted). I could not get under 450 formatted lines without removing states or real course text.

## Decisions and why

1. **Next is the only filled button, in every state.** Before the tests pass, Next is an outline button and Run has a heavy outline; after they pass, Next becomes filled and carries the next lesson's title. So there is never more than one primary button and it is always Next (SPEC 13). See question 2.
2. **Console below the editor**, as in the reference UI. Panes are 46 / 54 and each scrolls on its own, so the bottom bar never leaves the screen on desktop.
3. **The console is one block per line and wraps.** Nothing in it depends on spaces or line breaks in the HTML source, and it never scrolls sideways. "expected" and "got" are separate lines with the label in a fixed column.
4. **Phone: one fixed bar** holding Previous, Run and Next (44px each), with "Lesson 2 of 11" and a segmented strip above. Eleven 44px dots do not fit in 412px, so the dots exist only from 900px up.
5. **Phone: a one-line verdict in the fixed bar after Run** ("✗ Test 1 of 5 failed. Details are in the console." / "✓ 5 of 5 tests passed. Lesson 2 is done."). The editor and console are below the explanation, so without it a learner who taps Run near the top of the page sees nothing change. See question 10.
6. **"Explain my result" sits directly under the console**, where the failure is read, with a "Paid plan" tag. It is a `<details>` element (Space and Enter open it), so it needs no modal.
7. **The pause note is one line of text** under the result, never a popup.
8. **Tab order equals visual order.** In the bottom bar the HTML order is Previous, dots, Run (phone only), Next; no CSS reordering is used.
9. **Text sizes are in `rem` and nothing is under 14px**, on any width.
10. **Course page: one list of steps.** Lessons, project and quiz use the same round mark. Progress reads "3 of 11 lessons done" with a time estimate; no points, no percent.
11. **Project links: the mark follows the link.** A deliverable is done when its link is saved; there is no separate checkbox to forget. "Send for review" is one click.
12. **Path page: a vertical timeline**, one row per course with dates on the left, milestones as rows at their date. A grid of cards would hide the order.
13. **The lock is a quiet chip and one dashed line** after course 2 saying what is free and what is not, with one link to the plans. No urgency wording.
14. **Neutral palette.** Green and red appear only for passed and failed. "Current" is a heavy dark outline, not a colour.

### Phase 2 revision of the path page and the shared bar (2026-12-07, after the answers on #160)

The owner answered questions 15 to 21 (decision 0011); the designer's answers on issue #160 and the architect's section 8 there set the Phase 2 page. The path prototype was redrawn to them; the earlier `#free`, `#rescheduled` and `#later` states return with a Phase 3 revision.

- **One shared top bar:** brand mark to the path, Path, Course (where the page knows a course) and, from H1, Continue as a plain text link to `/continue`. No language switch in the bar. The lesson page keeps its own bar until the owner answers whether it takes this one.
- **"Active" on the current course only;** "Started" for another started course; "Planned" for one not started; Done, "Done by quiz", Locked with "Test out available" (text until QZ2).
- **Rows link through the title,** stretched over the row; no "Open course" button. A locked row links to the locked course page and shows the lesson total.
- **Far parts as `<details>`:** heading and course count outside, "Show N courses" / "Hide the courses".
- **The account block** (signed in as, plan, the language switch, Sign out) at the end of the page; the language switch lives there and on pages without an account block.
- **"Where you are"** follows the resume target with one filled control named by its target, full width below 720px; none when every course is done. Built by T2c (see "As built (T2c)" in plan section 7.7 for what differs from this file).

### Drawn on the path page but invented, not decided

The SPEC does not state any of the following. They are drawn so the owner has something to react to, and each is an open question (15 and 16):

- **Recompute on a button press.** The page shows "2 days behind" until the learner presses "Reschedule from today". The SPEC can be read as saying the plan recomputes by itself.
- **The pace projection** ("At this pace Course 1 ends on Tue 24 Nov"). The SPEC only says the path page "shows the date you are now ahead of or behind"; how that date is worked out is not defined.
- **Undo** after a reschedule.
- **A Reschedule button for a learner who is ahead** (`#later`).
- **The chip "Done by quiz"** for a course passed by test-out (`#later`).

## Notes for whoever builds from these

- **Do not send `solution` to the browser before three failed attempts.** In `#passed` the editor shows the learner's own passing code, which here is identical to the stored solution. SPEC 3 releases the full solution only "after three attempts", so the reference solution must stay on the server until then.
- **Phone, after Run:** show the one-line verdict in the fixed bar as drawn. Whether the page should also scroll the console into view is question 10; if it does, it must not move the page while the learner is typing.
- `:target` is a prototype device. The built page keeps state in the application, not in the URL fragment.
- "Explain my result" starts a paid model call, so in the built page it should be a real button with a loading state, not a `<details>`.

## SPEC section 13 checklist

| Rule                                                                                                                      | Where it is met                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Current lesson at most one click away from any page                                                                       | (Phase 2 revision: the bar's Continue, H1, on every page; "Where you are" on the path, T2c.) Path: "Continue" in "Where you are" and in the top bar. Course: "Continue" in the progress card, the current row, the top bar. Lesson: it is the page |
| Nothing needs more than one confirmation                                                                                  | Reschedule, Run, Send for review and Next each act on one click                                                                                                                                                                                    |
| No modal on page load                                                                                                     | No page has a modal or overlay of any kind                                                                                                                                                                                                         |
| Ctrl+Enter runs, Ctrl+Right goes to the next lesson                                                                       | Lesson: hint beside Run (desktop) and in the bottom bar (from 1100px); wired in the inline script. See question 9 on Ctrl+Right                                                                                                                    |
| Phone: explanation above, editor below, Run fixed at the bottom                                                           | Lesson, below 900px: single column in that order; Run is in the fixed bar                                                                                                                                                                          |
| Single primary button (Next); never a dead end                                                                            | Lesson: decision 1. After passing, the next title and hook are shown and Next is filled                                                                                                                                                            |
| Next lesson's title and one-line hook at the end                                                                          | Lesson `#passed`: result card and the Next button label                                                                                                                                                                                            |
| Micro-wins visible                                                                                                        | Lesson `#passed`: dot turns green with a 350ms animation, top bar moves from 1 to 2 of 11 (desktop), strip segment turns green and the verdict line appears (phone). Path: ahead or behind with dates                                              |
| Progress in the learner's own terms, never points                                                                         | "3 of 11 lessons done", "2 days behind", "4 days ahead"                                                                                                                                                                                            |
| Checking is specific                                                                                                      | Lesson `#failed`: which assert, expected value, actual value                                                                                                                                                                                       |
| Pause point offered, not imposed                                                                                          | Lesson `#passed`: one line of text                                                                                                                                                                                                                 |
| Reschedule is one click; no wall of overdue items                                                                         | Path: one sentence and one button. Whether a click should be needed at all is question 15                                                                                                                                                          |
| Not built: countdown timers, scarcity notices, login badges, leaderboards, points, multi-step cancellation, "we miss you" | None of these appears on any page                                                                                                                                                                                                                  |
| Streaks shown, never punished                                                                                             | **Not drawn** on any of the three pages; question 21                                                                                                                                                                                               |
| Every page loads in under 1.5 s on 4G                                                                                     | Cannot be checked on a prototype                                                                                                                                                                                                                   |

## Accessibility notes

Contrast, computed by the designer agent from the oklch values (converted to linear sRGB, WCAG relative luminance). These are calculations, not measurements of rendered pixels.

| Pair                                                                  | Ratio                       | Used for                                                                  |
| --------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------- |
| `--foreground` on `--background`                                      | 19.79                       | Body text, focus ring                                                     |
| `--foreground` on `--muted`                                           | 18.15                       | Code blocks, right pane headings                                          |
| `--primary-foreground` on `--primary`                                 | 17.16                       | Filled button                                                             |
| `--primary-foreground` on the filled button's hover, `oklch(0.3 0 0)` | 13.06                       | Filled button, hover                                                      |
| `--muted-foreground` on `--background`                                | 4.73                        | Eyebrows, dates, statuses (on white only)                                 |
| `--muted-foreground` on `--muted`                                     | 4.34, **fails**             | Not used; this is why `--subtle-foreground` is proposed                   |
| `--subtle-foreground` on `--background` / `--muted`                   | 7.44 / 6.82                 | Secondary text, chips, hints                                              |
| `--success` on `--background` / `--success-soft`                      | 7.04 / 6.16                 | "Done", "ahead", pass verdict, Done chip, phone verdict line              |
| white on `--success`                                                  | 7.04                        | Check mark in a done dot                                                  |
| `--danger` on `--background` / `--danger-soft`                        | 6.62 / 5.86                 | Fail verdict, phone verdict line                                          |
| `--foreground` on `--danger-soft` / `--success-soft`                  | 17.51 / 17.34               | Text in result cards                                                      |
| `--console-foreground` / `-ok` / `-bad` / `-dim` on `--console`       | 17.16 / 10.14 / 9.19 / 6.91 | Console                                                                   |
| `--border-strong` on `--background` / `--muted` (non-text, needs 3)   | 4.73 / 4.34                 | Input, editor and button outlines                                         |
| `--ring` on `--background` (non-text, needs 3)                        | 2.59, **fails**             | Existing focus ring; not used, see `tokens.md` 2.5                        |
| `--border` on `--background`                                          | 1.26                        | Dividers and bar tracks only; never the only sign of a control or a state |

Structure, as written in the files:

- `lang="en"`; one `h1` per page; headings in order (checked by script).
- State is never colour alone: check mark, bold number in a ring, plain number; verdicts start with ✓ or ✗.
- Dots and step rows have text labels; inputs have visible labels.
- The three blocks that can scroll sideways (worked example, expected output, mock editor) are focusable and labelled. The console does not scroll (it wraps), so it is not focusable; it is labelled by its "Console" heading.
- Actions are buttons (Run, Reschedule, Undo, Send for review); "Explain my result" is a native disclosure; Previous, Next, dots and steps are links because they navigate.
- Every link and button is at least 44px tall, except the lesson dots (28px, from 900px up only) and the state links in the prototype strip on desktop (32px). The brand mark and Previous are 44px wide on phones.
- The one animation runs only under `prefers-reduced-motion: no-preference`.

Not checked by anyone yet: screen-reader output, and keyboard use in a real browser.

## Open questions for the owner

Lesson page

1. **Dots on phones.** Text "Lesson 2 of 11" plus a strip that cannot be tapped (as drawn), or small tappable dots that break the 44px rule, or a lesson list that opens from the bar?
2. **Run versus Next before the tests pass.** As drawn, Run is never filled because SPEC 13 allows one primary button and names Next. Should Run be the filled button until the tests pass, and Next after?
3. **Where "Explain my result" sits**: under the console (as drawn), inside the console, or beside Run? Should it also appear after a pass, for the code-quality comment?
4. **Is "Explain my result" paid-only?** SPEC 3: "This is the part learners say is better than a red/green light, and it is a paid-tier feature because it costs money per call." SPEC 9, Free plan, AI budget: "20 feedback calls total". The prototype shows a "Paid plan" tag, which follows SPEC 3 and contradicts SPEC 9. What does a free learner see: the tag, a count of remaining explanations, or nothing?
5. **Console below or beside the editor** on wide screens? Below is drawn.
6. **May a learner press Next before passing?** Drawn as allowed and quiet.
7. **Showing the actual value** ("got [5, 4, 3, 2, 1, 0]") next to the expected one: wanted? It asks more of the test runner than a plain assert gives.
8. **Hidden tests in the console.** SPEC 3 says each exercise "ships hidden tests (plain asserts)", but the passing console lists all five checks and the failing one shows the assert. Show them as drawn, show only a count, or show only the failing one?
9. **Ctrl+Right.** SPEC 13 makes it "next lesson", but inside a code editor on Windows and Linux Ctrl+Right is the standard key for moving one word to the right. Keep it only when the editor is not focused, or choose another key?
10. **Phone, after Run.** A one-line verdict in the fixed bar is drawn. Should the page also scroll the console into view, or is the verdict line enough?
11. **Two-pane breakpoint**: 900px (reference UI, as drawn) or the standard 1024px?

Course page

12. **Is "Guided project: the resilient batch script" lesson 11 or the project step?** It is the 11th screen in the content file, so it is drawn as lesson 11 and again as the project block.
13. **Project checklist items.** The course file has no list of public artifacts; the three shown are placeholders. Who writes the real ones?
14. **Who reviews the project?** SPEC 3: "A reviewer (model, or a human mentor on the premium plan) checks the links against a rubric and leaves comments." SPEC 9 has no "premium" plan; the human mentor is on Coached. The prototype only says "Checked against a rubric" and names nobody. What should each plan's learner be told?

Path page (all answered: decision 0011 and issue #160; see "Phase 2 revision" above)

15. **Does the plan recompute by itself, or on a click?** SPEC 2: "the plan recomputes when the learner falls behind, rather than silently piling up". SPEC 13: "a learner who falls behind sees a recomputed plan, not a wall of overdue items" and "Rescheduling is one click when life interferes". The prototype shows "2 days behind" until the learner presses "Reschedule from today". If the plan recomputes by itself, is "behind" ever shown, and what is the one-click reschedule for? **Answered (0011): it recomputes by itself after each weekly check-in, with a one-click Undo for 7 days, and on demand from Reschedule. Phase 3; not on the Phase 2 page.**
16. **The invented parts** (listed under "Drawn on the path page but invented"): keep, change or drop the pace projection, Undo, the Reschedule button when ahead, and the "Done by quiz" label? **Answered (0011): keep the pace projection, Undo and "Done by quiz"; hide Reschedule when the learner is ahead or on plan. "Done by quiz" is built (T2b); the rest is Phase 3.**
17. **A cleared course beyond course 2, for a free learner.** SPEC 2: "every course a check or self-rating clears is marked 'test out available'; the learner can still take it." SPEC 9 gives the Free plan "courses 1–2 of any track, quizzes". Course 3 is drawn as "Test out available" with no lock. Should it also show a lock? Can a free learner take the quiz of a course beyond course 2, and if they pass, is the course open to them? **Answered (0011): show both the lock and "Test out available"; quizzes are open on every course on every plan. Built as text until QZ2 (T2b).**
18. **The path page before sign-up.** SPEC 2: "The learner sees the whole path as a timeline before paying. That page is the sales page." SPEC 13: sign-up is the "Save my path" button. Only a signed-in learner is drawn. What does a visitor who has just finished the questionnaire see: no "Where you are" box, a "Save my path" button, prices? **Answered (0011): the same page as a read-only preview with "Save my path" as the only primary button. Phase 3.**
19. **The sample track.** `content/tracks/frontier.json` has `"visibility": "internal"`, so a free learner would never see this track with a lock on it. The brief asked for its phase names. Which track should the path prototype show to be realistic? **Answered (0011): the AI Engineer track once its file exists; until then the Frontier data, with the "internal" chip hidden (built so, T2b).**
20. **Path page length.** Phase 0 is drawn in full, later phases as one row each. Show all 62 courses, or collapse phases that are far away? **Answered (0011): collapse far phases; the current and next are expanded. Built as `<details>` (T2b; ruling on #160, 8.1 row 7).**
21. **Streaks.** SPEC 13: "Streaks are shown but never punished: a missed day shows '7 of the last 10 days'". The SPEC names no page, and none of the three prototypes shows it. Where does it go? **Answered (0011): one line in "Where you are". Not built in Phase 2: nothing records study days (plan 7.7; owner question 9 of the phase plan). The box (T2c) leaves its place at the end.**

All pages

22. **Dark mode.** The code has dark values for the base tokens; the proposed tokens have none and the prototypes are light only. Design dark now or after the brand decision?
23. **Brand** (SPEC 12.1): name, logo, colour. Until then the mark is a grey square and the palette is neutral.
24. **Fonts.** The prototypes use system fonts; the built pages use Geist. Keep Geist?

## SPEC gaps and contradictions found while designing

Sections 1 to 5, 12 item 1 and 13 were read in full, plus the plan table in section 9 and the Phase 2 prompt in section 11. Sections 6 to 8 were not read in full; points about the content model come from the content files themselves.

1. **3 against 9, paid feature.** Section 3 calls "Explain my result" a paid-tier feature; section 9 gives the Free plan 20 feedback calls (question 4).
2. **3 and 4 against 9, plan names.** Sections 3 and 4 say "premium" for the human mentor; section 9 names the plans Free, Learner and Coached (question 14).
3. **13 against 3, primary button.** Section 13 makes Next the only primary button; section 3 does not say how Run is styled, and before a pass Run is the learner's main action (question 2). Neither says whether Next works before a pass (question 6).
4. **13, hook.** Every lesson must end with the next lesson's one-line hook; `screens.en.json` has no hook field (its keys are title, concept, example, exercise). The hook shown is a placeholder.
5. **13, time estimate.** "3 of 11 lessons, 20 minutes" needs a duration per lesson; `course.json` has only `hours: 12` for the course.
6. **3, guided project.** It is "a checklist of public artifacts ... with links the learner pastes in"; in `course.json`, `project` is null and `deliverables` is a list of learn and build items, not artifacts (question 13).
7. **3, lesson count.** The course page is "lessons, then the guided project, then the quiz", but the 11th screen of Course 1 is itself "Guided project: the resilient batch script" (question 12).
8. **3, lessons without an exercise.** "Passing them marks the lesson done", but screens 0 and 10 of Course 1 have no exercise. How those lessons become done is not stated.
9. **3 and 13, expected value.** "Which assert failed, with the expected value" needs more than a plain assert gives: `assert a == b` reports neither side unless the runner evaluates them, and some tests are not comparisons (an `isinstance` check, a search for `yield` in the source), one without a message. The readable test names in the passing console are my wording (questions 7 and 8).
10. **3 against 13, hidden tests.** Section 3 calls the tests hidden; section 13 asks for specific feedback that names the assert (question 8).
11. **2 against 13, rescheduling.** Automatic recompute in section 2, one-click reschedule in section 13; "the date you are now ahead of or behind" is not defined (questions 15 and 16).
12. **2 and 9 against 3, test-out on the Free plan.** "Test out available" on any cleared course, "quizzes" in the Free plan, and "any course can be passed by quiz alone" do not say what happens beyond course 2 (question 17).
13. **3 against the 44px rule.** The bottom bar must hold Previous, the dots and Next, plus Run on a phone; eleven 44px dots do not fit in 412px, and the reference UI's dots are 22px (question 1).
14. **13, streaks.** No page is named (question 21).
15. **13, Ctrl+Right.** It collides with word-right in code editors on Windows and Linux (question 9).
16. **2 and 13, path page before sign-up.** The sales-page and "Save my path" behaviour is stated, but not what the page shows before there is any progress (question 18).
17. **The sample track.** `frontier.json` is `visibility: internal`, and its Phase 0 blurb says "start applying for an applied ML role in January", a fixed date inside text that is otherwise scheduled per learner. The blurbs are left off the path page (question 19).
18. **12.1, brand.** With no brand decided, any colour for "current" or for links would be a brand choice, so the prototypes use none (question 23).

## Screenshots (rendered by the implementer)

`screenshots/` holds every state of the **second revision (2026-11-20)** at 1440×900 (`-desktop.png`) and 412×915 (`-phone.png` for the first screen, `-phone-end.png` scrolled to the end). The desktop course and path screenshots are full-page; the lesson ones are the viewport. They were rendered with headless Chromium from these files, after the files were formatted with Prettier, 600ms after load so that no animation is caught mid-way.

Measured on this revision, in headless Chromium:

- No request to any outside address from any page or state.
- No sideways scrolling in any of the 7 states at 17 widths from 280 to 1920px (119 combinations), including 900 to 1050px, where the first revision's `#passed` state overflowed.
- Console, `#failed` and `#passed`, at 320, 412 and 1440px: every line inside the console box, nothing cut off, nothing hidden by scrolling; "expected" and "got" each on their own line.
- Phone, 412 and 320px wide, all states: no link, button or form control under 44px tall or 24px wide; no text under 14px.

Not measured here: keyboard order, Space on the buttons, and whether the taller phone bar covers the end of the page; the qa agent checks those.
