# 0031: Owner decisions of 2026-12-13, fourth message: the five wording and palette items, and the L2c split

Date: 2026-12-13. Status: decided by the owner.

## Context

Decision 0028 listed five items waiting for the owner: the quiz wording, the last-attempt line, the
small-phone trim, the Free-plan project sentence and the Python palette. In decision 0030, point 3,
the owner asked to see them now, in full, in one message: for each, the exact proposed text or
colours, the alternatives and a recommendation, with a screenshot of a lesson's code in the proposed
colours on desktop and phone. The main session sent that message on 2026-12-13. The English text was
shown; the Russian and Uzbek drafts of the designer were not, and the message said so, and that the
Uzbek needs a native reviewer. The screenshots were of the coloured editor on its branch, in Chromium
only.

The owner was also told that the architect split item L2c into L2c-1 (the tokeniser and the line
model, about 187 lines, nothing visible, which may merge before the palette) and L2c-2 (the layer,
the colours and the measurements, about 230), that lines are counted plainly so that 417 is over
400, and that counting without whitespace "would be a new reading, and that reading is yours to
give".

## Decision

The owner's words, 2026-12-13, the fourth message of the day:

> Answers: 1.1 A, 1.2 A, 1.3 A, 1.4 A, 1.5 A, 2 A, 3 A, 4 B, 5 A.
>
> The L2c split into two items is fine. Lines are counted plainly; no new reading.
>
> Continue.

What each answer chose, with the wording exactly as shown to the owner (English); the layout of this list is this file's:

- **1.1 A, the lead's last sentence.** Two endings, each shown only where true. Where answers are
  kept on the device: "There is no time limit. Your answers are kept on this device until you
  submit them or sign out." Where they are not (storage off, a quiz already passed, the first version
  of the page): "There is no time limit. Your answers are kept only while this page is open."
- **1.2 A, a session expired and Submit refused.** "✗ You are signed out, so your answers were not
  accepted. They are still on this page: keep this tab open. Sign in in a new tab, then come back
  here and press Submit answers."
- **1.3 A, the page stopped after a sign-out.** One text everywhere: "✗ This page has stopped because
  you signed out, and it will not send anything more, even if you sign in again. Answers not yet
  accepted were not recorded and do not count as an attempt. They stay on this page until you reload
  or leave it: note any you want to keep, then reload the page and sign in again."
- **1.4 A, the page stopped because another account is signed in.** "✗ This page has stopped because
  a different account is signed in on this device. Answers from this page not yet accepted were not
  recorded and do not count as an attempt. To take this quiz, sign out of that account, sign in with
  your own, then open this quiz again."
- **1.5 A, a Submit in flight when the page stopped.** The page first says "Checking whether your
  answers were accepted: this takes a few seconds." Within 10 seconds it says one of: "Your answers
  were accepted, and they count as an attempt. Sign in again and open this quiz to see your result."
  or "This page could not find out whether your answers were accepted. They stay on this page until
  you reload or leave it: note any you want to keep, then sign in again and open this quiz to check."
  Under another account, the last sentence uses the "sign out of that account, sign in with your own"
  form.
- **2 A, the last-attempt line** (an addition to the approved quiz screen). One neutral line above
  the first question when the learner has a stored attempt: after a fail "Your last attempt: 5 of 10
  right. 7 are needed to pass."; after a pass "Your last attempt: 8 of 10 right. Passed." Plain text
  at body size: no colour, tick, cross, box or date. Not announced by a screen reader on load; read in
  order. The known limit told to the owner: with no date, a learner with an earlier attempt cannot
  tell which attempt it shows.
- **3 A, the small-phone trim** (320px, a finished course after a failed practice retake; not
  measured). Decide later, from a 320px screenshot with and without the trim, once that state is
  built.
- **4 B, the Free-plan project sentence.** One sentence and no second line: "On the Free plan, your
  project is not reviewed: you check it yourself." The Learner and Coached sentences keep "Not
  available yet." The message said: "It changes your P1 (b) for the Free plan only."
- **5 A, the Python palette.** Three colours: keywords medium blue `oklch(0.48 0.17 264)`; text in
  quotes, docstrings included, amber-brown `oklch(0.5 0.12 55)`; comments grey, italic,
  `oklch(0.45 0 0)`; numbers, names, decorators and everything else the page's near-black, unchanged;
  selected text a light grey tint, near-black at 12%. Told to the owner with it: the contrast figures
  are the designer's calculations; only Chromium was shown; no dark-theme picture exists because
  nothing on the site switches dark on; and, in a later message the same day, that comments stay
  italic only if the coloured text and the typed text line up within half a pixel at the end of a
  120-character comment in Chromium, Firefox and WebKit (the architect's ruling), otherwise upright
  grey, so "the italic in the pictures is not guaranteed".

## Consequences

Each is the main session's or the architect's reading of the owner's words, not the owner's.

- **(a) The main session's reading: what was approved is the English text.** The Russian and
  Uzbek are the designer's drafts and were not shown; the Uzbek needs a native reviewer (CLAUDE.md
  rule 5).
- **(b) The main session's reading: 4 B changes the owner's P1 (b) of decision 0027 for the Free plan
  only.** The Learner and Coached sentences keep "Not available yet."
- **(c) The main session's reading: 3 A decides nothing yet.** When the state exists (a finished
  course after a failed retake, on the quiz page), the owner is shown a 320px screenshot with and
  without the trim.
- **(d) The main session's reading, with the architect's rule: 5 A approves the three colours and the
  selection tint as shown.** The italic of comments is not part of what is guaranteed (the architect's
  half-pixel rule; upright grey otherwise). The dark values exist, are not shown anywhere on the site
  and were not in the pictures, so this answer does not approve them (the main session's cautious
  reading). The architect ruled on 2026-12-13 that they stay in the stylesheet, defined and unused, and that the first item that switches the dark theme on shows them to the owner before it merges. The palette no longer blocks L2c-2's merge; its measurement condition still does.
- **(e) The main session's reading: the 400-line limit of CLAUDE.md is counted as plain changed
  lines** (numstat), whitespace-only changes included; it is a count of production code, and the exclusions CLAUDE.md already gives (tests, fixtures, schemas, lock files, generated files and hash manifests) are unchanged, in answer to "The L2c split into two items is
  fine. Lines are counted plainly; no new reading."
