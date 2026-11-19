# 0008: Owner decisions of 2026-11-19 on content rules

Date: 2026-11-19 · Status: accepted (decided by the owner)

These are not in `docs/SPEC.md` yet (changing the spec is the owner's; see 0007). Until the
spec carries them, this file is the reference.

1. **Word limit.** "At most 250" is the rule: 250 passes, 251 fails. The owner will align the
   spec's "under 250".
2. **Stray `<`.** An unescaped `<` in a concept is an error (rule H3; applied to a screen's
   `concept`, `explain` and `instructions`).
3. **Host list** (`content/validation/hosts.json`). `hosts` with `kind` and `note` per host,
   and `http_exceptions` with a reason per host. Kinds in use: `free-resource`,
   `career-resource` (job boards and careers pages are allowed), `provider` (lambda.ai,
   runpod.io), `code-example`. leetcode, neetcode, realpython and holloway are allowed: the
   linked pages are on their free parts. The link rule applies only to resource links
   (deliverables in `course.json`, lesson HTML, screen text); URLs inside code blocks, example
   code, starters, solutions and tests are not checked.
4. **Plain http** is an error unless the host is in `http_exceptions`. The weekly link checker
   tries https for each exception and reports when the links can be upgraded.
5. **Links to act on.** Replace any form-gated `resources.nvidia.com` link with the
   `developer.nvidia.com` or `docs.nvidia.com` equivalent (content issue #6). Let the weekly
   checker decide `paperswithcode.com`; open a content issue if it is dead.
6. **Prerequisites across tracks.** A course reused in another track must have each
   prerequisite either earlier in that track or listed in that track's `assumes` array (course
   ids the track's learners are expected to have, verified by the onboarding checks or
   test-out). Otherwise it is an error. `assumes` defaults to empty. This closes the open point
   in 0004.
7. **Phase ids** are unique within a track.
8. **Test messages.** `tests` stay byte-identical across locales. A localized screens file may
   carry an optional `test_messages` map, keyed by the exact English assertion message, which
   the runner consults before showing an AssertionError; English is the fallback. (Implemented
   as `exercise.test_messages`; rule S5 checks the keys; the runner arrives in Phase 2.)

Two checks were added in implementing decision 6 that the owner did not state: an id in
`assumes` must be an existing course folder, and a track may not both assume and teach the same
course. Both are errors; say so if either should be a warning.

One thing the owner's message assumed that was not so: the reviewed `hosts.json` never reached
the repository. The file in the repository was rebuilt from the automatic seed by applying
decision 3, and says so in its `review` field.
