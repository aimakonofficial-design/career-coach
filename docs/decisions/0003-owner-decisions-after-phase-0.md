# 0003: Owner decisions after the Phase 0 report

Date: 2026-11-18 · Status: accepted (decided by the owner). **Update, same day:** the updated
`docs/SPEC.md` is now in the repository and carries decisions 1 to 3 and 7; where the wording
differs, the spec wins.

## Context

The Phase 0 report listed three conflicts inside `docs/SPEC.md`. The owner settled them and
said the spec had been updated to match. **When this was recorded, `docs/SPEC.md` in the
repository was still byte-identical to the original**, so the decisions are written down here,
in the owner's words, until the updated spec file is placed in the repo. If the updated spec
says something different from this file, the spec wins and this file is corrected.

## Decisions

1. **Emails (section 13).** "The Monday report is the only recurring email; the 5-email
   onboarding sequence and one single 30-day re-entry note are the two finite exceptions; no
   other win-back emails."
2. **250 words (section 3).** "Counted as visible words of the lesson's `concept` HTML with
   tags stripped, excluding example code, the example's bullets, and exercise instructions.
   The validator uses only this definition."
3. **Quiz schema (section 6).** "Now specified; create `content/schemas/quiz.schema.json` from
   it in Phase 1." The schema text itself has not reached the repository. Until it does,
   Phase 1 planning works from the real quiz files and `content/README.md`.
4. **Locales.** en, ru and uz everywhere. Uzbek UI strings and the Uzbek glossary column are
   "draft, unreviewed" until a native speaker signs them off; TBD glossary terms stay TBD.
5. **Prisma 7.10.1** is accepted (see 0001).
6. **Local database.** Postgres.app stays the local default on this machine;
   `docker-compose.yml` is the alternative when Docker is available.
7. **Agents** live flat in `.claude/agents/` with team prefixes (`content-`, `growth-`,
   `business-`), because Claude Code only discovers files directly in that folder.
8. **External services** (Google sign-in, Resend, Sentry, staging, Vercel) remain documented
   stubs until the owner provides credentials; `docs/setup-checklist.md` lists what is needed.

## Consequences

`docs/growth-spec.md`, `docs/content-spec.md`, `docs/glossary.md` and the affected agent files
were updated to match decisions 1, 2, 4 and 7.
