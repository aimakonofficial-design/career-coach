# 0016: Next 15.5's React gets the hydration fix of facebook/react#35494 as a pnpm patch

Date: 2026-11-25. Status: accepted.

## Context

Issue #111: under parallel load, pages failed to hydrate with React error #418 and React then
rendered the whole document again on the client. Measured on a production build on the test
stage, four browser contexts at once, 160 loads per page: sign-in (signed out) 11 and 21 errors
in two runs, home 39 and 47, a course page 42, a lesson page 30; check-email and `/dev/runner` 0.
One browser alone gave 0 in 160 (measured by another implementer before this one).

The cause is a bug in the React DOM that Next 15.5 ships (`next/dist/compiled/react-dom`, a
19.2.0 canary of 2025-08-18; the app router uses it, not the `react-dom` in `package.json`).
The server sends a page's data in rows; parts of it come in later rows as lazy references (an
async server component such as `LocaleSwitcher`, the next-intl server `Link`, and any element
after the first 3200 characters of a row). Under load these rows reach the browser in a later
network chunk, after hydration has started. When such a reference is the child of an element,
hydration suspends inside that element; when the data then arrives, React replays the element,
but the hydration cursor has already moved to the element's first child, so React matches
`<header>` against the `<span>` inside it and throws #418. The development build's message
shows exactly that (`+ <header>`, `- <span className="font-semibold">`). Splitting a saved page's
HTML before the rows of the locale switcher reproduces it in about one load in five on one
browser; splitting before the server action's bound arguments does not.

React fixed this in facebook/react#35494 ("[Fiber] Correctly handle replaying when hydrating",
merged 2026-01-13): before replaying a host component, the cursor is put back on its own node.
No Next 15 release has it: 15.5.29 is the newest 15.x (npm tag `backport`), and its React is
older. Whether a Next 16 release has it was not checked; moving to Next 16 changes the stack
(decision 0001) and is not a bug fix.

Working around it in our code does not reach the cause: the 3200-character rule makes such
references in any long page (the course and lesson pages have them from that rule alone),
so no rule for our components can rule them out.

## Decision

`patches/next@15.5.29.patch` (pnpm `patchedDependencies`) backports the change of #35494 to the
four client builds of React DOM in Next: production, development, and the two profiling ones.
It adds `popHydrationStateOnInterruptedWork`, as upstream wrote it, and calls it where the work
loop replays a host component. The experimental React builds (used only with experimental Next
features this project does not turn on) are not patched.

## Consequences

- With the patch, the same probe gives 0 errors in 160 loads on sign-in, home, check-email, a
  course page, a lesson page and `/dev/runner`.
- `e2e/hydration.spec.ts` loads the public pages from six contexts at once on desktop and
  mobile; before the patch it failed in 10 of 10 runs. `tests/next-react-hydration-patch.test.ts`
  checks that the patched code is in all four builds.
- The patch names Next 15.5.29. Whoever changes the Next version checks whether the new Next's
  React has #35494 (the test above passes without the patch): if it does, remove the patch and
  its entry in `pnpm-workspace.yaml`; if not, port it again.
