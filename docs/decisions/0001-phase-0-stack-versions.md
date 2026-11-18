# 0001: Stack versions and deviations chosen in Phase 0

Date: 2026-11-18 · Status: accepted by the owner on 2026-11-18 (Prisma 7.10.1 and three locales explicitly confirmed)

## Context

SPEC section 7 names the stack but not versions, and some named tools have moved on.

## Decisions

- **Prisma 7.10.1, not `latest`.** On 2026-11-18 the npm `latest` tag for Prisma pointed at
  `8.0.0-rc.34`, a release candidate. We pinned the newest stable 7.x. Consequence: Prisma 7
  conventions apply (`prisma.config.ts`, generated client in `src/generated/prisma`,
  `@prisma/adapter-pg`).
- **Auth.js v5 (`next-auth@5.0.0-beta.32`), pinned exactly.** "Auth.js" in the spec is v5,
  which is still published under the `beta` tag; v4 is `latest`. Database sessions (not JWT),
  so a session can be revoked by deleting its row.
- **Magic-link email is sent with a direct call to the Resend HTTP API** from
  `src/server/magic-link.ts`. React Email templates arrive with the weekly report (Phase 5).
- **`APP_ENV` is the deployment stage**, defaulting to production. Developer conveniences
  (magic link printed to the console or written to a file for Playwright) need an explicit
  `development` or `test`. `NODE_ENV` cannot be used: CI runs the production build.
- **Three locales from the start: en, ru, uz.** The spec says "en and ru" in several places
  (sections 6, 8, 14, the first sentence of Prompt 0) and "en, ru, uz" in others (sections 4,
  7, later in Prompt 0, Prompt 6). We followed the three-locale reading; `users.locale` is an
  enum of all three.
- **shadcn/ui's current default style** ("base-nova", built on Base UI rather than Radix) is
  what `shadcn init` installed. Brand and design tokens are an open owner decision (SPEC
  section 12, item 1).
- **Lighthouse gate runs on the sign-in page** until the lesson and path pages named in SPEC
  section 14 exist (Phase 2); then it moves to them.
- **docker-compose Postgres listens on host port 5433** to avoid clashing with a Postgres
  already on 5432.
