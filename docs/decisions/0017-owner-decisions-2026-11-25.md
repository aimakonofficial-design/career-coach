# 0017: Owner decisions of 2026-11-25

Date: 2026-11-25. Status: accepted. The owner sent one message with ten decisions. Part A is
that message, word for word. Part B is how the decisions were read and applied, written by the
implementer: it is not more of the owner's words, and it is reviewed with the pull request that
carries this file. Number 0016 is taken by an open pull request (#113), so this file is 0017.

## A. The owner's messages

### A.1 2026-11-25

> 1. Billing is settled; Actions jobs run again. Re-run CI on main and on every open pull
>    request, then finish the sign-offs and merges in order.
> 2. #113: the patch is accepted. Staying on Next 15 stands; do not assess Next 16 now.
>    Approved: add to CLAUDE.md's process section that any change under patches/ gets a
>    security audit.
> 3. Hosting is Vercel, as SPEC section 7 says. Write the trusted client-address header list
>    from Vercel's own documentation and make the plan's rule exact; the interim rule is
>    accepted until then. The check on the deployed host stays a launch condition.
> 4. Sign-in limit: as a follow-up, ask security whether requests that send no email can stop
>    counting against the daily per-address limit and the site limit without reopening the
>    disclosure. If yes, build it; if no, tell me why. The numbers stay as assumed.
> 5. Landing exercise: the warning is accepted, and it becomes an error at publishing. I will
>    send the exercise content.
> 6. Issue #106: give input() a message a learner can act on. Held lines and raw terminal
>    codes are accepted for now.
> 7. Approved: the CLAUDE.md wording proposed in #105 for the Playwright gates and test:e2e.
> 8. The old git stash: delete it once you have confirmed nothing in it is missing from main.
> 9. Opus assignment stays as it is; keep reporting the tally.
> 10. Actions cost: usage reached $16 in one day. Without changing what any gate checks:
>     cancel a CI run when a newer commit is pushed to the same pull request; push each fix
>     round once, after local checks pass; do not re-run a green run to confirm it. Report
>     Actions spend for the day in each status note. If any further saving would change what
>     a gate checks or when it runs, propose it to me and wait.

## B. How they were read and applied

This part is not the owner's words.

- **2.** "The patch" is the patch to Next's bundled React in pull request #113. The sentence is
  added to the process section of `CLAUDE.md`: any change under `patches/` gets a security
  audit.
- **3.** "The interim rule" is the one in pull request #107: any header name except
  `X-Forwarded-For` and `Forwarded`. It is not on main yet.
- **4.** Security answered no for both limits on 2026-11-25. The reasons are in a comment on
  issue #109. Nothing is built. (The client-address limit is hourly; the daily limit is per
  email address.)
- **5.** "The warning" is content rule L1 in pull request #110: a missing landing exercise.
- **7.** The two texts are the ones proposed by the implementer of #105, applied verbatim: the
  `pnpm test:e2e` row of the commands table and the Playwright entry of the CI gates list.
- **8.** The stash was the one labelled "WIP on feat/p2-v1-review-sm2". The main session checked
  it on 2026-11-25 before deleting it: every line the stash added to its three test files was
  compared with those files on main. All but one test were present verbatim, and that test
  exists on main under a new title, in a later form whose own comment explains why the stash's
  version of the scenario cannot happen. Then it was deleted. A stash is local, so this cannot
  be re-checked from the repository.
- **10.** Cancelling on a newer push was already in the `concurrency` block of `ci.yml`:
  `cancel-in-progress` arrived in 5d25c8b (2026-11-18) and was narrowed to pull requests in
  c31f707 (#34, 2026-11-21). The other working rules (one push per fix round after local
  checks; no re-run of a green run; the day's spend in each status note) are carried by the
  main session in every agent brief. Putting them in `CLAUDE.md` would be a separate,
  owner-approved edit.
- **Follow-up.** `docs/plans/phase-2.md` still reserves decision numbers 0016 and 0017 for item
  Z1. They are renumbered with the next plan update, not in this pull request, because open
  pull requests edit the plan.

## Consequences

`CLAUDE.md` carries the approved Playwright wording and the `patches/` audit rule. No gate,
workflow or code changes with this file. The open follow-ups are the header list and exact rule
(item 3), the owner's landing exercise (item 5), the `input()` message (item 6) and the plan's
decision numbers.
