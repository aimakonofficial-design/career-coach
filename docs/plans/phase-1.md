# Phase 1 plan: content pipeline

Status: **approved by the owner on 2026-11-18 with refinements; amended as built (see below)** · Written 2026-11-18 by the architect.

Sources: `docs/SPEC.md` (sections 3, 6, 7, 11 Prompt 1, 13, 14, 15), `CLAUDE.md`, `docs/decisions/0001`, `0002`, `content/README.md`, `content/reference/*` (read, never executed), and a read-only inspection of every file under `content/`. `docs/roadmap.md` does not exist yet, so there was no project-manager input.

The SPEC file on disk is still the original text. Three owner decisions given verbatim on 2026-11-18 are treated as authoritative and cited below as **OD-1, OD-2, OD-3** ("owner decision 2026-11-18"):

- **OD-1** 250 words = visible words of the lesson's `concept` HTML with tags stripped, excluding example code, the example's bullets and exercise instructions. The validator uses only this definition.
- **OD-2** The quiz schema is now specified in SPEC section 6; create `content/schemas/quiz.schema.json` from it in Phase 1. **I have not seen that text.** The schema in section 4.2 is derived from the real files and must be reconciled with the updated SPEC before item 1 is implemented.
- **OD-3** Three locales (en, ru, uz) everywhere. Uzbek falls back to English until a validated `.uz` file exists.

## Amendments after approval

The owner approved this plan on 2026-11-18 with refinements, and decided further points on 2026-11-19. Where this plan and a decision record differ, the decision record wins: `docs/decisions/0004` (phases belong to tracks; duplicate keys), `0007` (autonomy and hard stops), `0008` (word limit, stray `<` as rule H3, host list with kinds and http exceptions, plain http as an error, `assumes`, unique phase ids, `test_messages` as rule S5). Items 2 and 3 were delivered as 2a, 2b, 2c, 3a and 3c; 3b is the HTML allowlist (H1, H2).

As built (2026-11-21), where the sections below say otherwise:

- **Section 5 (validator).** The reviewed not-executed list is `content/schemas/not-executed.json`; a listed snippet is run and must fail (`docs/decisions/0006`). Rule H1 also requires the table content model, `<li>` directly in a list, and no heading inside a heading (`0009`). Screen rules S3, S4 and execution rules X1 to X9 are as in the rules table, with X9 for host imports.
- **Section 5.6 (runtime).** Measured, not estimated: about 100 seconds locally; in CI the job that runs course code takes 13 to 23 minutes after the pool was changed to one interpreter per core (`0006`). That is above the 5-minute mark, and the owner decided what to do on 2026-11-21 (`0010`, section 2).
- **Section 6 (build) and 9.1.** See `docs/decisions/0005`: layout, what may reach a browser, the output-folder guard and lock, the loader.
- **Section 8.1 (routes).** The course page has no phase label: phases belong to tracks and the only track is internal. Courses are not listed anywhere. Who may open one was asked in issue #27 and decided by the owner on 2026-11-21 (`0010`, section 1). An address under a locale that no page matches gets the localised not-found page.
- **Section 8.3 (sanitiser).** The build uses the `sanitize-html` library as planned; allowed markup does not survive byte for byte (`0009`). Content HTML is rendered by `ContentHtml`, always a `div`, never inside a `p`, `a` or `li`; lists of content items are built from `div`s.
- **Section 10 (CI).** Course code no longer runs on every pull request, as this section says it does: by the owner's decision of 2026-11-21 (`0010`, section 2) the job "Content rules and build" (`pnpm content:validate --no-exec`, `pnpm content:build`) runs always, and "Content code execution" runs when the content, the runner or the validator change, and nightly on `main`. The `content-links` job in `ci.yml` is not on `main`. The owner's refinement 9 of 2026-11-18 reads, whole: "9. Links: check live weekly and on content changes only, as proposed; cache results in .content/link-status.json so CI never calls external URLs." How item 10 reconciles "on content changes" with "CI never calls external URLs" is the implementer's reading, to be recorded with the pull request that builds it (#33, open when this was written). The job that runs course code also checks the packages Pyodide downloads against its lock file, before and after course code runs (`0006` says what that does and does not prove). Branch protection is not available on the repository's current plan, so "a PR cannot merge if a gate fails" is enforced by the process, not by GitHub.
- **Section 12 (items).** Item 4 was delivered as 4a and 4b; item 6 as five PRs (sanitiser, output-folder guard and its follow-up, build, loader); items 8 and 9 as two PRs; plus two unplanned PRs for the validator's placement rules and for test stability. Item 7's red-run evidence is linked from PR #29. Not in the approved plan, and merged: the CI split and nightly run (#34), a fix for concurrent builds (#37) and the enrolment gate (item 12, decision 0010, #36; see "Course access" below). Open when this was written, so not delivered: item 10 (link checker, #33).

**Course access (added 2026-11-21, not in the approved plan).** Section 8.1 says "both routes require sign-in … The pages read no learner rows, so no repository is involved". The owner decided otherwise on 2026-11-21 (decision 0010, section 1; issue #27): a course opens only for a learner enrolled in a track that contains it, or an admin, and anyone else gets the not-found page. The pages now read the user's role and enrolments through `src/server/course-access.ts`. This is item 12, built after items 1 to 9 and 11, while item 10 was in review.

## 1. Goal and scope

**Goal.** `pnpm content:validate` checks every course and runs in CI; `pnpm content:build` compiles `content/` into per-locale JSON; Course 1 renders read-only (course page and each lesson in the two-pane layout) in en, ru and uz, on desktop and on a phone in portrait.

**Out of scope (later phases, do not build):** code editor, Run button, Pyodide in the browser, hidden-test execution for learners, progress, quiz page, practice page, project link fields, path page, spaced review (Phase 2); questionnaire, free-tier gate (Phase 3); torch runner, AI feedback (Phase 4); Uzbek content, PostHog, private-path import (Phase 6). Writing or editing course content is not engineering work in any phase (see item C1).

**Data model changes: none.** No Prisma model, migration, repository, server action or API route is added. No environment variable is added.

## 2. What the content actually looks like (verified by reading the files)

Everything in this section was measured with read-only one-liners on 2026-11-18. No snippet was executed and no URL was requested.

### 2.1 Inventory

| Item               | Finding                                                                                                                                                                                                                                                        |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Size               | 442 files, 7.0 MB. `lesson.*.html` is 4.8 MB of it (24–53 KB per file, 3,300–5,200 words in English)                                                                                                                                                           |
| Courses            | 62 folders, `w01-…` to `w62-…`; folder name equals `course.json.id` in all 62; `week` is 1..62; `hours` is 12 in all 62; `prerequisites` is a strict linear chain (each course lists only the previous one)                                                    |
| Files per course   | All 62 have `course.json`, `lesson.{en,ru}.html`, `quiz.{en,ru}.json`, `practice.{en,ru}.json`                                                                                                                                                                 |
| Screens            | **Only** `w01-python-that-runs-unattended/screens.en.json` exists. No `screens.ru.json` anywhere. 61 courses have no screens                                                                                                                                   |
| Uzbek              | No `.uz` file of any kind; `course.json` has only `en` and `ru` keys                                                                                                                                                                                           |
| Track              | One file, `tracks/frontier.json` (JSON, not YAML): `id`, `name` (English string only), `visibility: "internal"`, 5 `phases` (`id`, `name`, `blurb`, English only), `courses` (62 ids, identical to the folder list). No test-out rules. No `ai-engineer` track |
| `content/private/` | Empty (Phase 6 concern)                                                                                                                                                                                                                                        |
| Encoding           | No BOM, no CRLF in any JSON; no backtick, `${` or U+FFFD in any lesson HTML (en and ru)                                                                                                                                                                        |

### 2.2 Shapes

**`course.json`** (identical key set in all 62): `id`, `week`, `phase` (`p0`..`p4`), `hours`, `title {en,ru}`, `goal {en,ru}`, `deliverables {en: [...], ru: [...]}`, `project {en, ru}`, `prerequisites [id]`.

- A deliverable is `{kind, title, note, resources}`; `kind` is one of `learn | build | read | ship | watch`; `resources` is a list of `[label, url]` pairs. 192 deliverables and 207 resource pairs per locale; 3 per course in 56 courses, 4 in 6. Deliverable count, `kind` and resource URLs match between en and ru in every course. 16 English `note` strings use backticks as inline-code marks.
- `project` is `{en: null, ru: null}` in 57 courses. Five courses have `project.en = {deliverables: [string]}` (w11, w24, w36, w39, w53); only w53 also has `project.ru`.

**`quiz.{en,ru}.json`**: a JSON array. All 124 files have exactly 10 items, always in the order 6 multiple choice then 4 output prediction.

- Multiple choice: array `[question, [4 options], correctIndex, explanation]`; always exactly 4 options (744 items); correct positions are spread 144 / 204 / 240 / 156 over indices 0–3.
- Output prediction: object `{t: "out", code, answers, expl}`; `answers` has 1 string in 486 items and 2 in 10 (the second is the same output with different whitespace, e.g. `[4, 5]` and `[4,5]`); 170 of 248 English first answers are multi-line; code is at most 12 lines.
- en/ru parity: `code` and `answers` are byte-identical in 248 of 248 items; `correctIndex` and option count match in 372 of 372.

**`practice.{en,ru}.json`**: array of exactly 4 objects `{title, task, starter, checks}` in all 124 files; `starter` is byte-identical between en and ru in 248 of 248 tasks. `task` and `checks` are plain text that sometimes contains literal `<…>` (for example `<br>`, `<absent>`), so they must be rendered as text, never as HTML.

**`screens.en.json`** (Course 1 only): array of 11 screens `{title, concept, example, exercise}`.

- Screens 1 and 11 have `example: null` and `exercise: null` (introduction and guided-project brief).
- Screens 2–10: `example {code, explain[], output}` and `exercise {instructions[], starter, solution, checks}`.
- **No exercise has a `tests` field** (0 of 9). SPEC section 6 and the README both require it.
- **`example.output` is a string in 3 of 9 examples and `null` in 6.** Read by eye, at least 3 of the 6 cannot run standalone: screen 6 is deliberately buggy, screen 7 imports a `pipeline` module that does not exist, screen 10 uses an undefined database and functions. Screen 5 uses `itertools.batched` (Python 3.12+).
- `concept` word counts under OD-1: 64–200, so all 11 pass. Tags used in `concept`: `p, code, em, strong, ol, li`. `explain` and `instructions` contain `<code>` and `<em>`; `checks` is plain text.

**`lesson.{en,ru}.html`**: an HTML fragment starting with `<div class="lesson-nav">`. Tags used (all 124 files): `a, blockquote, code, div, em, h3, h4, li, ol, p, pre, strong, sub, sup, table, td, th, tr, ul`. Attributes: `href, target="_blank", rel="noopener", id, class` (`lesson-nav`, `num`). No `script`, `style`, `iframe`, `img`, `svg`, inline `style` attribute or `on*` handler was found. The tag multiset is identical between en and ru in 62 of 62 courses, and all 512 `<pre><code>` blocks are identical between en and ru once `#` comments are ignored.

### 2.3 Snippets and what can run in Pyodide

248 unique output-prediction snippets (en and ru are identical, so each needs to run once):

| Imports                                                  | Count | Courses                                                       | Expected in Pyodide                                                                         |
| -------------------------------------------------------- | ----- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Standard library only                                    | 206   | all                                                           | Should run; 6 need attention (next rows)                                                    |
| – `asyncio.run(...)`                                     | 3     | w02                                                           | To be confirmed by the implementer: I am not sure `asyncio.run` works in Pyodide under Node |
| – `concurrent.futures.ThreadPoolExecutor` + `time.sleep` | 1     | w02                                                           | Probably fails: I believe Pyodide cannot start threads; to be confirmed                     |
| – `sqlite3`                                              | 2     | w13, w60                                                      | Should run; I believe `sqlite3` is a separately loaded Pyodide package; to be confirmed     |
| `numpy`                                                  | 12    | w15, w16, w45, w51, w52                                       | Should run after loading the numpy package                                                  |
| `torch`                                                  | 28    | w04–w06, w08, w16, w19–w21, w24, w41, w44, w49, w51, w55, w57 | **Cannot run** (SPEC section 3)                                                             |
| `jax`                                                    | 2     | w52                                                           | I believe jax is not available in Pyodide; to be confirmed                                  |

So at least 30 and possibly 34 of 248 snippets cannot be verified with Pyodide. Practice starters also import `torch` (29 tasks) and `numpy` (16), but practice has no solution or tests, so nothing there is executable.

### 2.4 URLs

328 unique external URLs on 97 hosts (318 appear in lesson HTML, 192 in `course.json` resources, 1 in a practice file). Largest hosts: arxiv.org 92, github.com 30, huggingface.co 30, pytorch.org 27, docs.python.org 12. Three are `http://` (infolab.stanford.edu, incompleteideas.net, joschu.net). Two hosts are pages that may answer bots unreliably (youtube.com, levels.fyi). None were requested, so I do not know how many are alive.

### 2.5 Spec versus package (each becomes an open question in section 14)

| #   | SPEC says                                                                 | Package has                                                                |
| --- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| a   | Course id `w01-python-unattended`                                         | `w01-python-that-runs-unattended`                                          |
| b   | `tracks/frontier.yaml`, `tracks/ai-engineer.yaml`, test-out rules         | `tracks/frontier.json` only, no test-out rules                             |
| c   | `screens.ru.json`; "Course 1 renders in both locales"                     | English screens only                                                       |
| d   | Every exercise has `tests`                                                | No exercise has `tests`                                                    |
| e   | "The example must run", "expected output shown"                           | 6 of 9 examples have `output: null`; some cannot run alone                 |
| f   | "All 62 courses pass the validator", which runs examples and tests        | 61 courses have no screens                                                 |
| g   | Every snippet runs with Pyodide                                           | 28 torch and 2 jax snippets cannot; 4 more are doubtful                    |
| h   | `course.json`: id, title, goal, hours, phase, prerequisites, deliverables | Also `week` and `project`; text fields are keyed by locale inside one file |
| i   | Compile to `public/content/<locale>/`                                     | See security finding in section 9                                          |

## 3. Proposed files and folders

```
content/schemas/                 course, screens, quiz, practice, track .schema.json (source of truth for shapes)
content/validation/native-only.json   reviewed list of snippets that cannot run in Pyodide (section 5.4)
content/validation/hosts.json    reviewed list of hosts known to be free (section 5.5)
src/content/                     pure, shared, unit-tested logic (no fs, no network)
  types.ts                       source and compiled types (section 4)
  words.ts                       OD-1 word counter
  html.ts                        tag/attribute allowlist check and sanitiser wrapper
  quiz.ts                        tuple -> object normalisation, answer comparison
  parity.ts                      cross-locale byte-identity rules
  py-harness.ts                  the Python harness source as a string (reused by Phase 2 in the browser)
src/server/content.ts            server-only loader with locale fallback (under the 85% coverage gate)
scripts/content/
  validate.ts  build.ts  check-urls.ts     CLI entry points, run with tsx
  discover.ts  report.ts                   file discovery, finding collection and output
  pyodide-pool.ts  pyodide-worker.ts       worker_threads pool with per-snippet timeout
src/app/[locale]/courses/[courseId]/page.tsx
src/app/[locale]/courses/[courseId]/lessons/[n]/page.tsx
src/app/[locale]/not-found.tsx
src/components/content/          content-html.tsx, code-block.tsx, lesson-panes.tsx, lesson-nav.tsx, fallback-notice.tsx
tests/fixtures/content/          one small valid course and broken variants (never real content)
e2e/course.spec.ts
.content/                        build output, git-ignored (section 14, question 8)
.github/workflows/ci.yml         new `content` job; .github/workflows/content-links.yml (scheduled)
docs/decisions/0005-compiled-content.md (planned as 0005-content-build-and-rendering.md), 0006-content-validation-runtime.md (renumbered: 0003 and 0004 were taken by owner decisions)
```

Changed: `package.json` (scripts and dev dependencies), `.gitignore`, `.prettierignore`, `eslint.config.mjs` (ignore `.content/`, restrict `dangerouslySetInnerHTML`), `messages/{en,ru,uz}.json`, `next.config.ts` (only if output-file tracing is needed), `CLAUDE.md` commands table (owner edits or approves), `docs/content-spec.md` (schema sections only).

New dev dependencies, versions to be pinned by the implementer after checking the registry: `pyodide`, `ajv` (8.x, with the draft 2020-12 build; 8.20.0 is already in the lockfile transitively), `sanitize-html` with its types, `server-only`. No runtime dependency is added to the app: sanitising happens at build time.

## 4. Types and schemas

JSON Schemas (draft 2020-12, `additionalProperties: false` everywhere) live in `content/schemas/` and are what the content team reads. TypeScript types in `src/content/types.ts` are written by hand to match; a unit test validates the fixtures and all real Course 1 files against both.

### 4.1 Source types (what is on disk)

```ts
type Locale = "en" | "ru" | "uz";
type Localized<T> = { en: T } & Partial<Record<"ru" | "uz", T>>;

type DeliverableKind = "learn" | "build" | "read" | "ship" | "watch";
type Deliverable = {
  kind: DeliverableKind;
  title: string;
  note: string;
  resources: [label: string, url: string][];
};
type CourseSource = {
  id: string; // ^w\d{2}-[a-z0-9-]+$ and equal to the folder name
  week: number;
  hours: number; // `phase` removed, `home_track`/`home_track_phase` added (decision 0004)
  title: Localized<string>;
  goal: Localized<string>;
  deliverables: Localized<Deliverable[]>;
  project: Localized<{ deliverables: string[] } | null>;
  prerequisites: string[];
};

type ScreenSource = {
  title: string;
  concept: string; // HTML, allowlisted
  example: { code: string; explain: string[]; output: string | null } | null;
  exercise: {
    instructions: string[];
    starter: string;
    solution: string;
    tests?: string; // required by rule S3 below
    checks: string;
    runtime?: "pyodide" | "torch"; // proposed, default "pyodide" (Prompt 4 uses `runtime: 'torch'`)
  } | null;
};

type QuizMcSource = [
  question: string,
  options: [string, string, string, string],
  correctIndex: 0 | 1 | 2 | 3,
  explanation: string,
];
type QuizOutSource = { t: "out"; code: string; answers: [string, ...string[]]; expl: string };
type QuizSource = (QuizMcSource | QuizOutSource)[]; // exactly 10: 6 + 4

type PracticeSource = { title: string; task: string; starter: string; checks: string }[];
type TrackSource = {
  id: string;
  name: string;
  visibility: "public" | "internal";
  phases: { id: string; name: string; blurb: string; courses: string[] }[]; // decision 0004
};
```

### 4.2 Proposed `quiz.schema.json` (derived from the files; reconcile with the updated SPEC section 6, OD-2)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "array",
  "minItems": 10,
  "maxItems": 10,
  "items": { "oneOf": [{ "$ref": "#/$defs/mc" }, { "$ref": "#/$defs/out" }] },
  "$defs": {
    "mc": {
      "type": "array",
      "minItems": 4,
      "maxItems": 4,
      "prefixItems": [
        { "type": "string", "minLength": 1 },
        {
          "type": "array",
          "minItems": 4,
          "maxItems": 4,
          "uniqueItems": true,
          "items": { "type": "string", "minLength": 1 }
        },
        { "type": "integer", "minimum": 0, "maximum": 3 },
        { "type": "string", "minLength": 1 }
      ]
    },
    "out": {
      "type": "object",
      "additionalProperties": false,
      "required": ["t", "code", "answers", "expl"],
      "properties": {
        "t": { "const": "out" },
        "code": { "type": "string", "minLength": 1 },
        "answers": {
          "type": "array",
          "minItems": 1,
          "uniqueItems": true,
          "items": { "type": "string", "minLength": 1 }
        },
        "expl": { "type": "string", "minLength": 1 }
      }
    }
  }
}
```

The 6 + 4 split cannot be expressed cleanly in JSON Schema and is a validator rule (Q2). Assumptions I made that the owner's text may contradict: exactly 4 options; the tuple form stays as the source format; no item ids; no fixed item order.

### 4.3 Compiled types (what the app reads)

The build resolves locale and normalises shapes so pages never deal with tuples or locale maps. Every compiled file carries `sourceLocale`, the locale the text really is in.

```ts
type Compiled<T> = T & { locale: Locale; sourceLocale: Locale };
type CompiledCourse = Compiled<{
  id: string;
  week: number;
  hours: number;
  // Phases belong to tracks (decision 0004). A compiled course has no phase of its own:
  // the compiled track file carries phases with their course ids, and a page that shows
  // a phase label looks it up there for the track being viewed.
  title: string;
  goal: string;
  deliverables: Deliverable[];
  project: { deliverables: string[] } | null;
  prerequisites: string[];
  lessons: { n: number; title: string; hasExercise: boolean }[]; // empty when the course has no screens
  has: { screens: boolean; quiz: boolean; practice: boolean; reference: boolean };
}>;
type CompiledScreen = {
  // learner-facing: no solution, no checks
  n: number;
  title: string;
  conceptHtml: string;
  example: { code: string; explainHtml: string[]; output: string | null } | null;
  exercise: {
    instructionsHtml: string[];
    starter: string;
    tests: string;
    runtime: "pyodide" | "torch";
  } | null;
};
type CompiledScreenAnswers = { n: number; solution: string; checks: string }; // separate file, server only (Phase 4 tutor)
type CompiledQuizItem =
  | { kind: "mc"; question: string; options: string[]; correctIndex: number; explanation: string }
  | { kind: "output"; code: string; answers: string[]; explanation: string };
```

Loader API in `src/server/content.ts` (imports `server-only`; the only module that reads `.content/`):
`listCourses(locale)`, `getCourse(locale, id)`, `getScreens(locale, id)`, `getScreen(locale, id, n)`; each returns `null` for an unknown id or lesson number. `getQuiz`, `getPractice`, `getReferenceHtml` are added by the phase that renders them.

## 5. `pnpm content:validate`

One command, no flags needed in CI: `tsx scripts/content/validate.ts`. Options: `--course <id>` (one course), `--no-exec` (skip Pyodide, used by `content:build`), `--json` (machine-readable report). It collects every finding, prints them grouped by course as `course · file · location · rule id · message`, prints the counts in section 5.4, and exits 1 if there is any **error**. Warnings never fail the run; they are printed and counted so CI logs show them.

### 5.1 Structure rules (fast, offline)

| Id  | Rule                                                                                                                                                                                                                                | How                                                                                                             | Level                                             |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| F1  | Every `.json` parses, UTF-8, no BOM; no key repeated in an object (amended 2026-11-18, decision 0004)                                                                                                                               | `JSON.parse` with file and position in the message                                                              | error                                             |
| F2  | Every file matches its schema                                                                                                                                                                                                       | Ajv against `content/schemas/*`                                                                                 | error                                             |
| F3  | Required files exist: `course.json`, and for `en`: quiz, practice, lesson                                                                                                                                                           | discovery                                                                                                       | error                                             |
| F4  | `screens.en.json` missing                                                                                                                                                                                                           | discovery                                                                                                       | warning ("lessons pending"); see question 6       |
| F5  | A `ru` or `uz` file exists without its `en` file; unknown file name in a course folder                                                                                                                                              | discovery                                                                                                       | error                                             |
| F6  | `ru` file missing where `en` exists; `uz` file missing                                                                                                                                                                              | discovery                                                                                                       | warning for ru, info (counted only) for uz        |
| C1  | `course.json.id` equals folder name; ids unique; `phase` exists in the track; every prerequisite exists and comes earlier in the track Amended 2026-11-18 (decision 0004): phases belong to tracks, so C1 no longer checks `phase`. | cross-file                                                                                                      | error                                             |
| C2  | Track lists only existing courses, no duplicates; every course is in at least one track Amended 2026-11-18 (decision 0004): a course at most once per track, across its phases.                                                     | cross-file                                                                                                      | error                                             |
| C3  | Deliverable count, `kind` and resource URLs equal across locales; `project.en` set but `project.ru` null (4 courses today)                                                                                                          | compare                                                                                                         | error for the first, warning for the second       |
| Q1  | Exactly 10 quiz items                                                                                                                                                                                                               | count (also in schema)                                                                                          | error                                             |
| Q2  | Exactly 6 multiple choice and 4 output prediction                                                                                                                                                                                   | count                                                                                                           | error                                             |
| Q3  | Output `code` and `answers` byte-identical to `en`; `correctIndex` and option count equal to `en`                                                                                                                                   | compare                                                                                                         | error                                             |
| Q4  | Every alternative in `answers` equals `answers[0]` once all whitespace is removed                                                                                                                                                   | compare                                                                                                         | warning                                           |
| Q5  | At least three different correct positions across the 6 multiple-choice items (added from the updated SPEC section 6, 2026-11-18)                                                                                                   | count distinct `correctIndex`                                                                                   | error                                             |
| Q6  | Output-prediction `code` has at most 12 lines (added from the updated SPEC section 6, 2026-11-18)                                                                                                                                   | count lines                                                                                                     | error                                             |
| P1  | Practice task count equals `en`; `starter` equal to `en` after stripping `#` comments                                                                                                                                               | compare                                                                                                         | error                                             |
| S1  | `concept` over 250 visible words (OD-1). Owner 2026-11-19: at most 250 (250 passes, 251 fails)                                                                                                                                      | `words.ts`: strip tags, decode entities, split on Unicode whitespace, count tokens containing a letter or digit | error                                             |
| S2  | Translated screens: same number of screens; `example.code`, `example.output`, `starter`, `solution`, `tests` equal to `en` (comments excepted for code)                                                                             | compare                                                                                                         | error                                             |
| S3  | An exercise without `tests`                                                                                                                                                                                                         | presence                                                                                                        | error (see item C1 and question 4)                |
| S4  | `example` and `exercise` are both set or both null                                                                                                                                                                                  | presence                                                                                                        | warning                                           |
| H3  | Added 2026-11-19 (owner): in a screen's `concept`, `explain` and `instructions`, a `<` that starts no tag must be written `&lt;`                                                                                                    | tokenizer (`src/content/html-scan.ts`)                                                                          | error                                             |
| H1  | HTML fields (`concept`, `explain[]`, `instructions[]`, `lesson.*.html`) use only allowlisted tags and attributes (section 8.3); links are `https:`, `http:` or `#fragment`                                                          | parse with the sanitiser's parser and compare input to output                                                   | error                                             |
| H2  | `lesson.<loc>.html` has the same tag counts as `en`; `<pre>` blocks equal to `en` after stripping `#` comments; no backtick, `${`, U+FFFD                                                                                           | compare                                                                                                         | error                                             |
| U1  | Every URL parses, is absolute and has no credentials                                                                                                                                                                                | `new URL`                                                                                                       | error                                             |
| U2  | `http://` URL. Amended 2026-11-19 (owner): plain http is an **error** unless the host is listed in `http_exceptions` in `content/validation/hosts.json`; an exception is counted as info                                            | scheme                                                                                                          | error; info for a listed exception                |
| U3  | Host is not in `content/validation/hosts.json`. Amended 2026-11-19 (owner): `hosts.json` is `hosts` (host → `kind`, `note`) plus `http_exceptions` (host → reason)                                                                  | lookup                                                                                                          | error ("new host: confirm it is free and add it") |
| U4  | (Added in phase 2, item LK1.) The last link check (`.content/link-status.json`, at most 14 days old) found the link dead                                                                                                            | lookup                                                                                                          | warning                                           |

Not machine-checkable and deliberately left to the pedagogy-reviewer agent: "exactly one new concept", "every exercise reuses something from the previous screen", "each instruction is a single action", "the course ends in something public".

### 5.2 Execution rules (Pyodide in Node)

| Id  | Rule                                                                                                             | Level                                        |
| --- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| X1  | Output-prediction snippet: stdout, minus one trailing newline, equals `answers[0]` exactly; no exception         | error                                        |
| X2  | Example with `output` set: stdout equals `output` exactly                                                        | error                                        |
| X3  | Example with `output: null`: the code compiles (`compile(code, …, "exec")`); it is not run                       | error if it does not compile; see question 5 |
| X4  | `solution` runs without an exception, then `tests` run in the same namespace without an exception                | error                                        |
| X5  | `starter` compiles                                                                                               | error                                        |
| X6  | `tests` run against `starter` and pass (the tests check nothing)                                                 | warning                                      |
| X7  | Snippet exceeds 10 seconds                                                                                       | error                                        |
| X8  | Snippet needs a package Pyodide does not have and is not listed in `native-only.json`; or is listed but does run | error                                        |
| X9  | Snippet imports `js`, `pyodide` or `pyodide_js`                                                                  | error (section 9)                            |
| X10 | An `assert` in an exercise's `tests` that is not top-level, or `tests` that do not parse (phase 2, VA1)          | error; parsed only, also under `--no-exec`   |

### 5.3 How snippets run

- The `pyodide` npm package, loaded inside `worker_threads` workers (pool of up to 4). `runPython` is synchronous, so a timeout is only enforceable by terminating the worker from the main thread; a terminated or crashed worker is replaced and the snippet reported.
- Each snippet runs through one small Python harness (`src/content/py-harness.ts`): fresh globals dict, `contextlib.redirect_stdout` into `io.StringIO`, `exec(compile(code, name, "exec"), g)`, return stdout and the formatted exception. Capturing in Python avoids depending on how the JS stdout callback batches lines. The harness registers the source in `linecache` so `inspect.getsource` works in tests (the SPEC's own example test uses it).
- Phase 2 must run the same harness in the browser, which is why it lives in `src/content/` and not in `scripts/`.
- Imports are found with Python's `ast` inside Pyodide; packages are loaded with the package loader before the snippet runs. Exact API names, the Pyodide version and its Python version (Course 1 needs 3.12+ for `itertools.batched`) are to be confirmed by the implementer in item 4 from the installed package's types and docs.
- en and ru snippets are identical (rule Q3), so each unique snippet is hashed and executed once: 248 runs, not 496.
- Packages such as numpy are downloaded on first use. CI caches them with `actions/cache`, keyed on the Pyodide version. Whether the package supports a local cache directory option in Node is to be confirmed; if it does not, item 4 vendors the two or three needed wheels into the cache step.

### 5.4 Torch and other snippets Pyodide cannot run

`content/validation/native-only.json` lists each such snippet by course, file, item index and SHA-256 of its code, with a reason (`torch`, `jax`, `threads`, …). Listed snippets are compiled only (syntax) and reported as **"not executed"**, never as passed. The run summary always prints, for example, `executed 214 · not executed (native-only) 34 · failed 0`. A snippet that needs an unavailable package and is not on the list is an error; a listed snippet whose code changed (hash mismatch) is an error until the list is updated in the same reviewed PR. This keeps the unverified set explicit, small and unable to grow silently. For exercises, the equivalent marker is `runtime: "torch"`; their solution and tests are compiled only until the Phase 4 runner exists.

This is weaker than SPEC section 6 ("all 248 … executed and verified") for about 30 snippets. Closing the gap needs a real CPython with CPU torch and jax in CI; see question 7.

### 5.5 URLs without a flaky CI

Two separate things, because "free" cannot be measured and "alive" needs the network:

- **In `content:validate`, on every PR, offline:** U1–U3. `hosts.json` is seeded from the 97 hosts in the package (the README states all linked resources are free) and reviewed once by the owner or the link-checker agent. A new host fails the PR until a human adds it. This is the enforceable form of "non-free URL".
- **`pnpm content:check-urls`, online:** HEAD then GET fallback, 10-second timeout, 2 retries with backoff, at most 2 concurrent requests per host and 8 overall, a descriptive generic User-Agent. Classification: 2xx or 3xx ending in 2xx = alive; 404, 410 or DNS failure after retries = **dead (error)**; 401, 403, 429, 5xx, timeout = **unverified (warning)**, because many sites refuse bots. It cannot detect soft 404s (a removed video that still returns 200).
- (Amended 2026-11-21, as built in pull request #33.) The implementer's reading of refinement 9, for the owner to confirm: "CI" is the set of checks a pull request must pass, and none of them requests an external URL. `pnpm content:check-urls` runs in a workflow of its own, `content-links.yml`: every Monday, when `content/**` changes on `main` (after the merge, never on a pull request), and on demand. It opens or updates one issue when a link is dead. So this section, section 10 and item 10, which describe a path-filtered job in `ci.yml` on pull requests, are not what was built. The results are written to `.content/link-status.json` and a rebuild carries the file over. (Amended for phase 2, item LK1.) The validator reads it (rule U4, warning): a link it marks dead is a warning, never an error; pull-request CI gets it from the Actions cache, which only the weekly workflow on `main` writes.
- **When it runs:** as a CI job only on PRs that change `content/**` (path filter), and weekly on a schedule (`content-links.yml`), where a dead link fails the scheduled run so the owner is notified. Code-only PRs never touch the network. See question 12.

### 5.6 Expected runtime (estimates, not measured)

Structure rules: a few seconds. Execution: I expect 1–3 minutes on a CI runner with a warm package cache (interpreter start per worker, about 220 short snippets). URL check: 1–4 minutes, dominated by 92 arxiv.org links at 2 at a time. Item 4 measures the real numbers and records them in decision 0006; if execution exceeds 5 minutes the pool size is revisited before anything else.

## 6. `pnpm content:build`

`tsx scripts/content/build.ts`: runs the structure rules (`--no-exec`; errors abort the build), then writes:

```
.content/manifest.json                       course ids in track order, per-course `has` flags and source locales, content hash
.content/<locale>/tracks/frontier.json
.content/<locale>/courses/<id>/course.json   CompiledCourse
.content/<locale>/courses/<id>/screens.json  CompiledScreen[]            (only when screens exist)
.content/<locale>/courses/<id>/answers.json  CompiledScreenAnswers[]     (server only)
.content/<locale>/courses/<id>/quiz.json  practice.json  reference.html
```

- Output is deterministic (sorted keys, no timestamps), so a rebuild with unchanged content produces identical bytes; a unit test asserts this on the fixture.
- HTML fields are sanitised here, once (section 8.3). Plain-text fields are copied untouched.
- All three locale folders are always written; a missing translation is resolved at build time by the fallback in section 7, so the app never searches for files.
- Wiring: `"build": "pnpm content:build && next build"`, and `predev` runs `content:build`, so `pnpm dev`, the Playwright web server and Vercel all get content without extra steps. Pyodide is not part of `content:build`; the full validator is the CI gate that blocks a merge, which is how "content cannot be published unless the validator passes" is enforced.
- Output location: SPEC says `public/content/<locale>/`. I propose `.content/` (not served) for the reason in section 9; this is question 8. If the app is deployed with server-rendered pages, `.content/` must be included in the server bundle; the Next.js option for that (`outputFileTracingIncludes`) is to be confirmed against Next 15.5 by the implementer.

## 7. i18n and fallback

- UI strings: new `courses.*` and `lesson.*` keys in `messages/{en,ru,uz}.json` (Uzbek as drafts, per CLAUDE.md rule 5); `tests/messages.test.ts` already enforces parity.
- Content fallback chain (OD-3): requested locale, then `en`. It applies per file (screens, quiz, practice, reference) and per field inside `course.json` (title, goal, deliverables, project).
- Consequences today: `/uz/...` shows English content everywhere with Uzbek chrome; `/ru/courses/w01-…` shows the Russian title, goal and deliverables, but **the 11 lessons in English**, because `screens.ru.json` does not exist (question 3).
- When `sourceLocale` differs from the page locale, the content container gets `lang="<sourceLocale>"` (screen readers, hyphenation) and a one-line localised notice appears above it ("This lesson is not translated yet; it is shown in English"). It is inline text, not a modal or a dismissable banner.
- "Validated `.uz` file" in Phase 1 means: the file exists and the build's rules passed (schema, parity with `en`). Whether a native-speaker review flag is also required is question 13.
- Track `name` and phase `name`/`blurb` exist only in English and are shown as is with `lang="en"`; they are not shown on Phase 1 pages except the phase label on the course page.

## 8. Routes and rendering

### 8.1 Routes

| Route                                      | Content                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/[locale]/courses/[courseId]`             | Header: phase label, course number, title, goal, hours. Static progress bar at 0 (no state yet). Then three ordered sections, each a list of steps with an empty check circle: **Lessons** (links to each lesson; if the course has no screens, the "lessons are being prepared" line), **Project** (the deliverables checklist read-only: kind, title, note, resource links; plus `project.deliverables` when present), **Quiz** (one step: "10 questions, pass mark 7", not a link until Phase 2) |
| `/[locale]/courses/[courseId]/lessons/[n]` | `n` is 1-based. Two-pane lesson, section 8.2                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/[locale]/not-found` behaviour            | Unknown course, `n` not an integer in 1..count, or a course without screens: `notFound()` with a localised message and one link back (to the course page when the course exists, else home)                                                                                                                                                                                                                                                                                                         |

Both pages are server components; nothing is fetched from the client and no new client component is needed (navigation is plain links). Deliverable `note`, practice and quiz text are rendered as text. The 16 notes with backticks show the backticks literally in Phase 1 (question 15).

Access: I propose that both routes require sign-in, like the existing home page (question 9). The pages read no learner rows, so no repository is involved.

### 8.2 Lesson layout

- **Desktop (wide viewport):** two columns, about 46% / 54% as in the reference app (`content/reference/frontier-track.html`, `.panes`). Left: course title (small), lesson title (`h1`), concept, the worked example (code block, one bullet per `explain` entry, "Expected output" block when `output` is set), then the numbered instructions. Right: the starter code in a read-only code block under a "Starter code" label. No editor, no Run button, no console in Phase 1: a control that does nothing is worse than none.
- **Screens without an exercise** (1 and 11 in Course 1): one centred column, no empty right pane.
- **Phone portrait:** one column in the order explanation, example, instructions, starter code. Code blocks scroll horizontally inside themselves; the page never does. Text is 16px minimum.
- **Bottom bar** (sticky, safe-area padding): Previous, position, Next. Next is the only primary button; on the last lesson it reads "Back to course" and links to the course page; Previous is hidden on lesson 1. Position is a row of dots on desktop (each a link with an accessible name "Lesson 3: title", current one marked `aria-current`). Eleven dots at 44px do not fit a 412px phone, so on a phone the dots are replaced by "3 / 11" text. This and the breakpoint are for the designer to confirm (question 14).
- All links and buttons are at least 44px tall; headings are in order (`h1` lesson title, `h2` for Example / Your task / Starter code); the page title is "lesson title · course title".

### 8.3 HTML sanitisation

Content HTML is first-party and reviewed in PRs, but it is produced by writer and translator agents, so it is treated as untrusted input.

- (Amended 2026-11-19, as built in `src/content/html-rules.ts`: screen text may also contain `a`, since owner decision 0008 applies the link rule to screen text; `a` may carry `target="_blank"` and `rel` with `noopener`/`noreferrer` besides `href`, because the 850 real lesson links do. The build-time sanitiser still forces both.)
- One allowlist, defined once in `src/content/html.ts`: tags `p, code, em, strong, ol, ul, li, pre, h3, h4, a, div, blockquote, table, tr, th, td, sub, sup`; attributes `href` on `a`; `id` on `h3`, `h4`; `class` on `div` and `td/th` limited to the values `lesson-nav` and `num`. `concept`, `explain` and `instructions` use the narrower set `p, code, em, strong, ol, ul, li`.
- The validator (H1) **fails** on anything outside the allowlist instead of silently stripping it, so content is never altered without the author knowing.
- The build then runs `sanitize-html` (as built: `src/content/sanitize.ts`, decision 0009) with the same allowlist as a second layer, forces `target="_blank" rel="noopener noreferrer"` on external links and drops any other `target`/`rel`.
- The app renders sanitised HTML through exactly one component, `ContentHtml`, which is the only place `dangerouslySetInnerHTML` is allowed (ESLint `react/no-danger` as an error elsewhere; the plugin is already installed through `eslint-config-next`, rule wiring to be confirmed). `ContentHtml` only accepts a branded `SanitizedHtml` type that the loader produces, so raw strings cannot reach it by accident.
- Code (`example.code`, `starter`, quiz `code`) is always rendered as text inside `<pre><code>`; no syntax highlighting in Phase 1.

## 9. Security considerations

1. **`public/content/` would publish everything.** Files under `public/` are served to anyone without sign-in. Compiled content includes exercise solutions, quiz answers and explanations, all 62 courses that Phase 3 puts behind the free-tier gate, and a track marked `visibility: internal` (SPEC section 10 says it must never appear publicly). Once Phase 3 adds the gate, anyone could bypass it by requesting the JSON. Proposal: build into `.content/`, read only by `src/server/content.ts`. Hidden tests still have to reach the browser in Phase 2 (they run there), but solutions and quiz answers do not.
2. **Solutions never reach the browser in Phase 1.** `CompiledScreen` has no `solution` or `checks`; they are in a separate file that Phase 1 pages never load. A Playwright test asserts that the lesson page HTML does not contain the solution text.
3. **Running content code in CI.** Pyodide is not a security sandbox when hosted in Node: I believe Python code there can reach the host JavaScript environment through the `js` module (to be confirmed). Mitigations: the `content` CI job has no secrets and keeps `permissions: contents: read`; rule X9 rejects snippets that import `js`, `pyodide` or `pyodide_js`; workers get a 10-second limit; the job does nothing after validation that could publish or deploy.
4. **XSS**: section 8.3.
5. **URL checker**: it only requests URLs that already passed U1–U3 (absolute http/https, approved host), follows at most 5 redirects, sends no cookies or credentials, and never writes response bodies to disk. It runs only in CI and on a developer's machine, never in the app.
6. **Path handling**: `courseId` from the URL is matched against the manifest's id list before any file path is built; it is never concatenated into a path directly.
7. A security agent audit is scheduled before Phase 2 merges (SPEC section 14); items 1–4 above should be on its list.

## 10. CI changes

- New job `content` in `ci.yml`, on every PR and on `main`: install, restore the Pyodide package cache, `pnpm content:validate`, `pnpm content:build`. It becomes a required check (CLAUDE.md gate list).
- New job `content-links` in `ci.yml` with a path filter on `content/**`: `pnpm content:check-urls`.
- New workflow `content-links.yml`: weekly schedule plus manual trigger, same command.
- `e2e` job: no change to the steps; `pnpm build` now builds content first.
- Lighthouse stays on the sign-in page (decision 0001 moves it to the lesson page in Phase 2). If the owner makes course pages public (question 9), the lesson URL is added to `lighthouserc.json` in item 8.
- Coverage: `src/server/content.ts` falls under the existing 85% gate. `src/content/**` is added to the coverage `include` with the same thresholds so validator logic cannot go untested (an addition, not a relaxation).

## 11. Tests

**Unit (Vitest), written before the logic:**

- `words.ts`: tags stripped, entities decoded, inline `<code>` counted, punctuation-only tokens not counted, Cyrillic text, boundary at 249 / 250 / 251.
- Schemas: every fixture passes; one negative fixture per rule (9 quiz items, 5 + 5 split, 3 options, `correctIndex` 4, unknown key, missing `tests`, bad course id).
- `quiz.ts`: tuple to object; answer-alternative whitespace rule.
- `parity.ts`: changed code, changed answer, comment-only change allowed, different screen count.
- `html.ts`: `<script>`, `onclick`, `javascript:` href, `style` attribute, unknown class all rejected by H1 and removed by the sanitiser; allowed markup survives with nothing a reader can see changed (amended 2026-11-20, decision 0009: the library re-serialises, so the bytes differ in `rel`, `&gt;`, `&amp;` and character references); external links get `rel` and `target`.
- Build: deterministic output; fallback resolution for ru and uz; `answers.json` separated from `screens.json`.
- `src/server/content.ts`: unknown id, lesson out of range, fallback metadata, path-traversal-shaped ids return `null`.
- Pyodide harness (runs real Pyodide, in the `content` job's test step so the ordinary unit job stays fast): stdout captured exactly, exception reported, timeout kills an infinite loop, `inspect.getsource` works, `tests` failing against a wrong solution is reported, native-only listing and hash mismatch.
- URL checker against a local HTTP server: 200, redirect, 404, 403, timeout, retry then success.
- An integration test runs the validator's structure rules over the real `content/` and expects zero errors.

**Playwright (`e2e/course.spec.ts`, desktop and mobile projects, signed in):**

1. Course page for Course 1 in en, ru, uz: `html[lang]`, title, 11 lesson links, deliverables, quiz step.
2. Walk lesson 1 to 11 with Next, then "Back to course"; Previous from lesson 2; each lesson has its own URL; reload keeps the lesson.
3. Lesson 2 shows concept, example code, expected output, three instructions and starter code; the solution text is absent from the page source.
4. Lessons 1 and 11 render one column.
5. `/ru` and `/uz` lesson pages show the fallback notice and `lang="en"` on the content; `/en` shows neither.
6. Unknown course, lesson 0, lesson 12, lesson `abc`: localised not-found page with a working link back.
7. Friction audit on both pages (extends `e2e/friction.spec.ts`): no dialog on load, no horizontal scroll, every link and button in the bottom bar and the lesson list at least 44px tall.
8. Mobile only: explanation is above the starter code; a long code line does not widen the page.
9. Signed out: redirected to sign-in (only if question 9 is answered "sign-in required").

## 12. Plan items (one PR each, under 400 changed lines)

Definition of done for every item, in addition to its own criteria: unit tests written first and passing; typecheck, lint, format and coverage green; reviewer and qa approved; docs updated where behaviour changed. PostHog or admin metrics do not apply before Phase 6. Items 7 and 8 additionally: en, ru, uz; phone portrait; actionable error pages.

| #   | Item                                                                                                                                                                                       | Acceptance criteria                                                                                                                                                                                                                                                                                                                                                                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | **Content team, not the implementer:** lesson-writer adds `tests` to the 9 Course 1 exercises (from the existing `checks`); owner reviews. Optional: translator produces `screens.ru.json` | Each exercise has plain-assert `tests`; a human has read them. Needed before item 5 can be green. The implementer and the content-validator must not write these                                                                                                                                                                                                                                                |
| 1   | Schemas and types: `content/schemas/*.schema.json`, `src/content/types.ts`, fixtures, schema tests                                                                                         | Quiz schema reconciled with the owner's SPEC section 6 text; all real files of all 62 courses validate except the known missing `tests`; negative fixtures fail with readable messages                                                                                                                                                                                                                          |
| 2   | Validator CLI and structure rules F, C, Q, P (discovery, reporter, `pnpm content:validate --no-exec`)                                                                                      | Running it on the real content reports zero errors for these rules and the expected warnings (61 × F4, 4 × C3); exit codes correct; findings name course, file and item                                                                                                                                                                                                                                         |
| 3   | Text rules: S1 word count (OD-1), S2, H1, H2, U1–U3, `hosts.json` seeded                                                                                                                   | Real content: zero errors; the three `http://` URLs are listed http exceptions (amended 2026-11-19; originally "appear as warnings"); fixtures prove each rule fails when it should                                                                                                                                                                                                                             |
| 4   | Pyodide pool and harness; rules X1, X7–X9; `native-only.json`                                                                                                                              | Decision 0006 records the Pyodide version, the measured runtime and the confirmed answers to the "to be confirmed" points in 2.3 and 5.3. Every output snippet is either executed and equal to `answers[0]` or listed as native-only; the summary prints the three counts. If any snippet's real output differs from its stored answer, the implementer stops and reports it; nobody edits content to get green |
| 5   | Screen execution: X2–X6, S3, S4                                                                                                                                                            | With C1 merged: Course 1 passes with zero errors. Without C1: the validator reports exactly 9 × S3 and the item waits                                                                                                                                                                                                                                                                                           |
| 6   | `content:build`, sanitiser, manifest, `src/server/content.ts`, build and predev wiring, ignore files                                                                                       | Deterministic output; fallback verified for ru and uz; no `solution` in `screens.json`; loader coverage at or above 85%                                                                                                                                                                                                                                                                                         |
| 7   | CI: `content` job, package cache, coverage include for `src/content`                                                                                                                       | Job green on the PR; a deliberately broken fixture branch shows it red (evidence in the PR description)                                                                                                                                                                                                                                                                                                         |
| 8   | Course page, not-found page, message keys                                                                                                                                                  | Playwright 1, 6, 7 (and 9) pass on desktop and mobile in three locales; designer prototype approved first if the owner requires it (question 14)                                                                                                                                                                                                                                                                |
| 9   | Lesson page: panes, code block, `ContentHtml`, bottom bar, fallback notice, ESLint `no-danger`                                                                                             | Playwright 2–8 pass on desktop and mobile                                                                                                                                                                                                                                                                                                                                                                       |
| 10  | `content:check-urls`, path-filtered CI job, weekly workflow                                                                                                                                | Tests against a local server pass; one real run's result attached to the PR; dead links found are reported to the owner and the link-checker agent, not fixed by the implementer                                                                                                                                                                                                                                |
| 11  | Docs: decisions 0005 and 0006, `docs/content-spec.md` schema sections, commands in `CLAUDE.md` and README                                                                                  | Docs match behaviour; `CLAUDE.md` stays under 150 lines                                                                                                                                                                                                                                                                                                                                                         |

Order: C1 can start immediately in parallel. 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9; 10 and 11 any time after 3. Phase 1 is finished when item 7's job is green on `main` with all 62 courses and Course 1 renders in three locales.

## 13. Risks

| Risk                                                                                                                                 | Effect                                                                                                                       | Mitigation                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Stored quiz answers were verified on CPython, not Pyodide; versions differ (repr, float formatting, numpy version)                   | Some of the 218 runnable snippets may not match                                                                              | Item 4 reports each mismatch to the owner; content is fixed by the content team or the snippet is listed with a reason |
| `asyncio.run` and threads in Pyodide                                                                                                 | 4 Course 2 quiz snippets unverifiable; more importantly, Course 2's future lessons may not be runnable in the browser at all | Confirm in item 4 and tell the owner before Course 2 screens are written                                               |
| Tests for "write a test" and "add type hints" exercises (screens 6 and 7) are hard to write well; empty starter tests pass trivially | X6 warnings; weak checking in Phase 2                                                                                        | Content team's job in C1; X6 makes it visible                                                                          |
| Pyodide package download in CI                                                                                                       | Flaky `content` job                                                                                                          | Cache keyed on version; integrity is checked by the loader (to be confirmed)                                           |
| URL checker false alarms (bot blocking, rate limits on arxiv and github)                                                             | Noise, or a blocked content PR                                                                                               | Only 404/410/DNS are errors; per-host concurrency 2; retries                                                           |
| `hosts.json` becomes a rubber stamp                                                                                                  | A paid resource slips in                                                                                                     | The link-checker agent, not the implementer, owns additions; additions are visible in the diff                         |
| 4.8 MB of reference HTML in every build                                                                                              | Slower builds, larger server bundle                                                                                          | Compiled once; loaded per course on demand; not rendered in Phase 1                                                    |
| No `hook` field in screens, but SPEC section 13 wants "the next lesson's title and a one-line hook" in Phase 2                       | Phase 2 blocked on content                                                                                                   | Raised now (question 16) so the screen schema can include it before 600 screens are written                            |
| The updated SPEC section 6 differs from the schema proposed here                                                                     | Rework in item 1                                                                                                             | Item 1 does not start until the text is on disk                                                                        |
| Plan item sizes                                                                                                                      | Items 2, 4 and 6 are the likeliest to exceed 400 lines                                                                       | Split along the rule groups (2a/2b) or pool versus rules (4a/4b) rather than exceed the limit                          |

## 14. Open questions for the owner

Each has my recommended answer. Questions 1–8 block implementation; the rest can be answered during the phase.

1. **Quiz schema (OD-2).** The updated SPEC section 6 was not available to me. _Recommendation:_ put the updated `docs/SPEC.md` on disk, then I reconcile section 4.2 with it before item 1 starts. Until then treat 4.2 as a proposal only.
2. **Course id.** SPEC and Prompt 1 say `w01-python-unattended`; the package says `w01-python-that-runs-unattended`. _Recommendation:_ the package is right; correct SPEC. Note that six ids are visibly truncated at 44 characters (`…-at-scal`, `…-pape`, `…-pipel`, `…-hierarch`, `…-discus`); decide now whether to keep them, because ids become URLs and database keys in Phase 2.
3. **Russian screens for Course 1.** `screens.ru.json` does not exist, so Russian lessons would show in English with a notice. _Recommendation:_ accept the fallback for Phase 1's stop condition and have the translator agent produce `screens.ru.json` in parallel (C1); the same mechanism serves Uzbek.
4. **Missing `tests`.** No exercise has them. _Recommendation:_ a missing `tests` field is an error (not a warning), and the content team adds tests to the 9 exercises as item C1 before item 5 merges. The alternative, a warning until Phase 2, weakens a gate the SPEC names explicitly.
5. **Examples without output.** 6 of 9 examples have `output: null` and at least 3 cannot run on their own. _Recommendation:_ `output` set means "run and compare"; `output: null` means "illustrative, must compile only". If you want every example runnable as SPEC section 3 says, that is a content rewrite of 6 examples and should be decided before the other 600 screens are written.
6. **"All 62 courses pass the validator."** 61 courses have no screens. _Recommendation:_ a missing `screens.en.json` is a warning ("lessons pending"); the course passes on its other files. It becomes an error per course when the content plan says that course's screens are due.
7. **Torch and jax snippets** (30 certain, up to 34). _Recommendation for Phase 1:_ the reviewed `native-only.json` list, reported as "not executed". _Decision needed:_ whether to add a separate CI job later with real CPython, CPU torch and jax to execute them (my suggestion: yes, as part of the Phase 4 torch-runner work, reusing its image).
8. **Build output location.** SPEC says `public/content/<locale>/`; that makes solutions, quiz answers, all paid courses and the internal track downloadable without sign-in. _Recommendation:_ `.content/` read only on the server; update SPEC section 7 and Prompt 1.
9. **Who can see course pages in Phase 1?** _Recommendation:_ signed-in users only, because the only track is `visibility: internal` and the entitlement gate arrives in Phase 3. Making Course 1 public for SEO (SPEC section 15) is then a deliberate later change.
10. **Track format.** JSON in the package, YAML in SPEC; no test-out rules; no `ai-engineer` track; `name` and phase texts are English only. _Recommendation:_ keep JSON (no YAML parser needed), correct SPEC, add test-out rules and localised names when Phase 2 and 3 need them.
11. **250-word boundary.** OD-1 defines what is counted but SPEC says both "under 250" and "over 250". _Recommendation:_ 250 passes, 251 fails. Current maximum is 200.
12. **URL liveness in CI.** _Recommendation:_ offline rules on every PR; live check only on PRs that touch `content/**` plus weekly; only 404/410/DNS failures are errors. If you want the live check on every PR as the SPEC literally says, expect occasional red builds unrelated to the change.
13. **"Free" and "validated Uzbek".** Neither is machine-checkable. _Recommendation:_ "free" = host on the reviewed `hosts.json`; "validated `.uz`" in Phase 1 = file exists and passes the validator, with a native-review flag added in Phase 6 when Uzbek content exists.
14. **Designer gate.** SPEC section 15 says no screen is built before the designer's prototype is approved. _Recommendation:_ the designer agent prototypes the course page and lesson page (including the phone bottom bar and the breakpoint) before items 8 and 9; items 1–7 do not wait for it.
15. **Markup in plain-text fields.** 16 deliverable notes and a few quiz strings use backticks for inline code. _Recommendation:_ show them literally in Phase 1; decide with the content team whether notes become HTML (allowlisted) or stay plain.
16. **Content fields later phases need.** No `hook` (next-lesson line, SPEC section 13) and no `runtime` field exist. _Recommendation:_ add optional `hook` and `runtime` to the screen schema now so writers of courses 2–62 include them.
17. **`project` versus `deliverables`.** The README calls `deliverables` "the guided-project checklist"; `project.deliverables` exists for 5 courses and is missing in Russian for 4 (w11, w24, w36, w39). _Recommendation:_ the course page's Project section shows `deliverables`, plus `project.deliverables` when present; the 4 missing Russian projects go to the translator.
18. **Reference lesson (`lesson.*.html`).** Prompt 1 does not ask for it to be rendered. _Recommendation:_ validate and compile it in Phase 1, render it in Phase 2 (as the reference app does on the course page). It can be added as a small extra item if you want the 61 courses without screens to show something now.
19. **Schema and list locations.** OD-2 names `content/schemas/quiz.schema.json`. _Recommendation:_ put all five schemas there and the two reviewed lists in `content/validation/`, since the content team owns them. Confirm that engineering may add these files under `content/`.
20. **`docs/content-spec.md`** was rebuilt from `LESSON_SPEC.md` and `TRANSLATE_SPEC.md` while this plan was being written (it is no longer the Phase 0 placeholder). _Recommendation:_ item 11 updates only its schema sections (3 and 5) to point at the JSON Schemas; no rewrite is needed.
21. **`content/private/` is empty.** No action in Phase 1; the two progress exports are needed before Phase 6.

**Spec changes needed if the recommendations are accepted** (the owner edits `docs/SPEC.md`; I do not): section 6 folder layout (course id, track JSON, `.uz` files, `week` and `project` fields, optional `hook` and `runtime`), section 7 content row and Prompt 1 (output location, locale-prefixed routes, three locales, stop condition wording for questions 3–7).
