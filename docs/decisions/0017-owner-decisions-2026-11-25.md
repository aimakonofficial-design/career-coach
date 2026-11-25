# 0017: Owner decisions of 2026-11-25

Date: 2026-11-25. Status: accepted. The owner sent ten decisions on this day. Part A states
each one in plain words, as the owner decided it. Part B is what follows from them, written by
the implementer: it is not more of the owner's words, and it is reviewed with the pull request
that carries this file. Number 0016 is taken by an open pull request (#113, the patch to Next's
bundled React), so this file is 0017.

## A. The decisions

1. **GitHub billing** is settled. Actions runs again.
2. **The patch to Next's bundled React (#113) is accepted.** Staying on Next 15 stands; Next 16
   is not assessed now. Any change under `patches/` gets a security audit. This is added to
   CLAUDE.md.
3. **Hosting is Vercel**, as SPEC section 7 says. The list of trusted client-address headers is
   to be written from Vercel's own documentation, and the plan's rule made exact. Until then the
   interim rule (#107: any header name except `X-Forwarded-For` and `Forwarded`) is accepted.
   The check on the deployed host stays a launch condition.
4. **Sign-in limit.** As a follow-up, the security agent is asked whether requests that send no
   email can stop counting against the daily per-address limit and the site limit without
   reopening the disclosure. If yes, it is built. If no, the owner is told why. The numbers stay
   as assumed.
5. **Landing exercise.** A missing landing exercise stays a warning (rule L1) and becomes an
   error at publishing. The owner will send the exercise content.
6. **Issue #106.** `input()` gets a message a learner can act on. Held output lines and raw
   terminal codes are accepted for now.
7. **The CLAUDE.md wording** for the Playwright gates and for `pnpm test:e2e` is approved.
8. **The old git stash** ("WIP on feat/p2-v1-review-sm2") is deleted once nothing in it is
   missing from main. Done 2026-11-25: the changes of its three test files are on main, and the
   one test that differed exists on main in a later, corrected form.
9. **The Opus model assignment stays.** The tally of must-fix findings keeps being reported.
10. **Actions cost** (usage reached $16 in one day). Without changing what any gate checks:
    - a CI run is cancelled when a newer commit is pushed to the same pull request;
    - each fix round is pushed once, after local checks pass;
    - a green run is not re-run to confirm it;
    - each status note reports the day's Actions spend;
    - any further saving that would change what a gate checks, or when it runs, is proposed to
      the owner first.

## B. What follows (the implementer's reading)

This part is not the owner's words.

**Item 2.** CLAUDE.md's process bullet on the security agent now also names any change under
`patches/`. Whether #113 itself has been audited is not settled by this file.

**Item 3.** Nothing in code changes here. The header list and the exact rule are follow-up work;
until then #107's rule applies.

**Item 7.** The wording in CLAUDE.md is: the `pnpm test:e2e` row says "Playwright: desktop,
mobile and the fixture server's projects; builds the app and starts two servers from that
production build (main on PORT, fixture on PORT+1); stop any server on those ports first", and
the CI gates line says "Playwright on desktop and mobile, each with the fixture server's
journeys, plus the runner journeys on Firefox and WebKit, with no pinned journey skipped". The
exact phrase the owner saw could not be recovered, so this is the implementer's wording of what
`playwright.config.ts` and `.github/workflows/ci.yml` do today, to be checked by the owner. The
`test:e2e` sentence does not name the `runner-firefox` and `runner-webkit` projects, which a
plain `pnpm test:e2e` also runs.

**Item 10.** The first point already holds: the `concurrency` block of `ci.yml` has cancelled a
pull request's earlier run when a newer commit is pushed (`cancel-in-progress` is on for pull
requests and off for pushes to main) since before this decision. No workflow changes in this
pull request.
