# 0013: Owner decisions of 2026-11-22

Date: 2026-11-22. Status: accepted. The owner answered the hard-stop note about the secrets
gate and the open questions listed with it in one message. Part A is that message, word for
word. Part B is what follows from it, written by the implementer: it is not more of the
owner's words, and it is reviewed with the pull request that carries this file.

## A. The owner's message

> 1. Secrets gate: option 1. Reissue the Sentry fix as one commit on a fresh branch with a
>    marker that cannot look like a key (e.g. "not-a-real-token-marker-abc"), open a new pull
>    request, close #55 and delete the old branch. You may delete pushed branches of closed or
>    replaced pull requests from now on; that is not a hard stop. Then re-run CI on #56 and
>    #59 and merge them once green, after the #59 reviewer and qa confirm the re-run.
> 2. Scanner scope: file an issue. Narrow the secrets job so it scans main's full history
>    plus the pull request's own commits, not every unmerged branch. Keep full-history
>    scanning of main. Treat this as approved, not a weakening of the gate, but do it as its
>    own small pull request with the usual three reviews.
> 3. Tracing stays off. Open a follow-up issue: "tracing back on with a scrubber that strips
>    query strings and fragments from every span attribute, proven by the same capture test",
>    to be done before the first public deploy.
> 4. Grant command: --by is required. Audit rows are kept indefinitely; never delete them.
> 5. Failing try/for blocks: adopt the content rule. Asserts in tests must be at the top
>    level; the validator should flag nested asserts as an error. I will update the content
>    spec and fix any existing tests that violate it; send me the list.
> 6. Supported browsers: last two major versions of Chrome, Edge, Firefox and Safari, with
>    Safari 16.4+ on iOS and macOS. Older Safari is unsupported, so the fetch-metadata GET
>    check stands as designed; show unsupported browsers a plain notice.
> 7. The 10-line hash manifest (core-files.json) is reviewed generated data and does not
>    count toward the 400-line limit. Record that reading of the rule in CLAUDE.md: tests,
>    fixtures, schemas, lock files, generated files and hash manifests are excluded.
> 8. Fingerprint assumptions in the plan's question 2: proceed with them as written if they
>    are consistent with decision 0012 (tests, solution, starter only). If any assumption
>    contradicts 0012, stop and list the conflicts before building the progress tables.
> 9. Next runner item must: show download progress during the cold start, time out with a
>    retry button and a clear message if the download never completes, repeat the positive
>    control after the refused request in the self-test, and tighten the APP_ORIGIN check to
>    match its comment.
> 10. Sentry project stays disconnected until the reissued Sentry fix merges; I will not
>     connect one. Confirm when it is safe.
>
> Continue.

## B. What follows (the implementer's reading)

This part is not the owner's words.

**Item 1.** The Sentry fix was reissued as #60 (one commit; the marker is
`not-a-real-token-marker-abc`, under a key not named `token`). #55 was closed and its branch
deleted, so the flagged commit is on no branch. The secrets job turned green on #56, #59 and
#60. Deleting the pushed branch of a closed or replaced pull request no longer needs the
owner's word; force-pushing a shared branch still does.

**Item 2** is issue #61 and plan item CI1, with reviewer, qa and security.

**Item 3** is issue #62. It is due before the first public deploy; no Phase 2 item depends
on it.

**Item 4** replaces assumption N18 of the Phase 2 plan, which fell back to the operating
system's user name. Plan item AG2: the command refuses to run without `--by`. "Never delete
them" is read as: no command, migration or job removes or changes an `access_grants` row,
and Phase 6's account deletion keeps them (the row's link to a deleted user is already set
to null, so the record outlives the user). Whether a privacy request can require otherwise
is a question for counsel, not decided here.

**Item 5.** Plan item VA1: a validator error for an `assert` that is not a top-level
statement of an exercise's tests. The list the owner asked for, from a scan of every
exercise in `content/` at 96c5beb (one course has screens so far): one exercise breaks the
rule, `w01-python-that-runs-unattended`, lesson 9 ("Retries with exponential backoff"),
whose tests hold two asserts inside `except` blocks (lines 14 and 21 of its tests, the same
in the English and Russian files). Those two `try` statements also raise `AssertionError`
by hand, which the rule as worded does not cover; so does lesson 8 (line 7 of its tests,
inside a `try`). `docs/content-spec.md` today counts a
top-level `try` statement as a check; the owner updates the spec and the lesson. VA1 merges
after the lesson is fixed, or the content gate would turn red on `main`. A test file,
`tests/course1-checks.pyodide.test.ts`, quotes lesson 9's tests, so the pull request that
fixes the lesson also updates that file; an implementer does that part.

**Item 6** is recorded in the plan (section 9). The notice for an unsupported browser is
new text on approved screens: the runner item R1b detects it, the lesson item L1 shows it,
and its wording goes to the owner with the lesson screen's next note. No agent has Safari,
iOS or Firefox on a real device (plan question 6).

**Item 7** is in `CLAUDE.md`, "Process". #59 is 398 changed production lines under it.

**Item 8.** The five readings of assumption N22 were compared with decision 0012. None
contradicts it: 0012 speaks of lessons with an exercise and of quiz questions, and each
reading covers a case it does not name. The one furthest from "tests, solution, starter
only" is the practice task, fingerprinted by its title and starter: a practice task has no
tests, no solution and no completion, so its fingerprint decides only whether saved code is
offered against a changed task, never progress. D1 proceeds.

**Item 9** is added to plan item R1b.

**Item 10.** No Sentry project is connected. The security agent's review of #60 answers in
two steps. After #60 merges, a Sentry project may be connected on staging, with test
accounts only. For real learners it may be connected only after: the scrubber returns the
cleaned copy for an object it has seen twice; database and Auth.js error messages and
console breadcrumbs are scrubbed, or accepted by the owner; the two Sentry project settings
that review names are set (no storing of IP addresses, and the default data scrubber); and
a check of a staging event is recorded. The owner is told at each step.
