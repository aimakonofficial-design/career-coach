# 0014: Owner decisions of 2026-11-23

Date: 2026-11-23. Status: accepted. The owner sent two messages on this day: a model for
each agent, and one in two parts, the fix to lesson 9 with five decisions and a sixth on
stable ids for checklist items. Part A is those messages, word for word, with one line
replaced: the second message began with the path of the zip on the owner's machine, which
holds an account name and is not committed. Part B is what follows from them, written by the
implementer: it is not more of the owner's words, and it is reviewed with the pull request
that carries this file.

## A. The owner's messages

### A.1 Models

> Model assignment, to reduce usage. Set the `model` field in each agent file under
> .claude/agents/:
>
> - orchestrator (main session), architect, security, reviewer: keep the current Fable model.
> - qa, implementer, designer, growth writers: claude-opus-5-5.
> - content-validator, translators, project-manager, and any docs-only or plan-update work:
>   claude-sonnet-5-5.
>
> Record this in CLAUDE.md with the rule: if a PR from an Opus implementer gets more than two
> must-fix findings in a round, note it in the report so the owner can revisit the
> assignment.
> Then resume: confirm and merge #71, continue runner part 3, and re-run any agent that was
> terminated by the rate limit from its last checkpoint.

### A.2 Lesson 9

> [the path of `lesson9-fix.zip` in the owner's Downloads folder]
>
> Decisions:
>
> 1. Lesson 9 fix (decision 0013 item 5, plan item VA1, content item C4). The zip holds
>    screens.en.json and screens.ru.json for w01-python-that-runs-unattended and
>    docs/content-spec.md, in repo paths. Only lesson 9 changed: its tests (all asserts
>    top-level, no hand-raised AssertionError, time.sleep switched off in the learner's
>    namespace) and one instruction sentence per language. Solution and starter are unchanged.
> 2. Take the two screens files as delivered. For docs/content-spec.md, apply the changed
>    paragraph in section 5 to the current file on main; do not overwrite later edits.
> 3. An implementer updates the three lesson 9 cases in tests/course1-checks.pyodide.test.ts
>    in the same pull request, with the usual reviews. Run the content validator with
>    execution on it.
> 4. VA1 may merge after this does. C4 is closed by this change.
> 5. Lesson 8's tests still raise AssertionError by hand inside a try. The rule as worded
>    does not cover it; leave it unless VA1's reviewers ask for it.
>
> Continue.

### A.3 Checklist items

> 6. Checklist items get stable ids (issue #85). Add an `id` field to every deliverable in
>    course.json: short, lowercase, unique within its course, shared by all locales, and
>    never changed once published. Project item keys come from this id, not from the title.
>    The validator makes a missing, duplicate or malformed id an error, and the schema and
>    docs/content-spec.md say so. For the existing 62 courses, an implementer may assign
>    the ids once by script, in the current order (d01, d02, ...), as its own content pull
>    request with the usual reviews. Do this before J1.

## B. What follows (the implementer's reading)

This part is not the owner's words.

**A.1** was carried out in #73 (the `model` field in fourteen agent files and one sentence in
`CLAUDE.md`). Eight agents the owner did not name have no `model` field and follow the
session's model: business-accountant, business-lawyer, content-curriculum-designer,
content-lesson-writer, content-link-checker, content-pedagogy-reviewer, content-quiz-writer
and growth-analytics-reader. "Growth writers" was read as the five growth agents that draft
text, learner-support among them, and not growth-analytics-reader. Agents started after the
message run on the assigned model; agents resumed from before it are used only for the roles
that stay on Fable.

**A.2, items 1 and 2.** The zip was compared with `main` at 2b882ff before anything was
taken from it. In both screens files only lesson 9's `tests` and `instructions` differ; the
tests are the same in English and Russian, and the solution and starter are unchanged. The
new tests hold seven asserts, all top-level, and no hand-raised `AssertionError`. The
delivered `docs/content-spec.md` differs from `main`'s in that one paragraph of section 5
and nowhere else, so applying the paragraph and taking the file give the same result.

**Item 1, one consequence.** Lesson 9's tests change, so its fingerprint changes (decision
0012): a completion stored under the old tests would read "needs re-check". No learner has
stored progress yet, so nothing is affected.

**Item 3** is a pull request by an implementer with the reviewer's, qa's and the security
agent's sign-offs; the content validator runs with execution on it, locally and in CI's
course-code job, which a change under `content/` starts.

**Item 4.** VA1 is unblocked once that pull request merges. Content item C4 of the Phase 2
plan is closed by it.

**Item 5.** Lesson 8 is left as it is unless VA1's reviewers ask for it.

**A.3** replaces the key rule of plan section 5.1 and what D2's second part built (#83): a
checklist item's key was its kind plus the first 12 hex characters of the SHA-256 of its
English title, so a typo fix to a title would hide every learner's tick and link for that item.
New plan item DK1: the `id` field in the course schema, the validator's errors, the ids
assigned once by script for the 62 courses in their current order, `docs/content-spec.md`,
and the key taken from the id. "Malformed" is read as: not matching a short lowercase
pattern that the schema states (the script's `d01`, `d02`, … fit it); the plan's DK1 row
gives the pattern the security agent asked for. "Never changed once
published" cannot be checked by the validator from one tree alone; it is stated in
`docs/content-spec.md`, and a check against `main` in CI is proposed as part of DK1 for the
reviewers to judge. No learner has a stored checklist yet (no page writes one before J1),
so no stored key needs migrating. J1 depends on DK1.
