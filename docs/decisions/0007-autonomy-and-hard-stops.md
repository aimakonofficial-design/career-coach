# 0007: Autonomy and hard stops

Date: 2026-11-19 · Status: accepted (decided by the owner; recorded verbatim)

## Decision

> Autonomy. You have standing permission to work without asking me, within the quality gates:
> open, review (reviewer and qa agents), fix and merge PRs; create branches; run migrations
> locally and in CI; install dependencies; refactor; create issues and plans; move to the next
> plan item and the next phase when the current one meets its stop condition. Squash-merge
> once CI is green and both agents have signed off on the final commit. Do not wait for me on
> anything in this list. Record this in CLAUDE.md.
>
> Hard stops, where you stop and ask me: changing docs/SPEC.md or a decision I made; anything
> that spends money or needs an account I own (Stripe, Vercel, domains, API keys, GPU
> runners); deleting or rewriting production data; sending anything to a real customer or
> publishing the site; force-pushing a shared branch; skipping, weakening or removing a
> quality gate; changing prices, plans, legal texts or terms.
>
> Report to me with a short status note at the end of each phase and whenever you hit a hard
> stop. Keep docs/plans/ and docs/decisions/ current so I can read what happened.

## How it is applied

- "Both agents have signed off on the final commit" means: after the last commit on a PR, the
  reviewer and the qa agent each review that exact commit and end their report with an
  explicit sign-off. A fix after sign-off needs a new sign-off.
- Pull requests #1 to #4 were merged on the owner's direct instruction of the same day,
  before this rule; their review fixes had not been re-reviewed. The PR records say so.
- This replaces two earlier lines in `CLAUDE.md`: "the owner merges" and "never commit, push
  or open a PR unless the owner asked for it in this session".
- Plans no longer wait for the owner's approval; open questions in a plan that touch a hard
  stop still do.

- PR size. History: on 2026-11-18 the owner waived the 400-line rule for PR #1 only ("445 of
  its ~900 lines are JSON Schema and fixtures, which are declarative and reviewed as data") and
  said "The 400-line rule stays in force for code". Settled by the owner on 2026-11-19: "400 lines counts production code only;
  test files, fixtures, schemas and generated files are excluded." `CLAUDE.md` says so.
- The agent files for architect, implementer, reviewer and qa carry a short note pointing here.

Decision numbers 0005 and 0006 are reserved by the Phase 1 plan (content build and rendering;
content validation runtime).
