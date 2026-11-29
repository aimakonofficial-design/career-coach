# Content spec

How course content is written and translated. Built from four sources, cited per rule:

- **[LS]** `content/reference/LESSON_SPEC.md`, the writing spec that produced the 62 courses.
- **[TS]** `content/reference/TRANSLATE_SPEC.md`, the English → Russian translation spec.
- **[SPEC n]** `docs/SPEC.md`, section n.
- **[OD]** owner decisions of 2026-11-18, in `docs/decisions/0003-owner-decisions-after-phase-0.md`.

The two reference files stay the originals; this file reorganises them for the platform and
does not add rules of its own. Where the sources leave something open, it is listed under
"Gaps" at the end instead of being filled in.

## 1. What a course consists of

One folder per course under `content/courses/<id>/` [SPEC 6]:

| File                     | What it is                                                                                                                                                       | Written by                           | State in the package today                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------- |
| `course.json`            | id, week, hours, title, goal, deliverables, project, prerequisites, `home_track` and `home_track_phase` (information only; phases are defined in the track file) | content-curriculum-designer          | 62 of 62                                                       |
| `lesson.<locale>.html`   | The long reference lesson                                                                                                                                        | content-lesson-writer, per section 2 | en and ru for all 62                                           |
| `quiz.<locale>.json`     | 10 items                                                                                                                                                         | content-quiz-writer, per section 3   | en and ru for all 62                                           |
| `practice.<locale>.json` | Extra coding tasks                                                                                                                                               | content-lesson-writer, per section 4 | en and ru for all 62                                           |
| `screens.<locale>.json`  | The short two-pane lessons                                                                                                                                       | content-lesson-writer, per section 5 | English only, course 1 only (11 screens); no `tests` field yet |

The landing page's exercise is not part of a course: `content/landing/exercise.<locale>.json`,
section 5.1.

Locales are en, ru and uz [OD]. No Uzbek content file exists yet.

### 1.1 Deliverable ids (`course.json`) [owner decision of 2026-11-23, `docs/decisions/0014` item 6]

Every item of `deliverables` has an `id`, its first field: `{"id": "d01", "kind": "learn", ...}`.
A learner's project checklist is keyed by this id, so a corrected title, a new note or a new
order keeps every learner's ticks and links.

- **Form.** Lowercase letters and digits, words joined by single hyphens, starting with a letter
  (`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`), 2 to 24 characters, with at least one digit (`d01`,
  `setup-2`; never a bare word). The schema states this once (`$defs/deliverableId` in
  `content/schemas/course.schema.json`).
- **Unique within the course**, and at most 40 deliverables per course.
- **Shared by all locales.** Every locale's list holds the same ids in the same order as English,
  and has as many items. A locale without a list (for example `uz` today) is allowed.
- **Never changed once published** (merged to `main`), and **never reused**. The existing 62 courses'
  ids were assigned once, in order (`d01`, `d02`, ...), on 2026-11-24 (pull request #89); new
  ids are chosen by hand, and nothing renumbers them.

What an author may do with a published item:

- **Reorder** items: free. Move the item to the same place in every locale's list.
- **Retitle** an item, or change its note or links: free. The id stays.
- **Change its kind:** allowed. A learner's tick is kept; a link they stored is shown only while
  the kind is `build` or `ship`.
- **Add** an item: give it the next id that is neither used nor retired in that course (after
  `d04`, `d05`; never a retired id), at the same place in every locale's list.
- **Remove** an item: delete it from every locale's list and add its id to the course's
  `retired_deliverable_ids` (`"retired_deliverable_ids": ["d03"]`, top level of `course.json`;
  agreed by the owner on 2026-11-23). A retired id follows the same form, is never also a live
  id, never leaves that list, and is never given to a new item. A learner's tick on it is no
  longer shown and is dropped at their next save.
- **Remove or rename a whole course** (its folder): a published course id is never renamed;
  change its title instead. A deliberate removal is recorded in a list of retired course ids,
  which are never reused (owner, 2026-11-24). To remove a course, in one pull request:
  1. delete its folder `content/courses/<id>/`;
  2. add its id to `content/retired-courses.json` (`{"retired_course_ids": ["w07-old-course"]}`,
     schema `content/schemas/retired-courses.schema.json`);
  3. take it out of every track (`phases` and `assumes`) and every other course's
     `prerequisites`.

  A retired course id never leaves that list, and no course folder may use it again (rule C5);
  a track or prerequisite that still names it is an error that says it is retired. Without the
  entry, CI refuses a removed or renamed course. A "rename" is therefore a removal plus a new
  course: learners' progress does not follow it, and their rows for the old id stay in the
  database.

The validator reports a missing, malformed or repeated id, a 41st deliverable, a locale whose ids
differ from English, and a retired id still in use, each as an error naming the course, the
locale and the item (schema rules and rule C4); `pnpm content:build` also stops if any course's
list gives no checklist. On every pull request, CI compares each course that is on the base
branch with the pull request's version (`pnpm content:kept-ids <base>`, in the "Content rules and
build" job; the base is the base branch as GitHub merged it for the test): an id on the base
that is neither in the course nor retired, a retired id taken off the list, or a course whose
`course.json` is gone without its id in `content/retired-courses.json` is an error, and so is a course id taken off that list. A course new in the pull request has nothing to compare.

## 2. The long lesson (`lesson.<locale>.html`) [LS]

**Reader.** An adult, smart and motivated, not yet fluent in ML. The lesson is the textbook;
external links are optional extras. Never assume knowledge that earlier courses have not
given. Do not oversimplify: keep the real terms and the real mechanism.

**Format.** An HTML fragment (no `<html>` or `<body>`), 2,500–4,000 words, in this order:

1. `<div class="lesson-nav">` with four anchor links to the ids `idea`, `examples`,
   `practice`, `check`.
2. `<h3 id="idea">1 · The idea: ...</h3>`. Plain-language explanation first. For each concept
   (`<h4>Concept A: ...</h4>`): the problem it solves, the idea in simple words, an everyday
   analogy, then the precise statement. No code here except tiny inline mentions.
3. `<h3 id="examples">2 · Examples, explained line by line</h3>`. 5–8 short runnable examples
   under `<h4>Example N: ...</h4>`. After every code block, a `<ul>` with one bullet per line
   or logical line saying what it does and why it is there. State the expected output or
   behaviour. Code must be correct, modern (Python 3.11+, current PyTorch and Hugging Face
   APIs) and small enough to type.
4. `<h3 id="practice">3 · Practice</h3>`. 4–5 tasks under `<h4>Task N (time estimate): ...</h4>`,
   increasing in difficulty, each with a hint and the expected result. The last big task is
   the course's main deliverable.
5. `<h3 id="check">4 · Check yourself</h3>`. 5 questions to answer in the learner's own words.
6. `<h3>Free resources (optional, for going deeper)</h3>`. Only free resources (official docs,
   arXiv, free books, YouTube, free courses). Never a paid book, course or site.

**Markup.** Use `<code>`, `<pre><code>` and `<table>`. Escape `<` and `>` inside code as
`&lt;` and `&gt;`. Never use the backtick character or the sequence `${` anywhere in the file
(they broke the JavaScript embedding of the original app; write "backtick" if it must be
mentioned).

**Structure the validator requires (rule H1).** A browser rearranges some markup in ways that
would break the page around the lesson, so: a `<table>` contains only `<tr>`, a `<tr>` only
`<td>` and `<th>`, and text or other tags go inside cells (a table inside a cell is fine);
`<li>` sits directly inside `<ul>` or `<ol>`; a heading is never inside another heading; every
tag is closed, in order. `id` values are lowercase letters, digits and hyphens.

**Scope.** The lesson teaches exactly what the course's checklist items cover, so the learner
can then do them.

## 3. The quiz (`quiz.<locale>.json`) [LS]

A JSON array of exactly 10 items [LS, SPEC 3]:

- **6 multiple choice**, each an array: `[question, [4 options], correctIndex, explanation]`.
  Put the correct option in varying positions.
- **4 output prediction**, each an object:
  `{"t": "out", "code": "...python...", "answers": ["exact expected stdout"], "expl": "why"}`.

Output-prediction code: at most 12 lines, deterministic, standard library only. numpy or
torch are allowed only if the course is about them, and the output must still be
deterministic (shapes, dtypes, integer results; never floats that depend on random
initialisation).

Questions test understanding of this course's lesson, including what the examples cover.
Explanations are one or two sentences. Pass mark is 7 of 10; a quiz alone can pass a course
(test-out) [SPEC 3].

Gate: every output snippet is executed and its stdout equals the stored answer [SPEC 15].

The owner has specified a formal quiz schema in the updated SPEC section 6, to become
`content/schemas/quiz.schema.json` in Phase 1 [OD]. That text is not in the repository yet;
see Gaps.

## 4. Practice tasks (`practice.<locale>.json`) [LS]

A JSON array of 3–4 objects:
`{"title": "...", "task": "precise instructions, 2–4 sentences", "starter": "python skeleton with ... placeholders", "checks": "the concrete inputs and expected outputs a grader uses, plus constraints like 'must use yield'"}`.

Tasks are small functions (10–40 lines) that exercise the course's skills and can be checked
by reading the code. For GPU and ML courses, design tasks that are checkable without a GPU:
shapes, pure-Python logic, small tensors on CPU, implementing a formula.

## 5. Screens (`screens.<locale>.json`) [SPEC 3, SPEC 6, SPEC 13]

A JSON array of screens. One screen is one idea and one exercise:

```json
{
  "title": "Generators: one item at a time",
  "concept": "<p>...two or three short paragraphs...</p>",
  "example": { "code": "...", "explain": ["...per line..."], "output": "0\n1\n[2]" },
  "exercise": {
    "instructions": ["Write countdown(n) that yields n..1", "It must use yield"],
    "starter": "def countdown(n):\n    ...",
    "solution": "def countdown(n):\n    while n > 0:\n        yield n\n        n -= 1",
    "tests": "assert list(countdown(5)) == [5,4,3,2,1]\nassert list(countdown(0)) == []",
    "checks": "plain-language description for the AI tutor"
  }
}
```

`tests` are plain Python asserts run by Pyodide; passing them marks the lesson done. `checks`
is the plain-language version for the AI tutor [SPEC 3, SPEC 6].

Lesson-level rules, which the content tooling must enforce [SPEC 3]:

1. **Under 250 words of explanation.** Counted as the visible words of the screen's `concept`
   HTML with tags stripped. Example code, the example's bullets and exercise instructions are
   not counted. The validator uses only this definition [OD]. If a concept needs more, it
   becomes two lessons [SPEC 13].
2. Exactly one new concept.
3. The example must run.
4. Every exercise reuses something built on the previous screen.
5. Instructions are numbered, each a single action.
6. The expected output is shown.
7. The whole course ends in something public (a repo, a model card, a write-up).

Layout the screen is written for [SPEC 3]: explanation in two or three short paragraphs, one
worked example with a bullet per line, then numbered instructions; editor, Run and console on
the right.

**How `tests` are run and counted** [phase 2 plan, section 4.2; the same code judges in the
validator and in the learner's browser]. The tests run one top-level statement at a time, in
order, with the learner's functions and variables in reach, and stop at the first statement
that raises. The learner is told "check 2 of 5 failed", so what counts as a check matters:

- **A check** is a top-level `assert`, a top-level `try` statement, or a top-level call written
  on its own (`test_evens_empty()`, also `print(...)`). Checks are numbered from 1 in the
  order they are written.
- **Everything else is setup** and has no number: `import`, an assignment, `def`, `class`,
  `for`, `if`, `with`. If a setup statement raises, the learner is shown that statement and
  the error, with no check number.
- **Every `assert` is a top-level statement** [owner decision 2026-11-22, `docs/decisions/0013`,
  item 5]. An `assert` inside a `try`, `except`, `except*`, `else` (also the `else` of a loop),
  `finally`, `for`, `while`, `if`, `elif`, `match`, `with`, `async def`, `async for`,
  `async with`, a function or a class is a validator error.
- **To check that code raises,** define a small helper in the tests that calls the code and
  returns what happened (the exception's type name, or `'no error'`), then assert on its
  result at the top level: `assert outcome(bad) == 'ValueError', 'ValueError must propagate'`.
  Do not raise `AssertionError` by hand inside a `try`.
- **To keep a check fast when the learner's code may wait,** replace the waiting in the tests'
  setup (course 1, lesson 9 rebinds `time` and `sleep` in the learner's namespace); do not
  rely on the 10-second limit.
- **Splitting or joining asserts changes the count.** `assert a == 1 and b == 2` is one check;
  `assert a == 1` and `assert b == 2` on two lines (or on one line with `;`) are two. Editing
  the tests of a published lesson therefore changes "check n of m" for everyone.
- **Which values the learner sees.** For an `assert` that is exactly one comparison
  (`==`, `!=`, `<`, `<=`, `>`, `>=`, `in`, `not in`, `is`, `is not`), a failure shows the
  statement, your message if there is one, and both sides as Python prints them (`repr`, cut at
  500 characters). The words "expected" and "got" are used only for `==` with a literal on the
  right (`== [5, 4, 3, 2, 1]`, `== 'ok'`, `== {1, 2}`; not `== [['b'] * 5]`, not a variable):
  put the call on the left and the expected literal on the right. Every other comparison
  is shown as left, operator, right.
- **No values are shown** for anything else: `assert a == 1 and b == 2`, `assert not x`,
  `assert isinstance(...)`, a chained comparison (`0 < x < 5`), a `try` statement, a bare call.
  The learner then sees the statement and its message only, so give such an assert a message.
- The failing statement's own text is shown to the learner (a whole `try` block, if that is the
  check). Statements that pass are only counted; their text is never shown.
- A check that raises instead of failing (the starter returns `None` and the test calls
  `list(...)` on it) is shown as "stopped with an error", with the exception.
- Nothing else changes: both sides of a comparison are evaluated once, left first, and the
  message only on failure, exactly as a plain `assert` does.
- The tests may read the learner's code with `inspect.getsource(their_function)`. They cannot
  read the source of a function defined in the tests themselves, and a warning or traceback
  printed during a check shows the line number in the tests but not its text.
- Tests with no check at all pass with "0 of 0" and prove nothing: write at least one `assert`.

**Assertion messages and their translations** [owner decision 2026-11-19, `docs/decisions/0008`]. `tests` is identical in every language. Write each assertion message as one plain quoted string on the assert line (`assert x == 6, 'x must be 6'`): no f-strings, no escapes such as `\n`, no strings joined together, because such a message cannot be given a translation. A translated screens file may add, inside the exercise, `"test_messages": {"x must be 6": "x должно быть 6"}`, keyed by the exact English message; the lesson runner shows the translation when a test fails, and the English message when there is none. The English file never has `test_messages` (rule S5).

**What an edit does to learners' progress** [owner decision 2026-11-21, `docs/decisions/0012`; Phase 2 plan, section 5.1; `docs/decisions/0005`]. A learner's saved code and "done" marks are kept by position: lesson 3, practice task 2, quiz item 7. So the build gives each of them a fingerprint, always taken from the **English** file, exactly as the text is written there (a changed space or line break counts):

- a lesson with an exercise: the exercise's `tests`, `solution` and `starter`, and nothing else (the same for `"runtime": "torch"`);
- a lesson without an exercise: none. No edit to it ever touches a learner's progress;
- a practice task: its `title` and `starter`;
- a quiz item: for an output-prediction item its `code` and its `answers` (their order counts); for a multiple-choice item its four options (their order counts) and the index of the correct one. The question's wording and the explanation are not part of it.

Nothing reads the fingerprint yet; the later Phase 2 items store it with a learner's progress. From then on:

- **Changing a lesson's `tests`, `solution` or `starter`, even by one character,** puts "needs re-check" on every learner's completion of that lesson. The lesson still counts as done everywhere (its dot, the course's count, what it unlocks), and shows a note until the learner passes it again; their earlier code is kept and offered back. So fix a typo in those three fields when it matters, and not for tidiness. The validator counts, as information (rule S6; `pnpm content:validate --no-exec --json` lists them), every English `tests`, `solution` or `starter` that has a space or tab at the end of a line or a carriage return: remove those before the lesson is published, because removing them later is a change.
- **Everything else in a lesson never affects progress:** the title, the concept, the hook, the example, the instructions, the `checks` text, `test_messages`, and every translation. If a change of meaning made only in the wording should ask learners to pass again, change a test, the solution or the starter with it.
- **A quiz that was passed stays passed**, whatever changes. A changed quiz item (as defined above) only drops that question from the learner's spaced review. Rewording a question or its explanation changes nothing.
- **A practice task** whose `title` or `starter` changed offers the learner's saved code back against the new starter. Its `task` text and `checks` do not count.
- **Inserting, removing or reordering** lessons, practice tasks or quiz items moves every later piece to a new position, where the fingerprints will not match: every completed lesson after the change shows "needs re-check", and the earlier code offered there belongs to another lesson. The fingerprint does not follow a lesson that moved. Add new lessons at the end of a course where you can.

### 5.1 The landing exercise (`content/landing/exercise.<locale>.json`) [SPEC 13; phase 2 plan, sections 7.8 and 10.2 N6]

The landing page opens with one short exercise that a visitor can run before signing up. It is
its own content, not a lesson of a course, because every course is open only to the learners
enrolled in it [SPEC 6]. **Write it for the landing page; never copy a lesson's exercise into
it**: its tests are public, and a lesson's tests are not (rule L2 below). One file per locale in
`content/landing/`, English first:

```json
{
  "title": "Keep the even numbers",
  "instructions": ["Write <code>evens(numbers)</code> that returns the even numbers, in order."],
  "starter": "def evens(numbers):\n    ...",
  "solution": "def evens(numbers):\n    return [n for n in numbers if n % 2 == 0]",
  "tests": "assert evens([1, 2, 3, 4]) == [2, 4], 'evens([1, 2, 3, 4]) should be [2, 4]'"
}
```

- All five fields are required (rule F2, schema `content/schemas/landing.schema.json`). There is
  no `runtime` (it runs in the visitor's browser only) and no `checks` (there is no tutor on the
  landing page). A translation repeats all five fields (the code may differ from English only in
  its comments) and may add `test_messages`, as a screen's exercise does.
- **The tests are public**: the page sends them to every visitor's browser. Write them as a
  lesson's tests (section 5, "How `tests` are run and counted"): every `assert` at the top level
  (rule X10).
- **The solution never leaves the build**: `pnpm content:build` writes `<locale>/landing.json`
  with the title, instructions, starter, tests and test messages only. The validator runs the
  solution against the tests (X4), the tests against the starter (X6), and compiles the starter
  (X5), exactly as for a lesson.
- The rules of a screen's exercise apply under the same ids: H1 and H3 to the instructions, U1 to
  U3 to their links, S5 to `test_messages`, and S2 to a translation (the same starter, solution
  and tests as English, comments aside; the same number of instructions, a warning). A missing
  translation is F6; any other entry in `content/landing/` is F5, and an F5 there stops the build
  whatever the entry's name. A translation with any other error is left out of the build and
  English is shown; an English file with an error stops the build.
- **L1** (warning): `content/landing/exercise.en.json` does not exist ("landing exercise
  pending"). The page then has no exercise; nothing else fails. `--course` leaves the landing
  exercise out.
- **L2** (error): the English `tests` or `solution` is the same code as a course exercise's
  `tests` or `solution` (compared as S2 compares code: comments aside). A structure rule: it runs
  with `--no-exec`, and not with `--course`.
- Uzbek falls back to English until `exercise.uz.json` exists; a valid one is then used. A change to this file touches no learner's progress: nothing is
  stored about it.

## 6. Tone and style [LS]

- Address the reader as "you". Direct, warm, concrete. Short sentences. No filler, no "in this
  section we will".
- Every claim about how something works must be correct. If a detail depends on a version, say
  so.
- Explain why before how. Then show. Then make them do it.
- Avoid: em-dash asides, "it's worth noting", "simply", "just", marketing language.

## 7. Translation

### 7.1 Rules for every target language [TS, SPEC 15]

1. Translate all prose: headings, paragraphs, list items, table cells, quiz questions, options
   and explanations, practice titles, tasks and checks.
2. Do not translate: code inside `<pre><code>` and `<code>` (identifiers, strings in code,
   commands), URLs, library and product names (PyTorch, Hugging Face, polars, DuckDB, W&B),
   paper titles, and resource link titles that are proper names of pages. Comments inside code
   blocks may be translated; the code itself stays byte-identical.
3. Output-prediction quiz items: translate `expl` only. `code` and `answers` stay
   byte-identical to the English, because answers are matched exactly against what Python
   prints.
4. Practice tasks: translate `title`, `task` and `checks`; keep `starter` identical except
   comments. Function and variable names inside `task` and `checks` stay in English.
5. Keep every HTML tag, attribute, id and class exactly as in the source.
6. Never use the backtick character or `${` in any file. Never use the literal replacement
   character U+FFFD; write `&#xFFFD;` if the text needs it.
7. Keep numbers, units, file names and expected outputs exactly as in the source.
8. Terminology comes from `docs/glossary.md` [SPEC 15].

Quality bar [TS]: a native-speaking ML engineer should read it as if it had been written in
that language, not translated.

### 7.2 Russian [TS]

- Use the forms Russian practitioners use. Keep the English in parentheses the first time a
  key term appears when the English term is what people say in practice: "обратное
  распространение (backprop)", "переобучение (overfitting)", "скорость обучения (learning
  rate)", "дообучение (fine-tuning)". "loss" can stay "loss".
- Do not over-Russify tool jargon: "чекпоинт", "батч", "токен", "эмбеддинг", "датасет",
  "пайплайн", "коммит" are fine.
- Standard headings: "1 · Идея: о чём на самом деле эта неделя", "2 · Примеры, строка за
  строкой", "3 · Практика", "4 · Проверь себя", "Бесплатные материалы (по желанию, для
  углубления)", "Понятие A:", "Пример N:", "Задание N (время):", "Типичные ошибки".
  `lesson-nav` labels: "1 · Идея", "2 · Примеры, строка за строкой", "3 · Практика",
  "4 · Проверь себя".
- **Register of the existing Russian files:** they were written for one adult female learner:
  informal "ты" with feminine verb forms where the learner is the subject ("ты написала",
  "убедись", "запусти"). See Gaps: this is not yet a decision for the public platform.

### 7.3 Uzbek [SPEC 7, SPEC 15, OD]

- Produced from the English, in Latin script (Cyrillic as a display option later).
- No Uzbek ML terminology standard exists. Terms come from `docs/glossary.md`, where every
  Uzbek entry is "draft, unreviewed" and 19 terms are TBD. TBD terms are not guessed.
- Before scaling: a native speaker reviews the glossary and reads the first five courses in
  full. After that, a native-speaker spot check on 10%.
- Until a course's Uzbek file is validated, the site falls back to English for it [SPEC 11,
  Prompt 6].

### 7.4 Tracks that share courses [owner decisions, `docs/decisions/0004` and `0008`]

Phases belong to tracks: a track file lists its phases, and each phase lists its course ids in order. A course may be in several tracks but only once per track. When a track reuses a course, each prerequisite of that course must come earlier in that track or be listed in the track's `assumes` array: the courses its learners are expected to have already, verified by the onboarding checks or by test-out (rule C1). A track may assume only courses that exist and that it does not also teach (rule C2).

## 8. Verification before content is accepted

From the reference specs [LS, TS]:

- Every JSON file parses.
- A quiz has exactly 10 items.
- Every output-prediction snippet prints exactly its stored answer.
- No backtick, `${` or U+FFFD in any HTML file.
- Translation: for every output-prediction item, `code` and `answers` are identical to the
  English file, compared programmatically. Each translated HTML has the same number of
  `<pre>`, `<h3>` and `<h4>` tags as its English source.

From the platform spec [SPEC 6, SPEC 15]:

- Every example and every exercise's `tests` runs green against its `solution`.
- No `concept` over 250 words (section 5, rule 1).
- Every URL responds and is free.
- The pedagogy reviewer finds nothing left to fix; the review log is saved with the course.
- Content cannot be published unless `pnpm content:validate` passes. It runs every structure
  rule and then executes every quiz snippet, lesson example, exercise solution and test.
  `--no-exec` runs the structure rules plus X10, which parses exercise tests with Python and
  runs no course code (a few seconds), `--course <id>` checks one course. In CI the
  structure rules and the build run on every pull request; the execution runs when the
  content, the runner or the validator change, and every night on `main` (decision 0010).
- "Every URL responds" is checked by `pnpm content:check-urls`, which the "Content links"
  workflow runs every Monday and when content changes on `main`, never on a pull request.
  A link is dead when its page answers 404 or 410 or its host does not exist; a site that
  refuses an automated request is reported as unverified, not dead. The validator reads the
  last check's results (rule U4): a link that was dead is a **warning** on pull requests, never
  an error, so replace it or wait for the next check. Without a recent result (missing,
  damaged or older than 14 days) the report says "no recent link status" and nothing else
  changes. `--link-status <file>` names the file; its default, `.content/link-status.json`, is
  relative to the folder the command runs in. "Is free" is not checked by a machine: the host must be on the reviewed list
  `content/validation/hosts.json`.

## 9. Gaps: what the sources do not settle

Recorded here rather than resolved. Each needs the owner or the Phase 1 plan.

1. **No writing spec for screens.** [LS] covers the long lesson, the quiz and practice tasks.
   Screens are defined only by SPEC sections 3, 6 and 13. About 600 screens remain to be
   written (courses 2–62), plus `tests` for course 1's existing 9 exercises.
2. **The exemplar files are not in the package.** [LS] and [TS] point to
   `EXEMPLAR_week1_en.html`, `EXEMPLAR_week1_quiz.js`, `EXEMPLAR_week1_coding.js`,
   `curriculum.json` and `lessons-ru.js` under `/home/claude/`, which do not exist here.
   Course 1's files in `content/courses/` are the nearest stand-in.
3. **File names differ.** [LS] and [TS] name outputs `wNN.html`, `wNN.quiz.json`,
   `wNN.coding.json`; the package uses `lesson.<locale>.html`, `quiz.<locale>.json`,
   `practice.<locale>.json`.
4. **Russian register for the public platform.** The existing Russian addresses one female
   learner. SPEC section 15 says "register as configured per learner", but content is static
   files and no profile field exists for it. Whether the public Russian is rewritten in a
   neutral register, or kept, is undecided.
5. **Quiz schema.** The owner's schema (updated SPEC section 6) is not in the repository.
   Section 3 above describes the format the files actually use.
6. **Screens have no Russian file.** Course 1 has `screens.en.json` only.
7. **Rules 2 and 4 of section 5** ("exactly one new concept", "reuses the previous screen")
   cannot be checked by a program; they fall to the pedagogy reviewer. Rule 4 has no stated
   exception for a course's first screen.
8. **The backtick and `${` ban** exists because of the old single-file app. Whether it still
   applies once the platform reads JSON and HTML files directly is undecided; until then it
   stays.
