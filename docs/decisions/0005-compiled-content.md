# 0005: Compiled content lives in `.content/`, read only by the server

Date: 2026-11-21. Status: accepted. Records what plan sections 6, 7 and 9.1 became once built
(PRs #19 to #28). Where the plan and this record differ, this record describes the code.

## Context

Course content is files under `content/` (rule 1: content is files, state is tables). The app
must show it in three locales, fall back to English where a translation is missing, and never
send a learner what they must not have: exercise solutions, the tutor's notes, quiz answers,
and the internal track. The owner decided: "`.content/` is server-only; nothing under `public/`
may contain solutions, tests, quiz answers or the internal track", and "fall back to English
with a visible notice, per file and per field".

## Decision

**`pnpm content:build`** checks the content with the structure rules and compiles it into
`.content/` (git-ignored). It runs before `pnpm dev` and `pnpm build`. It runs no course code:
that is `pnpm content:validate`, which is a CI gate.

Layout, per locale (`en`, `ru`, `uz`) and course:

| File             | Holds                                                                                                                              | May reach a browser                                                                                      |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `course.json`    | number, hours, title, goal, deliverables, project, lesson titles, `fieldLocales`                                                   | yes                                                                                                      |
| `screens.json`   | each lesson: concept and explanation HTML (sanitised), example, instructions, starter, and the exercise `tests` and `testMessages` | fields, by a page that renders them; the tests only from Phase 2, when they run in the learner's browser |
| `answers.json`   | exercise solutions and the tutor's notes                                                                                           | never                                                                                                    |
| `quiz.json`      | questions with the correct answers and explanations                                                                                | never as a whole                                                                                         |
| `practice.json`  | practice tasks with grader notes                                                                                                   | never as a whole                                                                                         |
| `reference.json` | the long lesson as sanitised HTML                                                                                                  | yes                                                                                                      |

Plus `manifest.json` (course ids in track order, track ids, locales), `tracks/<id>.json`
(including internal tracks), the marker `.content-build`, and `link-status.json` when the link
checker has run.

- **Fallback.** Every file records `sourceLocale`, the language its text is really in.
  `course.json` also records `fieldLocales` for title, goal, deliverables and project, so a
  page can mark and announce exactly the fields that are in English. A translated file with
  an error is left out, named in the build's output with the rule it broke, and English is
  used; an error in an English or shared file stops the build.
- **HTML** is sanitised at build time (decision 0009). The build never emits HTML the validator
  rejects, in any locale.
- **Determinism.** The same content gives the same bytes (sorted keys, no timestamps, no
  absolute paths). `link-status.json` is the one file not derived from content; a rebuild
  carries it over.
- **Replacing the folder** (`scripts/content/out-dir.ts`). The build writes to a work folder
  beside the target and swaps it in with two renames, under a lock, and only ever replaces a
  folder that is absent, empty or carries its own marker. It refuses the content folder, the
  current folder, and anything around or inside them. Between the two renames the folder does
  not exist for an instant.
- **The loader** (`src/server/content.ts`, `server-only`) is the only reader. Ids and locales
  from URLs are looked up in the manifest before any path is built. It waits out the swap
  instant, drops what it has read when the manifest changes (so a rebuild during `pnpm dev`
  is picked up), and returns an internal track only when asked with `{ internal: true }`. It
  gives no access to `answers.json`, `quiz.json` or `practice.json`.
- **Pages** check the session before reading any content, including in `generateMetadata`,
  and render fields in server components. Content HTML goes through one component.

## Consequences

- A fresh clone needs a build before the app can show content; `pnpm dev` does it. A
  `.content/` written before the marker existed is refused once and must be deleted by hand.
- `.content/` is part of what is deployed: Next's file trace for a page that uses the loader
  lists every file in it (checked on the course page).
- Differences from plan section 6: tracks are at `tracks/<id>.json`, not per locale; the long
  lesson is `reference.json`, not `.html`; the manifest has no content hash or `has` flags
  (those are in `course.json`); quiz items have kind `"choice"`, not `"mc"`; examples'
  `runnable`, `output_stream` and `output_match` are not carried into `screens.json` (Phase 2
  will need them if examples get a Run button).
- The types in `src/content/compiled.ts` say which files are server only, but nothing in the
  type system stops a page from passing a whole compiled screen to a client component. The
  lesson page is tested for it (the solution, tests and notes must not be in the response).
- **Open, owner's decision (issue #27):** every one of the 62 courses belongs only to the
  internal track. Courses are not listed anywhere; a signed-in user can open one by its
  address. Whether that is acceptable once sign-up is open must be decided before the site is
  published.
