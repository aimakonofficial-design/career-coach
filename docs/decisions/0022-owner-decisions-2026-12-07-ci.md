# 0022: Owner decisions of 2026-12-07 on CI: four Playwright jobs, a 20-minute line, Lighthouse, Actions minutes

Date: 2026-12-07. Status: decided by the owner. Recorded with plan item CI2 (#151).

## Context

Plan phase 2, section 11.8 said that a Playwright job that passes 15 minutes is split again,
never trimmed. Item CI2 (#151) split the journeys into four jobs. Its two runs, as job
durations:

| Job                                                         | Run 1 (92dc11a) | Run 2 (d328e5a) |
| ----------------------------------------------------------- | --------------- | --------------- |
| Playwright desktop (with the fixture server) and Lighthouse | 13m19s          | 14m38s          |
| Playwright mobile (with the fixture server)                 | 12m28s          | 10m42s          |
| Playwright runner (Chromium, desktop and mobile)            | 14m24s          | 15m04s          |
| Playwright runner (Firefox and WebKit)                      | 12m41s          | 14m00s          |

Run 2 had a job over 15 minutes. In comments on #151 the architect proposed splitting further,
into eight jobs. By the architect's estimate this would cost 10 to 12 more job-minutes per run
(about 63 to 66 instead of about 54). Every journey would still run in the same browsers and
device profiles either way.

## Decision

The owner's words:

> "keep four Playwright jobs and raise the internal line to 20 minutes. Do not add the six- or
> eight-job split. The tests are identical either way; it only buys faster feedback for more
> billed minutes, which I don't want now. No CLAUDE.md change for this."

> "Lighthouse: keep 'best of two runs'; the 0.86 to 0.92 swing on unchanged code is flaky
> scoring, not a regression."

> "slow the burn. One push per fix round, no re-running green runs, and keep reporting
> job-minutes in every status note. A spending cap is set; stop and tell me if a run is
> refused for billing."

## Consequences

- Playwright runs in four jobs: desktop with the fixture server and Lighthouse; mobile with the
  fixture server; the runner in Chromium on desktop and mobile; the runner in Firefox and
  WebKit. The architect's eight-job rulings on #151 are not adopted.
- The line is 20 minutes. A job that passes 20 minutes on a real run is split, never trimmed and
  never retried. A split adds billed minutes, so it is the owner's to approve (plan 11.8).
- `CLAUDE.md` is unchanged and still says "three parallel jobs", on the owner's instruction. The
  mismatch with the four-job workflow is to be raised with the owner.
- Lighthouse keeps judging each address by the best of its two runs.
- Every status note reports the Actions job-minutes used. There is one push per fix round, and a
  green run is never re-run.
- A run refused for billing is a hard stop: stop and tell the owner.
