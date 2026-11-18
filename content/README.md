# Platform content package

- `tracks/frontier.json` - the Frontier Research Engineer track: phases and ordered course ids (visibility: internal).
- `courses/<id>/` - one folder per course:
  - `course.json` - id, title/goal (en, ru), deliverables (the guided-project checklist), project, prerequisites
  - `screens.{en,ru}.json` - step-by-step lessons (course 1 now; the rest come from the content pipeline). Format: docs/SPEC.md section 6. Add a `tests` field (Python asserts) to each exercise for Pyodide; `checks` is the plain-language version for the AI tutor.
  - `quiz.{en,ru}.json` - 10 items: arrays are multiple choice [question, options, correctIndex, explanation]; objects {t:"out", code, answers, expl} are output prediction. Every code snippet was executed; stdout matches answers[0].
  - `practice.{en,ru}.json` - extra coding tasks {title, task, starter, checks}
  - `lesson.{en,ru}.html` - the long-form reference lesson (HTML fragment)
- `reference/` - the current single-file lesson app (two-pane UI to port), assembly scripts, and the writing/translation specs that produced the content.
- `private/` - progress exports for the two private paths (export from the current pages' Settings when migrating).

All linked resources are free. Russian code blocks are byte-identical to English except comments.
