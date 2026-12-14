# 0033: Owner decisions of 2026-12-15: the project page approved, the colour file's size, ED2, the account setting, one CLAUDE.md sentence, and the L2c-2 condition

Date: 2026-12-15. Status: decided by the owner.

## Context

- **The project page (#221).** The owner was sent 18 screenshots of the page as it stands with both
  parts of the former J1b-1 (decision 0030, point 1 and the plan's rows J1b-1a and J1b-1b), before
  J1b-1a merged.
- **The colour file's size.** The architect restated the bound for the editor's colour chunk as 2,304
  bytes as served with gzip (2,048 for the tokeniser and the layer plus 256 for what the build adds
  to every chunk) and the row left the owner's choice between that and the first figure open
  (plan, row L2c-2).
- **ED2 (issue #211).** Text typed before the page finishes loading was lost at hydration. The
  architect ruled on 2026-12-13 that such text wins over the saved code and over a device draft, with
  the consequence that a differing device draft is not adopted on that load, and reported it to the
  owner on 2026-12-14.
- **The account setting.** The owner asked on 2026-12-13 (decision 0032, third message) to be told
  of any GitHub account setting they must change themselves.
- **CLAUDE.md.** One sentence of its "CI gates" paragraph about the number of Playwright jobs was
  out of date after CI6. Agents do not change CLAUDE.md without the owner's say.
- **L2c-2.** The architect's rulings of 2026-12-14 and 2026-12-15 accept differences in how some
  text that Python refuses is coloured (a non-ASCII symbol in a name position). On 2026-12-15 the reviewer found a further class in text that Python accepts (see consequence 6).

## Decision

The owner's words, 2026-12-15, whole and unchanged:

```text
Decisions:

1. #221: I have looked at the 18 screenshots and approve. Merge it, then push J1b-1b
   and start FV1.
2. Colour file: I accept the architect's 2,304 bytes. No further raise without asking me.
3. ED2: accepted. What the learner types before the page finishes loading replaces the
   older unsent draft. Record it as a known behaviour.
4. I have turned on "Keep my email addresses private" on my GitHub account.
5. CLAUDE.md: you may correct "three parallel jobs" to the current eight, that sentence
   only.
6. L2c-2: I wait for the architect's ruling on the "…" case. If it means a visible
   colour change in any text Python accepts, ask me; otherwise proceed on its ruling.

Continue.
```

## Consequences

Each is the main session's reading of the owner's words, or the architect's where it says so, not
the owner's.

1. **#221 is approved after the 18 screenshots.** It is merged, then J1b-1b is pushed and FV1
   is started (the owner's words: "#221: I have looked at the 18 screenshots and approve. Merge it, then push J1b-1b and start FV1."). #221 merged as 113a0c9 on 2026-12-15, after the reviewer, qa, security and the designer confirmed the merge head 83193a0 and CI run 49415288196 was green at the first attempt.
2. **The colour chunk's bound is 2,304 bytes as served, accepted by the owner** ("Colour file: I accept the architect's 2,304 bytes. No further raise without asking me."). It closes
   the open choice between 2,048 and 2,304 in row L2c-2. Any raise is now a question to the owner
   before it is made: the main session reads it as a hard stop (CLAUDE.md, "Stop and ask the
   owner"). If a commit does not fit, the layer shrinks first, as the plan already says.
3. **ED2: a known behaviour.** What the learner types before the page finishes loading replaces
   the older unsent draft ("ED2: accepted. What the learner types before the page finishes loading replaces the older unsent draft. Record it as a known behaviour."). A device draft that differs is not adopted on that load and is
   replaced at the next draft write; the owner accepted it, and it is recorded as a known behaviour.
4. **The account setting is on.** The owner states that they turned on "Keep my email addresses
   private" ("I have turned on "Keep my email addresses private" on my GitHub account."). No agent verified it. Commits made before the setting keep the address the
   owner accepted as public (decision 0032, third message, answer 1). The squash commit of #221, made after the owner's statement, still carries the account's address at the earlier mail provider as its author (checked by the main session on the commit; the address itself is not written here): so the setting did not take effect for that merge, or it needs a further step by the owner. Which of the two is not known.
5. **One CLAUDE.md sentence is corrected, that sentence only** ("CLAUDE.md: you may correct "three parallel jobs" to the current eight, that sentence only."). It is the sentence of the
   "CI gates" paragraph about the Playwright jobs; it now names the eight jobs of `ci.yml`. Nothing
   else in CLAUDE.md is changed. The sentence read "six parallel jobs" on `main` when it was corrected, while the owner's words name "three".
6. **L2c-2 waits for the owner.** The owner's condition is: "L2c-2: I wait for the architect's ruling on the "…" case. If it means a visible colour change in any text Python accepts, ask me; otherwise proceed on its ruling." The main session first read the architect's rulings as concerning only text Python refuses. That was wrong: on 2026-12-15 the reviewer showed that for a few characters Python allows inside names (U+00B7 among them) the edited module colours a valid name differently from `main`'s, as one plain name where `main`'s coloured a keyword-spelling part of it. The edited result matches Python's reading of the name on CPython 3.9 and 3.11 in qa's first sweep; it has not yet been tested on the learner's Python, and the check before the measurement does that; no learner has seen either. The same class shows where a name is defined, decorated or reached through a dot: `def ℘if(): pass`, `class ℘if: pass`, `def f·if(): pass`, `@℘if`, `@d.℘if` and `x.℘if = 1` are accepted by Python 3.11, and `main`'s module colours `if` inside each as a keyword (qa, 2026-12-15). Under the owner's condition this is asked of the owner, and L2c-2 neither measures nor is pushed until the answer.
