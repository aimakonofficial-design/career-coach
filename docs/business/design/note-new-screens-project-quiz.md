# Two new screens for your approval: the project page and the quiz page

## Owner's answers, 2026-12-12

The owner answered the questions P1 to P6 and Q1 to Q7 on 2026-12-12 and approved `prototype-project.html` and `prototype-quiz.html` on those answers. The answers and what they mean are in `docs/decisions/0027-owner-decisions-2026-12-12.md`; the notes below are unchanged.

Designer, 2026-12-07. Plan items DS8 (project) and DS4 (quiz). Neither page is built until you
approve it (SPEC 15). Open `prototype-project.html` and `prototype-quiz.html` in this folder in any
browser; each shows every state at desktop width and at 360px, and one at 320px. I cannot open a
browser, so nothing in them has been rendered or measured yet (see the end).

Both pages use only the colours, buttons, chips and top bar you already approved; there is no new
colour. Three standard form parts appear for the first time: tick boxes (project page), and radio
buttons and a multi-line answer box (quiz page). They are the browser's own controls, drawn in the
existing dark grey.

## 1. The project page (`/courses/<course>/project`)

**What it is for.** The project is the real work of the week. This page is the one place where the
learner keeps track of it: what to learn, what to build, and the public links to what they built.

**What the learner sees and does.** The course's own list of items, in order (for Course 1: three
"Learn" items and one "Build" item, with their notes and reading links). Each item has a tick box;
a tick saves at once, with no Save button. A Build or Ship item also has a field for a public link;
saving the link ticks the item. A count says "2 of 4 done". Where the course file has headline
outcomes (Courses 11, 24, 36, 39 and 53 today; not Course 1) they come first, under "What you will
have at the end". Then one sentence about review for the learner's plan, and one filled button,
"Next: Quiz".

**States drawn.** A nothing ticked; B some ticked (one by hand, one by its link); C all ticked; D a
course with headline outcomes (Course 11's real text); E a locked course or one the learner is not
enrolled in (no project page: a locked course sends the learner to its course page, which shows the
lock; otherwise "Page not found"; both already built); F saving failed (no connection, no answer, a
link that is not a web address, too many requests), each message under its item; G the review
sentence for Free, Learner and Coached; H the course already done; and 320px.

**Left out on purpose.** No review button, rubric or self-check form: none exists in Phase 2 (AI
review is Phase 4, mentor comments Phase 5, and no course file holds a rubric). No points, badges or
celebration for a full list: the count says it in words. No dialog to confirm a tick or an untick.
No timer or deadline. Plan-gating of projects (your answer 17) is Phase 3 and is not drawn.

**New English strings** (Russian and Uzbek are written at build time; reused strings not listed):
"Project" · "Tick each item when you have done it. For a Build or Ship item, paste a public link to
what you made; saving the link ticks it." · "What you will have at the end" · "Checklist" · "{done}
of {total} done" · "Not done" · "✓ Done" · "✓ Done · link saved" · "Public link to your work" ·
"Save link" · "(opens in a new tab)" (screen readers only) · "Saving…" · "Saved" · "Review" · "On
the Free plan, you check your project yourself against the rubric." · "On the Learner plan, your
project gets an AI review." · "On the Coached plan, your project gets an AI review and a mentor's
comment within 48 hours." · "Not available yet." · "The course is done when its quiz is passed." ·
"Every item is done. The course is done when its quiz is passed." · "Next: Quiz" · "✓ Quiz passed.
Course {week} is done." · "✗ Not saved: the site could not be reached. Check your connection, then
tick it again." · "✗ Your link is not saved yet: the site did not answer. Press Save link again." ·
"✗ This is not a full web address. Paste the link as it appears in your browser, starting with
https://"

**Questions for you.**

- **P1. The review sentence.** You asked for exactly your three sentences, but in Phase 2 none of
  the three reviews exists and there is no button. Options: (a) your sentences alone; (b) each
  followed by "Not available yet."; (c) no sentence until Phase 4. **I recommend (b)**: without it
  a learner looks for a review that is not there. Separately, the Free sentence promises a rubric
  no course has yet; who writes rubrics is still open (plan question 7).
- **P2. The quiz button before the list is finished.** Options: (a) "Next: Quiz" is the filled
  button at all times; (b) it is an outline until every item is ticked. **I recommend (a)**: the
  course is done by its quiz alone (your answer 17), so the page should never look like a wall.
- **P3. How a tick and a link go together.** Options: (a) saving a link ticks the item; the learner
  can still untick by hand, and the link stays; clearing the link does not untick; (b) the tick
  always follows the link, so a Build item cannot be ticked without one. **I recommend (a)**: it is
  what the plan assumes (N19), and it lets someone tick a private piece of work honestly. This
  replaces my earlier decision 11 ("the mark follows the link"), which assumed every item had a
  link.
- **P4. Which links are accepted.** Neither the SPEC nor the plan says. Options: (a) any address
  starting with https://; (b) http:// as well; (c) only known sites (GitHub, Hugging Face, …).
  **I recommend (a)**, with a length limit the architect sets.
- **P5. The filled button once the course is done** (quiz passed). Not in the plan. Options:
  (a) "Go to Course N", the next course not done, as drawn in state H; (b) no filled button.
  **I recommend (a)**, so the page is never a dead end.
- **P6. "Page not found" wording.** The built sentence says "the lesson number is out of range",
  which reads oddly on a project or quiz address. Options: keep it, or make it general ("This page
  does not exist or is not open to you."). **I recommend the general wording**; it changes an
  approved screen, so it is yours to say.

## 2. The quiz page and its results (`/courses/<course>/quiz`)

**What it is for.** It checks in ten questions whether the learner has the course's ideas, and
passing marks the course done. It is also the fast lane: any course, locked or not, can be passed by
its quiz alone.

**What the learner sees and does.** A short lead (10 questions, 6 with four choices and 4 "what does
this code print", 7 right to pass, no time limit), then all ten questions on one page, then "Submit
answers" with "8 of 10 answered". There is no start screen. A choice question is four rows to pick
from; a code question shows the code and a box for what it prints, with the rule in one line ("One
printed line per line. Spaces at the start and end of a line do not matter."). After Submit the
result replaces the questions. **Passed:** "✓ Passed: 8 of 10 right", "Course 1 is done", and one
filled button to the next course that is not done ("Go to Course 2"); below, every question with
the learner's answer, the right answer and the explanation. **Not passed:** "Not passed: 5 of 10
right", "7 are needed", which questions were wrong, "You can try again now", a filled "Try again" and
an outline "Back to the course"; wrong items show only the learner's answer, right items their
explanation (your decision N3). The five-an-hour limit is shown only when it is reached, as the
time of the next try ("You can submit again at 15:42").

**States drawn.** A before starting; B a choice question answered; C a code question answered; D
Submit with two questions unanswered (nothing is sent; the focus goes to the first, both are marked
"Not answered yet"); E passed; F not passed; G test-out of a locked course (Course 2, with its lock
chips and one line on what passing does), passed and not passed; H errors (no connection, no
answer, a fault on our side, the per-course and per-learner limits, signed out); I a course already
passed, and the line for a quiz shown in English on an Uzbek page; and 320px.

**Left out on purpose.** "Explain my result" (Phase 4; nothing that does nothing is drawn). Any
timer, countdown or "only 2 tries left" (SPEC 13). Scores over time, rankings or percentages. Any
"Are you sure?" before Submit. No code runs on this page: a code question is answered by reading,
so nothing a learner writes is ever executed, here or on a server.

**New English strings** (reused ones, such as "Locked", "Test out available", the lock sentence and
"Go to Course {week}", are not listed): "Quiz" · "{total} questions: {choice} with four choices, and
{output} where you write what a piece of code prints. {passMark} right answers pass, and passing
marks this course done. There is no time limit; your answers stay in this tab until you submit." ·
"Already know this material? Passing this quiz marks the course done." · "Question {n} of {total}" ·
"What does this code print?" · "Code for question {n}" (screen readers) · "Your answer" · "One
printed line per line. Spaces at the start and end of a line do not matter." · "{count} of {total}
answered" · "Submit answers" · "Not answered yet" · "✗ Questions {list} are not answered yet. Answer
them, then submit again." · "✓ Passed: {score} of {total} right" · "{passMark} were needed. Course
{week} is done." · "Next: Course {week} · {title}." · "These questions come back in your daily
review, starting tomorrow." · "Your answers" · "✓ Right" · "✗ Wrong" · "Your answer:" · "Right
answer:" · "Not passed: {score} of {total} right" · "{passMark} are needed. Wrong: questions
{list}." · "You can try again now. Your answers stay filled in, so you only change the ones marked
wrong." · "Try again" · "Back to the course" · "You can try again now. Or take the course the usual
way: it opens once you pass the quiz of “{title}”." · "✗ Your answers were not sent: the site could
not be reached. They are still here. Check your connection, then press Submit again." · "✗ The site
did not answer, so your answers may not be graded. They are still here. Press Submit again." · "✗
Something went wrong on our side. Your answers are still here; press Submit again in a moment." ·
"You have submitted this quiz 5 times in the last hour. You can submit again at {time}. Your answers
are still here." · "You have submitted 20 quizzes in the last hour. You can submit again at {time}.
Your answers are still here." · "✗ You are signed out. Sign in again, then press Submit. Your answers
stay in this tab." · "You have passed this quiz, so Course {week} is done. You can take it again for
practice; a new result does not change that." · "This quiz is not translated yet; it is shown in
English."

**Questions for you.**

- **Q1. After a fail, are the answers kept for the next try?** Options: (a) kept, so the learner
  changes only the wrong ones; (b) cleared. **I recommend (a)**: it respects their time. The cost:
  with wrong questions marked, guessing a choice question is easier; the five-an-hour limit bounds
  that, and a pass is self-reported anyway (your decision 0015).
- **Q2. Show the attempt limit before it is reached?** Options: (a) only when reached, with the
  time of the next try; (b) one line in the lead ("You can submit up to 5 times an hour"). **I
  recommend (a)**: most learners never meet it, and a count up front reads like a scarcity notice.
- **Q3. May a learner retake a quiz they passed?** Not in the SPEC or the plan. Options: (a) yes,
  for practice, and a new result never undoes "done" (drawn in state I); (b) no, the page shows the
  pass only. **I recommend (a)**. Also: does a retake count against the five an hour? I assume yes
  (same server rule).
- **Q4. Where "Go to …" leads after a test-out pass.** The plan says: the next course of the track
  that is not done. A learner in the middle of Course 1 who tests out of Course 2 is therefore sent
  to Course 3, not back to Course 1, and the top bar's Continue does the same. Options: (a) keep the
  plan's one rule everywhere; (b) after a test-out, send them back to the course they were working
  in. **I recommend (a)** for now, as one rule is easier to trust; say if you prefer (b), which
  changes the resume rule too. When every course is done, I suggest the button reads "Go to your
  path".
- **Q5. The look of "Not passed".** Options: (a) a neutral card (drawn); (b) red, like a failing
  check in a lesson. **I recommend (a)**: not passing yet is not an error, and red at the end of a
  ten-question effort is discouraging.
- **Q6. Answers kept "in this tab" and signing in again.** The plan keeps unsent answers in the tab
  only. If a learner is signed out and signs back in from the email link, that opens a new tab and
  the answers are gone. Options: (a) keep it, and the signed-out message stops promising "your
  answers stay in this tab"; (b) keep them on the device until they are submitted (this is the
  architect's to build, and a shared computer would keep them until then). **I recommend (b)**.
- **Q7. The review line after a pass** ("These questions come back in your daily review, starting
  tomorrow."). Options: (a) show it only once the review page (V2) exists; (b) never. **I recommend
  (a)**.

## What I found that the SPEC and the plan leave open or disagree on

1. SPEC 3 calls the project "a checklist of public artifacts … with links"; your answer 13 makes the
   course's deliverables the checklist, and most are "Learn" items with nothing to link (plan
   section 14, row f). The page follows your answer.
2. Your answer 14 asks for the review sentence "exactly", but nothing it describes exists in Phase 2
   (row v): question P1.
3. **New:** plan 7.3 keeps unsent answers in the tab only, and the email sign-in opens a new tab:
   question Q6.
4. **New:** when a pass is stored but adding its questions to the review queue fails, the server
   answers "failed" (plan, "As built (QZ1)"), so the learner is told something went wrong although
   they passed. The drawn message does not claim nothing was saved, so it stays true; the next
   submission passes again and adds the questions.
5. Neither says whether a passed quiz can be retaken (Q3), where the project page leads once the
   course is done (P5), which links are accepted (P4), or where a test-out pass should lead when the
   learner was mid-course elsewhere (Q4).
6. The built "Page not found" sentence speaks of a lesson number (P6).
7. For the implementer: the built top bar marks "Course" as the current page only on the course
   page itself; on these two pages Course is shown but not marked current. Nothing else in the bar
   changes.

## What I could not check

I cannot open a browser, so I have not seen either file rendered. Nothing is measured: not the
layout at 360px or 320px, not overflow, not target sizes, not the top bar's width in Russian or
Uzbek. Contrast numbers are computed from the tokens (all pairs are ones already in the design
README); the native tick boxes and radio buttons are drawn by each browser and their outlines are
not computed. No screen reader has read either page. The files use container queries and `:has()`,
which need a current browser (for example Chrome or Edge 105+, Safari 16+, Firefox 121+); in an
older one the phone frames may show the desktop layout squeezed. The implementer's screenshots at
1440, 360 and 320px will be the first real check.
