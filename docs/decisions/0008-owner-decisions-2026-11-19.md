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

## Later the same day

9. **Reviewed host list delivered.** `content/validation/hosts.json` is now the owner's file:
   `reviewed_by`, `reviewed_on`, `policy`, 96 hosts that content links to and 7 that appear only
   in example code (`code-example`; one of them is `localhost:8000`), and three http exceptions
   with reasons. In this file every link host has kind `free-resource`, including the job
   boards and the GPU providers that decision 3 named as `career-resource` and `provider`; the
   file is used as delivered and the difference is reported to the owner.
10. **Content fixes delivered:** Russian project checklists for w11, w24, w36 and w39; the
    unescaped `<` in course 30's lesson escaped in both languages.
11. **PR size:** "400 lines counts production code only; test files, fixtures, schemas and
    generated files are excluded."
12. **Designer prototypes** for the lesson page, the course page and the path page come before
    Phase 2 builds the interactive lesson; screenshots go in the Phase 1 status note. The rest
    of Phase 1 does not wait for them.
13. **Issue #11** stays open; browser tests get one retry locally, never in CI, with the
    failing test's name and screenshot kept.
14. **Issue #6** (the `resources.nvidia.com` link) is the content team's; the host stays listed.

Superseded: the paragraph that followed here in the first version, which said the reviewed
`hosts.json` had not reached the repository. It has now (item 9).
