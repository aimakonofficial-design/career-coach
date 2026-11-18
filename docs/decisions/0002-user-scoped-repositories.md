# 0002: User-scoped repositories

Date: 2026-11-18 · Status: accepted

## Context

SPEC section 14: every query goes through a repository module that enforces the user scope, so
a learner can never read another learner's rows.

## Decision

A repository is a function that takes the database client and the current user's id and
returns the queries allowed for that user: `subscriptionsRepo(db, userId).get()`. The id comes
from the session, never from request input. Repositories throw on an empty id. ESLint forbids
importing the Prisma client outside `src/server`.

Auth.js's Prisma adapter is the one exception: it must look users up by email and token to
sign them in. It lives in `src/server/auth.ts`.

## Consequences

- Mentor and admin access (Phases 5 and 6) gets its own repositories with an explicit role
  check; do not widen the learner ones.
- Postgres row-level security would be a second line of defence. Not adopted yet; revisit at
  the Phase 2 security audit.
