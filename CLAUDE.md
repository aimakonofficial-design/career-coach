# Career Coach platform

A coaching platform that takes a learner from a questionnaire to a personal path, two-pane lessons
with instant checking, and career coaching. The full specification is `docs/SPEC.md`: read it before
any work. When the spec and the code disagree, stop and ask; spec changes are made in `docs/SPEC.md`
first, then built.

## Stack

Next.js 15 (App Router) · TypeScript strict · Tailwind 4 · shadcn/ui (Base UI) · Prisma 7 + Postgres
· Auth.js v5 (magic link, Google) · next-intl (en, ru, uz) · Vitest · Playwright · Sentry · pnpm.

## Commands

| Command                                               | What it does                                                                                                                                                                                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm dev`                                            | Builds the content, then the dev server on :3000. Magic links print to this console when no Resend key is set                                                                                                                                    |
| `pnpm typecheck` / `pnpm lint` / `pnpm format`        | tsc, ESLint (zero warnings), Prettier                                                                                                                                                                                                            |
| `pnpm test` / `pnpm test:coverage`                    | Vitest; coverage gate is 85% on `src/server`                                                                                                                                                                                                     |
| `pnpm test:e2e`                                       | Playwright, desktop and mobile projects; starts its own two servers (main and fixture) from one build; `--project=<name>` runs one project. CI runs it in six jobs (plan 11.8)                                                                   |
| `pnpm db:migrate`                                     | Create and apply a migration in development (then write its `down.sql`)                                                                                                                                                                          |
| `pnpm db:deploy`                                      | Apply migrations (CI, staging, production)                                                                                                                                                                                                       |
| `scripts/check-migrations.sh`                         | Up, down, up on a scratch database (name must contain `_test`)                                                                                                                                                                                   |
| `pnpm db:backup` / `pnpm db:restore`                  | See `docs/runbook.md`; also there: `pnpm course-access`, who may open which courses (decision 0010)                                                                                                                                              |
| `docker compose up -d`                                | Local Postgres on :5433                                                                                                                                                                                                                          |
| `pnpm content:validate`                               | Every content rule, and runs all course code in Pyodide (about 100 s locally, many minutes in CI); `--no-exec` for the structure rules plus X10, which parses exercise tests with Python and runs no course code, `--course <id>` for one course |
| `pnpm content:build` / `pnpm content:kept-ids <base>` | Compiles `content/` into `.content/` (server-only, git-ignored); runs before `dev` and `build`. `kept-ids` fails when a deliverable id or course published on the base is neither kept nor retired                                               |
| `pnpm test:content`                                   | Tests that start real Pyodide interpreters                                                                                                                                                                                                       |
| `pnpm content:verify-wheels`                          | Checks the packages Pyodide downloaded against the hashes in its `pyodide-lock.json`                                                                                                                                                             |

## Folder layout

```
content/              course files (arrives with Phase 1); never learner state
docs/SPEC.md          the specification
docs/plans/           phase-N.md, written by the architect before a phase is built
docs/decisions/       one short file per architectural decision
docs/runbook.md       deploy, rollback, restore, rotate keys
docs/business/        business-project-manager, designer, accountant, lawyer outputs
messages/             en.json, ru.json, uz.json (UI strings)
prisma/               schema.prisma, migrations/<name>/{migration,down}.sql
src/app/[locale]/     pages; locale is always in the URL
src/app/api/          route handlers
src/components/ui/    shadcn components
src/i18n/             next-intl routing and request config
src/server/           everything server-only: env, db, auth, repositories, (later) ai.ts
src/generated/        Prisma client (generated, git-ignored)
e2e/                  Playwright journeys
.claude/agents/       all agents, flat: engineering, plus content-*, growth-*, business-*
```

## Rules

1. **Content is files, state is tables.** Course content lives in `content/` and is never
   written to the database. The database stores only learner state.
2. **Every database query goes through a repository** in `src/server/repositories/`, created
   with the current user's id (`usersRepo(db, userId)`). A learner can never read another
   learner's rows. Code outside `src/server` may not import the Prisma client (ESLint
   enforces this). Do not add "find by any id" helpers to learner-facing repositories.
3. **Every model call goes through `src/server/ai.ts`** (Phase 3+), which meters, caps and
   caches. No Anthropic SDK imports anywhere else.
4. **No feature without a test.** Logic gets unit tests first; every user-visible flow gets a
   Playwright journey that runs on desktop and mobile. Never skip, delete or weaken a failing
   test to get green, and never mark a journey passing that was not executed.
5. **Every UI string goes through next-intl** and exists in en, ru and uz
   (`tests/messages.test.ts` enforces key and placeholder parity). Uzbek strings are drafts
   until a native speaker reviews them.
6. **Every table has `created_at` and `updated_at`.** Every migration has a hand-written
   `down.sql` next to it, and CI proves it.
7. **TypeScript strict, no `any`** outside a declared boundary (with a comment saying why).
8. **Environment variables are read only through `src/server/env.ts`.** Add new ones to the
   schema there and to `.env.example`. No secrets in the repo.
9. **Errors are handled with a message a learner can act on**, in their language, and are
   reported to Sentry.
10. **Mobile first.** Every page works on a phone in portrait with no horizontal scroll and
    44px touch targets. Follow the friction audit and the "what not to build" list in SPEC
    section 13.
11. **Risky features go behind a feature flag** and reach staging before production.

## Process (SPEC section 14)

- Start a session with: read this file and `docs/SPEC.md`, run the tests, then continue.
- Each phase starts with the **architect** writing `docs/plans/phase-N.md`.
- Loop per plan item: implementer builds on a branch → **qa** and **reviewer** review in parallel →
  implementer fixes → both sign off on the final commit → squash-merge. **security** audits before
  phases 2, 4 and 6 merge, and any change under `patches/` (owner, 2026-11-25). Nothing merges on one agent's say-so.
- PRs under 400 changed lines of production code; tests, fixtures, schemas, lock files,
  generated files and hash manifests are excluded (owner, 2026-11-19 and 2026-11-22). Conventional commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`, `refactor:`). Do not
  touch unrelated files. Never force-push a pushed branch: merge `main` into it. At most two plan items are built or fixed by implementer agents at the same time, each with its reviewer, qa and (where marked) security agents (owner, 2026-11-21; `docs/decisions/0012`). Models (owner, 2026-11-23; the `model` field of each file in `.claude/agents/`): the main session, architect, security and reviewer stay on Fable; qa, implementer, designer and growth writers run on `claude-opus-5-5`; content-validator, translator, project-manager and any docs-only or plan-update work on `claude-sonnet-5-5`. If a PR from an Opus implementer gets more than two must-fix findings in one review round, the status note says so, so the owner can revisit the assignment.
- An architectural decision gets a file in `docs/decisions/` (`NNNN-title.md`: context, decision,
  consequences). Update `docs/` when behaviour changes, and keep `docs/plans/` and `docs/decisions/`
  current: they are how the owner reads what happened.
- Content, growth and business agents write files that are reviewed like code. No agent publishes
  anything to customers directly.

## Autonomy and hard stops (owner, 2026-11-19; full text in `docs/decisions/0007`)

**Do without asking**, inside the quality gates: open, review (reviewer and qa agents), fix
and merge PRs; create branches; run migrations locally and in CI; install dependencies;
refactor; create issues and plans; move to the next plan item and the next phase when the
current one meets its stop condition. Squash-merge once the latest `main` is merged into the branch, CI is green on that exact commit and both agents have
signed off on it (`scripts/ci/merge-ready.sh`; `docs/decisions/0025`).

**Stop and ask the owner** before: changing `docs/SPEC.md` or a decision the owner made;
anything that spends money or needs an account the owner holds (Stripe, Vercel, domains, API
keys, GPU runners); deleting or rewriting production data; sending anything to a real
customer or publishing the site; force-pushing a shared branch; skipping, weakening or
removing a quality gate; changing prices, plans, legal texts or terms; a failed nightly run on `main`. Deleting the pushed branch of a closed or replaced pull request is not a hard stop (`docs/decisions/0013`).

**Report** with a short status note at the end of each phase and at every hard stop.

## Definition of done

Plan item implemented · unit and e2e tests exist and pass · reviewer and qa signed off · works in
en, ru and uz · works on a phone · errors actionable · logged and measurable (PostHog event or admin
metric, from Phase 6) · docs updated.

## CI gates (a PR cannot merge if any fails)

Typecheck · ESLint, Prettier · coverage ≥ 85% on `src/server` · Playwright on desktop and mobile, in eight parallel jobs (desktop with the fixture server; mobile with the fixture server; desktop lesson journeys; mobile lesson journeys; the runner in Chromium on desktop, followed by Lighthouse; the runner in Chromium on mobile; the runner in Firefox; the runner in WebKit), each followed by its no-skipped-test checks ·
Lighthouse performance and accessibility ≥ 90 · gitleaks · `pnpm audit`, no high-severity findings ·
migrations up/down/up on a fresh database and no schema drift · `pnpm content:validate --no-exec`,
`pnpm content:kept-ids <base>` and `pnpm content:build` on every PR · course code
(`pnpm content:validate`, `pnpm test:content`) when content, the validator, the harness or the code that runs Python change,
and in the nightly full run on `main` (`docs/decisions/0010`, `0025`). Do not propose relaxing a gate to move faster. CI runs on pull requests and nightly on `main`, not on a push to `main`. A pull request that changes only `.md` files outside `content/` and `tests/fixtures/` runs typecheck, lint, format, the content rules, the unit tests and the secrets scan and dependency audit, not Playwright, Lighthouse, migrations or course code.

## Things that are easy to get wrong here

- **Prisma 7**: the datasource URL lives in `prisma.config.ts`, not the schema; the client is
  generated into `src/generated/prisma` and needs the `@prisma/adapter-pg` driver adapter.
  `prisma migrate dev` no longer runs `generate`; `pnpm install` does (postinstall).
- **Auth.js server actions**: call `signIn(..., { redirect: false })` and redirect yourself; letting
  it redirect through `/api/auth/*` strands the client router.
- **`APP_ENV`** (development | test | staging | production) is the deployment stage and defaults to
  production when unset. Console and file magic links work only on development/test. `NODE_ENV` is
  not a safe signal: `next start` is always production.
- **Sentry v11**: `withSentryConfig` is imported from `@sentry/nextjs/config`.
- **Local Postgres**: `.env` decides which one you use. `pg_dump` must be ≥ the server's major version.
- **Where code runs** (SPEC section 6; `docs/decisions/0006`). The validator and the build run
  course code from the repository in Pyodide under Node. That prevents accidents and is not a
  sandbox, so it runs only content that passed review in a pull request, and the CI job that runs it
  never holds secrets or write access. Parsing and compiling course code with Python's own parser
  (validator rule X10) is not running it: it happens in a worker thread of the validator, with and
  without `--no-exec`, on content that has not been reviewed yet, and executes no statement of that
  content. Code written by a learner runs in exactly two places: Pyodide in the learner's own
  browser, and the isolated container runner for torch exercises. Learner code never runs in the
  validator, the build, or any server process of the web app.
- These libraries move quickly; check the installed package's types or docs before assuming an API
  from memory.
