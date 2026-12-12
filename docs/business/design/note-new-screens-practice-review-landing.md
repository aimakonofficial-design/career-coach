# Three new screens for your approval: practice, review, landing

## Owner's answers, 2026-12-12

The owner answered the questions on practice, review and landing on 2026-12-12 and approved the three prototypes on those answers (practice question 3 differs from what `prototype-practice.html` draws). The answers and what they mean are in `docs/decisions/0027-owner-decisions-2026-12-12.md`; the notes below are unchanged.

Designer, 2026-12-08. For the owner. Nothing here is built; each screen waits for your answer (SPEC
section 15; plan items X1, V2 and LD2 are hard stops until you answer).

Open in any browser, no internet needed:

- `prototype-practice.html` (DS5)
- `prototype-review.html` (DS6)
- `prototype-landing.html` (DS7)

At the top of each file: a row of states and a width switch (desktop, 360px, 320px). Every state works
with JavaScript off. Under each page: what happens at 320px, the accessibility and SPEC 13 checklist,
and what I could not check. All three use only the existing colour tokens; no new colour pairing was
needed. I cannot open a browser, so nothing here has been rendered or measured. The implementer does
that.

---

## 1. Practice page (DS5)

**What it is for.** Extra coding tasks for each course, beside the lessons. The learner writes and runs
code; nothing is graded, and nothing changes their progress.

**What the learner sees and does.** From the course page, a new "Practice" section after the quiz lists
the tasks (Course 1 has four). Each task opens its own page, laid out like a lesson: the task on the
left (or on top on a phone), the editor, Run, and the console on the right (or below). Run shows what
the code printed. A line under the output says practice is not checked, so they compare it with the task
themselves. At the bottom: "Task 1 of 4", then Next task. On the last task, Next becomes "Back to
course". The code is saved like lesson code.

**States drawn (14).** First visit. Python loading. Coming back to half-done code. Ran with output
(this stands in for "passed": practice has no checks, so nothing can pass). Ran with no output.
Error in the code (this stands in for "failed"). The task changed since last time. The last task.
numpy could not load. A task that needs PyTorch (no Run). A browser that cannot run Python. The course
page with the new Practice section. A locked course (its practice redirects to the course page, which
says "Practice opens with the lessons."). No practice tasks, or a course the learner may not open (the
existing not-found page).

**Left out, and why.** No pass or fail, no tick, no score, no count of tasks done: the tasks have no
tests (plan assumption N7), and SPEC 13 says progress is never shown as points. No hints or "Explain my
result": that is Phase 4. No dialog of any kind (friction audit).

**New English strings.** "Practice" · "Practice · Task {k} of {total}" · "Task {k} of {total}" · "Next
task" · "Previous task" · "Ctrl + → next task" · "Ctrl + Enter runs your code" · "Back to the course:
{title}" (for screen readers) · "Practice is extra. It is not checked automatically and does not change
your progress in the course. Print what your code returns and compare it with the task." · "Extra tasks
for this course. They are not checked automatically and do not change your progress." · "Practice opens
with the lessons." · "Nothing has run yet. Press Run to see what your code prints." · "Ran without
errors. Practice is not checked automatically: compare the output with the task." · "Ran without
errors, and nothing was printed. To see what your function returns, call it inside print()." · "Ran
without errors. The output is in the console." · "Ran without errors. Nothing was printed." · "✗ numpy
could not be loaded. Details are in the console." · "This task has changed since you worked on it. The
editor shows the new starter; your earlier code is kept." · "Show my earlier code" · "This task uses
PyTorch. PyTorch cannot run in your browser, and the server runner it needs is not available yet, so
this task has no Run for now. Your code is still saved." The other lines already exist in the lesson's
strings.

**Questions for you (practice)**

1. **Practice has no checks. Is that acceptable for now?** The plan assumes Run only shows output (N7);
   you have not answered this yet. Options: (a) as drawn, output only, with one line saying it is not
   checked; (b) wait until tests are written for the practice tasks of every course (content work, in
   two languages) before building the page. **Recommended: (a).**
2. **How does a learner move between tasks?** Options: (a) a list on the course page and one page per
   task, with Next task and Previous task (drawn); (b) all tasks of a course on one long page; (c) one
   "Practice" link that opens task 1. **Recommended: (a).** It matches the planned addresses and keeps
   one task per screen.
3. **A task changed after the learner wrote code for it.** The plan records the change but does not say
   what the page shows. Options: (a) as on lessons: the new starter, with "Show my earlier code" (drawn);
   (b) keep the learner's code in the editor and add one line saying the task changed; (c) say nothing.
   **Recommended: (a)**, the same behaviour as lessons.
4. **Keys.** Ctrl+Right and Ctrl+Left move between lessons when the editor is not focused. Should they
   move between practice tasks the same way? **Recommended: yes**, so the keys mean the same everywhere.
5. **Where the Practice section sits on the course page.** Options: (a) after the quiz (drawn), outside
   SPEC 3's order of lessons, then project, then quiz; (b) between the lessons and the project.
   **Recommended: (a)**, because practice is extra and should not interrupt that order.
6. **Tasks that need PyTorch** (the plan counts 29 English starters that import it). Options: (a) list
   and open them, with a sentence and no Run (drawn); (b) hide them until Phase 4's server runner exists.
   **Recommended: (a)**: the learner can still read the task and write code, and it is saved.

---

## 2. Review page and its top-bar entry (DS6)

**What it is for.** The daily five-minute review from SPEC 13: questions from quizzes the learner has
passed come back on a schedule, so they keep what they learned. It is also an easy way back in on a day
with little time.

**What the learner sees and does.** "Review" in the top bar opens the page. One question at a time:
"Question 1 of 3 today", which course it comes from, the question (multiple choice, or "what does this
code print" with a text box), and "Check answer". After checking: right or not, the right answer, and
the explanation, then "Next question". After the last one: "Done for today", and Continue, which names
the lesson it leads to. Questions enter the review the day after a quiz is passed, at most five a day.

**What is asked, and why.** Only quiz questions from quizzes the learner passed (plan N8). When a quiz
question has changed since the pass, it leaves the review quietly (decision 0012). Lessons marked
"lesson changed, run it again" are **not** part of this page. They stay on the lesson and course pages
(see question 3).

**States drawn (12).** A multiple-choice question. Answered right (the requested "re-checked and
passed"). A "what does it print" question. Answered wrong (the requested "still fails"), with the right
output, the explanation and "This question comes back in a day". Checked with no answer. Done for today.
Nothing yet (no quiz passed). Nothing due today. Today's five already answered ("More can be answered
after 05:00", shown in the learner's own time). The question is no longer waiting (answered in another
tab, or changed). The answer may not have been saved. The top-bar entry in three options, with and
without questions waiting.

**Left out, and why.** No score, streak, points, badge or "don't lose your streak" (SPEC 13, what not to
build). No countdown to midnight. No red dot in the bar. No "you will see this again on 14 December": the
system does not return that date, and it would add pressure for little use.

**New English strings.** "Review" · "Questions from quizzes you have passed come back here, so you keep
what you learned. At most 5 a day." · "Question {n} of {total} today" · "From Course {week} · {title}" ·
"Check answer" · "Next question" · "What does this code print?" · "Your answer" · "One line per printed
line. Spaces at the start and end of a line do not matter." · "✓ Right." · "✗ Not this time." · "✗ Not
this time. It prints:" · "✓ Your answer · right" · "✓ Right answer" (a wrong choice, not drawn) · "This
question comes back in a day." · "Choose an answer, then press Check answer." · "Type what the code
prints, then press Check answer." · "Done for today" · "You reviewed {count} questions." · "Each question
comes back on its own schedule: sooner after a wrong answer, later after a right one." · "Nothing to
review yet" · "When you pass a course's quiz, its questions start coming back here the next day, at most
5 a day." · "Nothing to review today" · "Your next questions come back on a later day." · "That was
today's review" · "You have answered 5 questions today. More can be answered after {time}." · "This
question is no longer waiting for you: it was answered already, perhaps in another tab, or its quiz has
changed since you passed it. Go on to the next one." · "Something went wrong on our side, and your answer
may not have been saved. Reload the page to see what is left for today." · "Reload the page".

**Questions for you (review)**

1. **How "Review" appears in the top bar.** Options: (a) always there, no number (drawn first);
   (b) always there, with the number waiting today ("Review 3"); (c) only on days with questions waiting,
   with the number. **Recommended: (a).** Today the bar reads nothing from the database (plan 7.0). The
   only count that is safe to show also queues missing questions, so it would write on every page load.
   A number in the bar also pulls people back by count, which SPEC 13 warns against. If you want a
   number, the path page's "Where you are" box is a quieter place for it (a change to an approved
   screen, so it would come back to you).
2. **The bar at 320px.** With Path, Course, Review and Continue it no longer fits one line on the
   narrowest phones (my estimate: about 355px needed in English, more in Russian). Options: (a) let it
   wrap to two lines there; (b) shorter labels; (c) leave Review out of the bar on narrow screens and
   reach it from the path page. **Recommended: (a).** Every link stays 44px. One existing test that
   expects one line would change.
3. **Should the review also list lessons that need a re-check?** Options: (a) no, quiz questions only
   (as planned); (b) yes, as a second list. **Recommended: (a).** It keeps one idea per screen. The
   re-check note is already on the lesson and course pages.
4. **When a review day starts.** The plan counts days in UTC (assumption N9, not yet answered by you).
   In Tashkent the day turns at 05:00. Options: (a) keep UTC for now and show the time in the learner's
   own clock (drawn); (b) use the learner's local day (needs their time zone, from Phase 3's profile).
   **Recommended: (a)** for Phase 2.
5. **Is review free?** SPEC section 9 lists "spaced review" under the paid Learner plan. Your answer 17
   says only lessons, projects and AI features are plan-gated. Phase 2 has no plans, so everyone gets
   review now. Which holds from Phase 3: (a) review is free on every plan; (b) review is for Learner and
   Coached, as SPEC 9 says? **Recommended: (a).** It is the low-effort way back in, and it costs nothing
   to run. This is your pricing decision; I only flag the conflict.

---

## 3. Landing page behind the `landing-exercise` flag (DS7)

**What it is for.** The first thing a visitor sees, signed out: a real exercise they can run in the
browser before any sign-up (SPEC 13). It replaces a brochure with a first small win.

**What the visitor sees and does.** A one-line headline and one sentence (placeholder copy for the
growth writer). Then the exercise: "Keep the even numbers", two instructions, the editor with the
starter, and Run. A failing run shows the same specific console as a lesson. After a pass:
"✓ Your function works." and "Sign in to continue" become the one filled button, and Run becomes an
outline. A plain "Sign in" link sits in the top bar for returning learners. Below: three placeholder
lines on who it is for, taken from SPEC section 1's starting points (not its goals, which mention a job
and a time span), and the language links. One line under the editor says the code runs in the browser
and is not sent to us. That is true: the plan allows no server route for a visitor's code.

**States drawn (8).** Before Run. Python loading. A check fails. Passed. Python could not load. A
browser that cannot run Python (a notice, no Run, no filled button). What follows a pass in Phase 2:
the sign-in page, "Check your email", then the path page saying the questionnaire is not open yet.
Signed-in visitors (sent straight to their lesson, never this page) and the flag off (sign-in page, as
today).

**Left out, and why.** No testimonials, learner counts, prices, plan names, countdowns or "spots left"
(SPEC 13; the growth writer never invents numbers). No promise of a job, salary or outcome. No cookie
banner or modal on load (cookie consent is Phase 6, and must not block the page). No legal links drawn:
terms and privacy pages are required before publishing (SPEC 9).

**New English strings.** "Your code runs in this browser and is not sent to us." · "✓ Your function
works." · "Sign in to continue" · "This browser cannot run the exercise. Open the site in a current
Chrome, Edge, Firefox or Safari." · "Career Coach: home" (for screen readers). Everything else is either
an existing string or placeholder copy for the growth writer: the headline, the sentence under it, the
pass card's second sentence, "Who it is for" and its three lines.

**Questions for you (landing)**

1. **When to publish.** In Phase 2, "Sign in to continue" ends on a path page that says the
   questionnaire is not open yet: a dead end, which SPEC 13 rules out. Options: (a) build it now behind
   the flag and publish only once Phase 3's questionnaire exists; (b) publish in Phase 2 as drawn.
   **Recommended: (a).** Publishing stays your separate decision either way.
2. **When Python downloads (about 6 MB).** Options: (a) as soon as the page is idle, as on lessons, so
   the first Run is faster, but every visitor downloads 6 MB, including those who never press Run;
   (b) at the first click into the editor, so the download overlaps with typing and costs nothing for
   visitors who only read. **Recommended: (b)** for this page only.
3. **The exercise itself.** The real landing file (content item C2) has not arrived; you said you would
   send it (decision 0017). The prototype uses SPEC 13's own example, "Write a function that returns the
   even numbers. Press Run." Options: (a) use that example; (b) wait for your text. **Recommended: (a)**,
   unless you already have one.
4. **A browser that cannot run Python.** Options: (a) a notice, no filled button, "Sign in" still in the
   bar (drawn); (b) make "Sign in to continue" the filled button, as on a lesson where Run is withdrawn.
   **Recommended: (a).** Sending someone to sign up when their browser cannot run the lessons leads to
   the same wall.
5. **The visitor's code after sign-in.** The plan stores nothing for a signed-out visitor, so the code is
   gone after signing in. SPEC 13 says "saving progress asks for an email", which suggests it would be
   kept. Options: (a) not kept (drawn, as planned); (b) kept on the visitor's device only and offered
   after sign-in. That needs a ruling from the security agent. **Recommended: (a)** for Phase 2. The
   exercise is small, and Phase 3 replaces this flow anyway.
6. **How much page around the exercise.** Options: (a) headline, exercise, three "who it is for" lines
   (drawn); (b) headline and exercise only; (c) a longer page with more sections. **Recommended: (a)**,
   with the growth writer's copy reviewed before publishing.

---

## Where the SPEC and the plan disagree or are silent

- **Primary button.** SPEC 13 and Prompt 2 say Next is the only primary button. Your answer Q2 makes Run
  primary until a pass. I followed Q2 on practice (Run is always primary, since nothing passes) and on
  the landing page (Run, then "Sign in to continue"). The plan already records this (row g2).
- **Review and plans.** SPEC 9 puts spaced review in the Learner plan; your answer 17 lists only lessons,
  projects and AI features as plan-gated (review question 5).
- **Landing.** SPEC 13 wants "the first real lesson's exercise" and "saving progress asks for an email".
  The plan uses its own exercise (SPEC 6 gates every course), stores nothing for a visitor, and leads to
  an empty path page in Phase 2 (landing questions 1 and 5).
- **Top bar.** The plan says the bar reads nothing (7.0). A count in the bar would need a read on every
  page (review question 1).
- **Silent.** How a learner moves between practice tasks (the plan names only the address
  `/practice/[k]` and "the course page's link to practice"). What practice shows when a task changed.
  Which keys practice uses. Whether practice is plan-gated (left to Phase 3 by the plan). When a review
  day starts for someone outside UTC (N9 is still an assumption). When the landing page downloads
  Python.
- **The lesson prototype file** (`prototype-lesson.html`) still shows the design from before your
  answers (Next always primary, "Explain my result"). I matched the built lesson page instead: Run
  filled until a pass, the "Your code" heading, the key line under the editor, and the console wording.

## What I could not check

I cannot render HTML. Nothing in these files has been opened in a browser by me: layout, wrapping at
360px and 320px, the width estimates above, Russian and Uzbek label lengths, the sticky bar, contrast on
a real screen, screen-reader output and keyboard order are all unverified. The contrast numbers are the
computed ones from `README.md`; no new pair was introduced. The Uzbek and Russian strings are not
written here; they come with the build, and Uzbek stays a draft.
