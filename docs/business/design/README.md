# Design: tokens and prototypes for the lesson, course and path pages

Status: **prototypes awaiting the owner's approval. Nothing is built from them yet.** Written by the designer agent on 2026-11-19, before Phase 2. I have no browser: every statement about layout comes from reading the CSS, not from a rendered page. The implementer renders the screenshots.

## Files

| File                    | What it is                                                                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `tokens.md`             | The design tokens in the code today, plus additions marked PROPOSED. No brand name, logo or brand colour: those are owner decisions (SPEC 12.1) |
| `prototype-lesson.html` | The lesson page (SPEC 3 and 13), using lesson 2 of Course 1, "Generators: one item at a time"                                                   |
| `prototype-course.html` | The course page for Course 1, "Python that runs unattended"                                                                                     |
| `prototype-path.html`   | The path page for the Frontier Research Engineer track                                                                                          |

How to open: double-click a file, or open it in any browser. Each is a single file with inline CSS, the system font stack and no network request. Target sizes: 1440×900 and 412×915.

## States and URL fragments

| Prototype | Fragment           | State                                                                                                      |
| --------- | ------------------ | ---------------------------------------------------------------------------------------------------------- |
| lesson    | none or `#initial` | (a) Not yet run: starter code, empty console                                                               |
| lesson    | `#failed`          | (b) Failing test: the assert, expected and actual value, "Explain my result" opened with one hint          |
| lesson    | `#passed`          | (c) All tests pass: dot 2 green, Next filled and carrying the next title, next-lesson hook, the pause note |
| course    | none               | One state: lessons 1 to 3 done, lesson 4 current, the rest not started                                     |
| path      | none or `#free`    | Free plan, week 1, 2 days behind; courses 4 onward locked                                                  |
| path      | `#rescheduled`     | The same, just after a one-click reschedule, with Undo                                                     |
| path      | `#later`           | Paid plan, week 4, 4 days ahead; courses 1 and 2 done, course 4 active, the rest planned                   |

Switching uses CSS `:target` only; the dashed strip at the top of the lesson and path pages has the links and is not part of the design. On the lesson page, Run also walks the states (initial → failed → passed). The lesson page has about fifteen lines of inline JavaScript for Ctrl+Enter, Ctrl+Right and to make links to pages that do not exist do nothing.

Known inconsistencies, on purpose: the lesson prototype shows lesson 2 as current (the brief fixed that screen), while the course and path pages show lesson 4 as current. On the path page, `#rescheduled` does not recompute the dates in the cards, and "Reschedule" in `#later` leads to the free-plan variant.

## Decisions and why

1. **Next is the only filled button, in every state.** Before the tests pass, Next is an outline button and Run has a heavy outline; after they pass, Next becomes filled and carries the next lesson's title. So there is never more than one primary button and it is always Next (SPEC 13). See question 2.
2. **Console below the editor**, as in the reference UI. Panes are 46 / 54 and each scrolls on its own, so the bottom bar never leaves the screen on desktop.
3. **Phone: one fixed bar** holding Previous, Run and Next (44px each), with "Lesson 2 of 11" and a segmented strip above. Eleven 44px dots do not fit in 412px, so the dots are interactive only from 900px up.
4. **"Explain my result" sits directly under the console**, where the failure is read, with a "Paid plan" tag. It is a `<details>` element, so it needs no modal.
5. **The pause note is one line of text** under the result, never a popup.
6. **Course page: one list of steps.** Lessons, project and quiz use the same round mark. Progress reads "3 of 11 lessons done" with a time estimate; no points, no percent.
7. **Project links: the mark follows the link.** A deliverable is done when its link is saved; there is no separate checkbox to forget. "Send for review" is one click.
8. **Path page: a vertical timeline**, one row per course with dates on the left, milestones as rows at their date. A grid of cards would hide the order.
9. **Behind is stated once, in plain words, with Reschedule beside it.** No red, no overdue list (SPEC 13). Ahead is green.
10. **The lock is a quiet chip and one dashed line** after course 2 saying what is free and what is not, with one link to the plans. No urgency wording.
11. **Neutral palette.** Green and red appear only for passed and failed. "Current" is a heavy dark outline, not a colour.

## SPEC section 13 checklist

| Rule                                                                                                                      | Where it is met                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Current lesson at most one click away from any page                                                                       | Path: "Continue" in "Where you are" and in the top bar. Course: "Continue" in the progress card, the current row, the top bar. Lesson: it is the page |
| Nothing needs more than one confirmation                                                                                  | Reschedule, Run, Send for review and Next each act on one click; Reschedule offers Undo instead of asking                                             |
| No modal on page load                                                                                                     | No page has a modal or overlay of any kind                                                                                                            |
| Ctrl+Enter runs, Ctrl+Right goes to the next lesson                                                                       | Lesson: hints beside Run and in the bottom bar (desktop); wired in the inline script                                                                  |
| Phone: explanation above, editor below, Run fixed at the bottom                                                           | Lesson, below 900px: single column in that order; Run is in the fixed bar                                                                             |
| Single primary button (Next); never a dead end                                                                            | Lesson: decision 1. After passing, the next title and hook are shown and Next is filled                                                               |
| Next lesson's title and one-line hook at the end                                                                          | Lesson `#passed`: result card and the Next button label                                                                                               |
| Micro-wins visible                                                                                                        | Lesson `#passed`: dot turns green with a 350ms animation, top bar moves from 1 to 2 of 11. Path: ahead or behind with dates                           |
| Progress in the learner's own terms, never points                                                                         | "3 of 11 lessons done", "2 days behind", "4 days ahead"                                                                                               |
| Checking is specific                                                                                                      | Lesson `#failed`: which assert, expected value, actual value                                                                                          |
| Pause point offered, not imposed                                                                                          | Lesson `#passed`: one line of text                                                                                                                    |
| Reschedule is one click; no wall of overdue items                                                                         | Path: one sentence and one button                                                                                                                     |
| Not built: countdown timers, scarcity notices, login badges, leaderboards, points, multi-step cancellation, "we miss you" | None of these appears on any page                                                                                                                     |
| Every page loads in under 1.5 s on 4G                                                                                     | Cannot be checked on a prototype                                                                                                                      |

## Accessibility notes

Contrast, computed from the oklch values (converted to linear sRGB, WCAG relative luminance). I did not measure rendered pixels.

| Pair                                                                  | Ratio                       | Used for                                                                  |
| --------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------- |
| `--foreground` on `--background`                                      | 19.79                       | Body text, focus ring                                                     |
| `--foreground` on `--muted`                                           | 18.15                       | Code blocks, right pane headings                                          |
| `--primary-foreground` on `--primary`                                 | 17.16                       | Filled button                                                             |
| `--primary-foreground` on the filled button's hover, `oklch(0.3 0 0)` | 13.06                       | Filled button, hover                                                      |
| `--muted-foreground` on `--background`                                | 4.73                        | Eyebrows, dates, statuses (on white only)                                 |
| `--muted-foreground` on `--muted`                                     | 4.34, **fails**             | Not used; this is why `--subtle-foreground` is proposed                   |
| `--subtle-foreground` on `--background` / `--muted`                   | 7.44 / 6.82                 | Secondary text, chips, hints                                              |
| `--success` on `--background` / `--success-soft`                      | 7.04 / 6.16                 | "Done", "ahead", pass verdict, Done chip                                  |
| white on `--success`                                                  | 7.04                        | Check mark in a done dot                                                  |
| `--danger` on `--background` / `--danger-soft`                        | 6.62 / 5.86                 | Fail verdict                                                              |
| `--foreground` on `--danger-soft` / `--success-soft`                  | 17.51 / 17.34               | Text in result cards                                                      |
| `--console-foreground` / `-ok` / `-bad` / `-dim` on `--console`       | 17.16 / 10.14 / 9.19 / 6.91 | Console                                                                   |
| `--border-strong` on `--background` / `--muted` (non-text, needs 3)   | 4.73 / 4.34                 | Input, editor and button outlines                                         |
| `--ring` on `--background` (non-text, needs 3)                        | 2.59, **fails**             | Existing focus ring; not used, see `tokens.md` 2.5                        |
| `--border` on `--background`                                          | 1.26                        | Dividers and bar tracks only; never the only sign of a control or a state |

Other points: `lang="en"`; one `h1` per page and headings in order; state is never colour alone (check mark, bold number in a ring, plain number); dots and step rows have text labels; inputs have visible labels; code scrolls inside its own block and the scrolling blocks are focusable; the one animation respects `prefers-reduced-motion`.

Not verified: rendering at either size, absence of horizontal scroll at 412px, real tap sizes, screen-reader output, keyboard order in a real browser, and that `:target` on the fixed anchors does not scroll the page. On desktop the lesson's `nav` uses `display: contents`, which some browsers have handled badly for assistive technology; the built page should not copy that.

## Open questions for the owner

1. **Dots on phones.** Text "Lesson 2 of 11" plus a strip that cannot be tapped (as drawn), or small tappable dots that break the 44px rule, or a lesson list that opens from the bar?
2. **Run versus Next before the tests pass.** As drawn, Run is never filled because SPEC 13 allows one primary button and names Next. Should Run be the filled button until the tests pass, and Next after?
3. **Where "Explain my result" sits**: under the console (as drawn), inside the console, or beside Run? Should it also appear after a pass, for the code-quality comment?
4. **What a free learner sees on "Explain my result"**: the button with a "Paid plan" tag (as drawn), a count of remaining free explanations, or nothing?
5. **Console below or beside the editor** on wide screens? Below is drawn.
6. **Dark mode.** The code has dark values for the base tokens; the proposed tokens have none and the prototypes are light only. Design dark now or after the brand decision?
7. **Two-pane breakpoint**: 900px (reference UI, as drawn) or the standard 1024px?
8. **May a learner press Next before passing?** Drawn as allowed and quiet.
9. **Showing the actual value** ("got [5, 4, 3, 2, 1, 0]") next to the expected one: wanted? It asks more of the test runner than a plain assert gives.
10. **Is "Guided project: the resilient batch script" lesson 11 or the project step?** It is the 11th screen in the content file, so it is drawn as lesson 11 and again as the project block.
11. **Project checklist items.** The course file has no list of public artifacts; the three shown are placeholders. Who writes the real ones?
12. **Path page length.** Phase 0 is drawn in full, later phases as one row each. Show all 62 courses, or collapse phases that are far away?
13. **Tested-out and locked courses**: can a free learner take the quiz of a locked course to test out of it?
14. **Brand** (SPEC 12.1): name, logo, colour. Until then the mark is a grey square and the palette is neutral.
15. **Fonts.** The prototypes use system fonts; the built pages use Geist. Keep Geist?

## Screenshots (rendered by the implementer, 2026-11-19)

`screenshots/` holds every state at 1440×900 (`-desktop.png`) and 412×915 (`-phone.png` for
the first screen, `-phone-end.png` scrolled to the end). They were rendered with headless
Chromium from these files. Measured on every one of them: no sideways scrolling; no request
to any outside address; on the phone, no link or button under 44px tall. On the desktop
lesson page 14 controls are under 44px (the lesson dots and state links), which is the open
question about dots above.
