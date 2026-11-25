# Content fixtures

A small, valid content tree for unit tests. It is not real course content and is never
built into the app. Broken variants are made inside the tests by changing one thing in a
copy of these files, so each test shows exactly what it breaks.

`landing/` holds a landing exercise in English and Russian (plan item LD1); its solution's
line `return [n for n in numbers if n % 2 == 0]` is what the build tests search the compiled
output for. Tests without a landing exercise remove the folder from their copy.

`e2e/` is a second, separate tree: the content of Playwright's fixture server (plan item
FX1), compiled by `pnpm content:build-fixture` into the git-ignored `.content-fixture/` and
served only by that server, never by a staging or production one. It has its own track
(`fixture`, internal) with two courses that have lessons, exercises with tests, a quiz,
practice and deliverables in English and Russian, and a landing exercise in English and
Russian (`landing/`, plan item LD1; its journey is LD2's). It is held to every content rule and its
code is run by the validator like the real content:
`pnpm content:validate --root tests/fixtures/content/e2e --schemas content/schemas`. The unit
tests do not read it; journeys added later grow it (plan section 11.5).

Its course and deliverable ids are deliberately outside `pnpm content:kept-ids`, which
compares only `content/courses/` with the base commit: these are not published ids, no
learner holds progress under them, and they may be renamed or removed with the journeys
that use them.
