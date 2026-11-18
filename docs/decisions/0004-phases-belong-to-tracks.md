# 0004: Phases belong to tracks; duplicate JSON keys are an error

Date: 2026-11-18 · Status: accepted (decided by the owner in the updated SPEC section 6)

## Context

`course.json` used to carry one `phase`, and the track file listed phases and, separately, a
flat list of course ids. The validator required a course's phase to exist in every track that
lists the course. With a second track sharing courses (planned: Data Scientist, AI Engineer),
every shared course would have failed unless all tracks used the same phase ids. Separately,
QA found that a key repeated in a JSON object was accepted silently, the last value winning.

## Decision

- A track file lists its phases, and each phase lists its course ids in study order. There is
  no top-level course list and no `phase` on a course. The same course may sit in different
  phases of different tracks, but at most once per track (rule C2).
- `course.json` has `home_track` and `home_track_phase` as information for authors only. The
  validator does not check them; phases are checked against the track files alone.
- A track's course order is its phases in order, one after another
  (`trackCourseIds` in `src/content/tree.ts`).
- Phase ids are unique within a track (rule C2), so "once per track" cannot be bypassed by a
  copied phase block.
- A key that appears twice in the same JSON object is an F1 error with its location.

## Consequences

- Rule C1 no longer checks phases. It still requires each prerequisite to come earlier in
  every track that lists the course.
- Still open: a course reused in a track that does not contain its prerequisites is an error
  today. Whether that should be allowed (for example a Foundations phase that reuses one
  later course) is undecided; nothing in the current single track triggers it.
- Phase names and blurbs exist only in English in the track file.
