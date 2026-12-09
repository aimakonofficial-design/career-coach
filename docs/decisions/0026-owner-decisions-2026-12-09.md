# 0026: Owner decisions of 2026-12-09: the changed exercise, and console output on the device

Date: 2026-12-09. Status: decided by the owner. Recorded with plan item L3b-2b-3.

## Context

A lesson's row stores one fingerprint of the exercise's tests, solution and starter together.
When the exercise changes after a learner completed or started the lesson, the plan (section
4.4, "Needs re-check", assumption N22) put the new starter in the editor and offered the
learner's earlier code. The architect's ruling for L3b-2b (D2) found that this cannot be built
as written: the server cannot tell whether the starter changed, has no copy of the old one, and
keeping the earlier code would need storage on one device or a migration. The ruling proposed
the opposite: the learner's code always stays in the editor, and the lesson's starting code is
offered.

Separately, SPEC section 13 says the last console output is remembered across reloads and
devices. The plan (feature row 14, section 14 row j) keeps it on the device only, because
nothing a program prints is sent to the server; that was a recorded disagreement, not settled.

## Decision

The owner's words:

> "L3b-2b-3: the architect's proposal. Keep the learner's code in the editor and offer the
> starting code."

> "Console output stays on the device. I will align SPEC 13."

## Consequences

- L3b-2b-3 builds the ruling's D2: `lessonState` answers `note` (`recheck` or `changed`), the
  page passes the starter only with a note, and the lesson page shows the note above the editor
  with "Show the starting code", "Use the starting code" and an undo. No schema, repository or
  route change. Plan 4.4's "Needs re-check" paragraph is changed to match.
- The note's wording is the designer's; it differs from the architect's draft of the `changed`
  note in two places, which the owner has been shown.
- The last console output stays on the device (L3b-2b-1, as built). SPEC section 13 is the
  owner's to change; until he does, plan section 14 row j stands as recorded.
