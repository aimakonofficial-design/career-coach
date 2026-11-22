# 0005: Compiled content lives in `.content/`, read only by the server

Date: 2026-11-21. Status: accepted. Records what plan sections 6, 7 and 9.1 became once built
(pull requests #19, #20, #21, #23, #24, #25, #26, #28 and #32). Where the plan and this record
differ, this record describes the code.

## Context

Course content is files under `content/` (rule 1: content is files, state is tables). The app
must show it in three locales, fall back to English where a translation is missing, and never
send a learner what they must not have: exercise solutions, the tutor's notes, quiz answers,
and the internal track.

The owner's words, from the message of 2026-11-18 that approved the Phase 1 plan with nine
refinements (the message is not otherwise in the repository; these two are copied from it):

> "3. Russian screens: fall back to English with a visible notice for any course or locale
> whose screens file is missing or invalid."
>
> "8. Build output: .content/ server-only, gitignored, read through a server module; nothing
> under public/ may contain solutions, tests, answers or the internal track."

Everything below is how the implementer built that, not more of the owner's words. In
particular, falling back per file and, in `course.json`, per field is the implementer's
reading of refinement 3.

**The SPEC disagrees and has not been changed.** The Phase 1 prompt in `docs/SPEC.md`
(section 11, "Prompt 1: content pipeline") still says the build compiles content "into static
JSON under public/content/<locale>/". Refinement 8 above is later and is what was built.
Changing the SPEC is the owner's to approve; the sentence is left as it is until then.

## Decision

**`pnpm content:build`** checks the content with the structure rules and compiles it into
`.content/` (git-ignored). It runs before `pnpm dev` and `pnpm build`. It runs no course code:
that is `pnpm content:validate`, which is a CI gate.

Layout, per locale (`en`, `ru`, `uz`) and course:

| File             | Holds                                                                                                                                                                                     | May reach a browser                                                                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `course.json`    | number, hours, title, goal, deliverables, project, lesson titles, `fieldLocales`                                                                                                          | yes                                                                                                                           |
| `screens.json`   | each lesson: concept and explanation HTML (sanitised), example, instructions, starter, the exercise `tests` and `testMessages`, and the lesson's `contentHash` (null without an exercise) | fields, by a page that renders them; the tests only from Phase 2, when they run in the learner's browser; `contentHash` never |
| `answers.json`   | exercise solutions and the tutor's notes                                                                                                                                                  | never                                                                                                                         |
| `quiz.json`      | questions with the correct answers and explanations, and `itemHashes`, one fingerprint per item                                                                                           | never as a whole; `itemHashes` never                                                                                          |
| `practice.json`  | practice tasks with grader notes, and each task's `contentHash`                                                                                                                           | never as a whole; `contentHash` never                                                                                         |
| `reference.json` | the long lesson as sanitised HTML                                                                                                                                                         | yes                                                                                                                           |

Plus `manifest.json` (course ids in track order, track ids, locales), `tracks/<id>.json`
(including internal tracks), the marker `.content-build`, and `link-status.json` when the link
checker has run (plan item 10).

- **`contentHash`** and **`itemHashes`** (added 2026-11-21 by Phase 2 plan item CF1; the rule
  changed the same week by plan item CF2, after the owner's decision 0012; plan section 5.1)
  are the fingerprints of lessons, practice tasks and quiz items: the first 16 hex characters
  of a SHA-256, made by `src/content/fingerprint.ts` **from the English source**, so they are
  the same in `en`, `ru` and `uz` and a translation never changes one.
  - A lesson with an exercise: the exercise's tests, solution and starter (a
    `runtime: "torch"` exercise like any other). Each field is hashed after its name, and
    an absent field is left out with its name, so absent and empty differ.
  - A lesson without an exercise: none. `contentHash` is `null`; the key is always written,
    so a reader has to handle "none" and cannot mistake it for a file from an older build.
  - A practice task: its title and starter.
  - A quiz item: an output item's code and answers; a multiple-choice item's four options
    and correct index. Never the wording or the explanation. The values are in
    `itemHashes`, a list beside `items` in the same order, and **not on the items**: an
    item's fingerprint is a hash of its answers (four guesses against it would give away a
    choice question's answer), so it must not travel with anything made from an item for a
    learner. Whatever maps an item to a question for the browser (plan item QZ1) reads
    `items` only.
  - They are for the server to store beside a learner's progress and compare later. They
    are never sent to a browser (`e2e/lesson.spec.ts` searches the HTML and RSC responses
    of every lesson of Course 1 for the values), and never written to an export, a log or
    an error report. Nothing reads them yet.
  - Until CF2 the rule was: starter and tests (starter only for `torch`); title and concept
    for a lesson without an exercise; the question or code of a quiz item; never a solution
    or an answer. Nothing had stored a value, so no learner data was affected.
- **Fallback.** `course.json`, `screens.json`, `quiz.json`, `practice.json` and
  `reference.json` record `sourceLocale`, the language their text is really in
  (`answers.json`, the manifest and the track files do not).
  `course.json` also records `fieldLocales` for title, goal, deliverables and project, so a
  page can mark and announce exactly the fields that are in English. A translated file with
  an error is left out, named in the build's output with the rule it broke, and English is
  used; an error in an English or shared file stops the build.
- **HTML** is sanitised at build time (decision 0009). The build never emits HTML the validator
  rejects, in any locale.
- **Determinism.** The same content gives the same bytes (sorted keys, no timestamps, no
  absolute paths). A rebuild replaces the whole folder: anything else put into `.content/`
  is gone after it, except `link-status.json`, the one file not derived from content, which
  the build carries over.
- **Replacing the folder** (`scripts/content/out-dir.ts`). The build writes to a work folder
  beside the target and swaps it in with two renames, under a lock, and only ever replaces a
  folder that is absent, empty or carries its own marker. It refuses a target that is or
  contains the current folder, is or contains the content folder, is inside the content
  folder, is the root of the filesystem, is a file, or is a link to nothing. Between the two
  renames the folder does not exist for an instant.
- **The loader** (`src/server/content.ts`, `server-only`) is the only reader. Ids and locales
  from URLs are looked up in the manifest before any path is built. It waits out the swap
  instant, drops what it has read when the manifest changes (so a rebuild during `pnpm dev`
  is picked up), and returns an internal track only when asked with `{ internal: true }`. It
  gives no access to `answers.json`, `quiz.json`, `practice.json` or, so far,
  `reference.json`.
- **Pages** check the session before reading any content, including in `generateMetadata`,
  and render fields in server components. Content HTML goes through one component.

## Consequences

- A fresh clone needs a build before the app can show content; `pnpm dev` does it. A
  `.content/` written before the marker existed is refused once and must be deleted by hand.
- `.content/` is included in the server file trace: Next's trace for a page that uses the
  loader listed every file in it when the course page was built (pull request #28). Nothing
  has been deployed yet, so this is not proven on a host.
- Differences from plan section 6: tracks are at `tracks/<id>.json`, not per locale; the long
  lesson is `reference.json`, not `.html`; there is no hash of the whole build in the manifest (the per-piece `contentHash` and `itemHashes` above
  are a different thing, added later), and what a
  course has (lessons, quiz, practice) is in `course.json`, not the manifest; quiz items have kind `"choice"`, not `"mc"`; examples'
  `runnable`, `output_stream` and `output_match` are not carried into `screens.json` (Phase 2
  will need them if examples get a Run button).
- The types in `src/content/compiled.ts` say which files are server only, but nothing in the
  type system stops a page from passing a whole compiled screen to a client component. The
  lesson page is tested for it (the solution, tests and notes must not be in the response).
- **Who may open a course** was open when this was built (issue #27) and was decided by the
  owner on 2026-11-21: decision 0010, section 1, which also says how it is built. Every one
  of the 62 courses belongs only to the internal track, and courses are not listed anywhere.
  A signed-in user who is not enrolled in a track that contains a course, and is not an
  admin, gets the not-found page for it.
