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
Next 15.5.29 does not have it: its React DOM client builds, as installed, have no
`popHydrationStateOnInterruptedWork`, and its React is the canary of 2025-08-18, older than the
fix. 15.5.29 is the newest Next 15 release as of 2026-11-25 (published 2026-11-03); checked with
`pnpm view next time --json`, a read of the npm registry's public metadata, filtered to the
versions that start with `15.`. Earlier 15.x releases were not inspected one by one. Whether a
Next 16 release has the fix was not checked. Next 15 is the framework that `docs/SPEC.md`
section 7 names, and changing it is the owner's decision, not a bug fix.

Working around it in our code does not reach the cause: the 3200-character rule makes such
references in any long page (the course and lesson pages have them from that rule alone),
so no rule for our components can rule them out.

## Decision

`patches/next@15.5.29.patch` (pnpm `patchedDependencies`) backports the change of #35494 to the
four client builds of React DOM in Next: production, development, and the two profiling ones.
It adds `popHydrationStateOnInterruptedWork` and calls it where the work loop replays a host
component, as upstream does. One line of upstream's function is left out: its first statement,
`if (!supportsHydration) return;`. That constant does not exist in the compiled React DOM builds
(none of the four mentions it; React DOM's host config sets it to `true`, so the compiler most
likely folded it away), so the line could not be kept as written, and for React DOM it would
never return early.

Not patched:

- Next's experimental React builds. Next switches to them when `next.config.ts` turns on one of
  the features listed in `next/dist/lib/needs-experimental-react.js` (in 15.5.29: `ppr`, `taint`,
  `viewTransition`, `routerBFCache`). A unit test fails if one is turned on.
- The pages router's React DOM: the `react-dom` 19.1.0 of `package.json`, bundled into
  `framework-*.js` and used for Next's own `/_error` page. This project has no pages-router page.

Only review stands between a later change to the patch and every visitor's browser. Any change
under `patches/` or to `patchedDependencies` therefore gets a security audit, and
`tests/next-react-hydration-patch.test.ts` pins the set of patches and each file's sha256, so such
a change cannot pass without a visible, named edit of that test.

## Consequences

- With the patch, the same probe gives 0 errors in 160 loads on sign-in, home, check-email, a
  course page, a lesson page and `/dev/runner`.
- Qa measured independently, on a laptop, with the production build on the test stage and many
  browser clients at once: Chromium desktop 202 errors in 3344 loads before, 0 in 3344 after;
  Chromium mobile 46 in 1144 before, 0 after; Firefox 7 in 2056 before, 0 after; WebKit 0 before
  and after. Under `next dev` it did not reproduce.
- `e2e/hydration.spec.ts` loads sign-in (en, ru, uz) signed out and a course page and a lesson
  page signed in, from several contexts at once, on desktop and mobile, and fails on any page or
  console error. Its numbers before and after the patch are in pull request #113.
- `tests/next-react-hydration-patch.test.ts` checks that the restore is in all four patched
  builds. It is also what catches an install without the patch, for instance after a lock file
  was edited by hand to agree with a wrong patch key.
- The patch names Next 15.5.29. Whoever changes the Next version checks whether the new Next has
  the fix: `popHydrationStateOnInterruptedWork` present in its React DOM client builds, or its
  React built from React's main branch after 2026-01-13. Then remove the patch and its entry in
  `pnpm-workspace.yaml`; otherwise port it again. A React compiled upstream may be shaped
  differently from this port, so the unit test may need adjusting either way.

Not verified:

- CI has not run this change (GitHub Actions did not start jobs at the time).
- Upstream's regression tests for #35494 were not run against the patched build.
- That the hydration code around the fix in the 2025-08-18 canary is the same as upstream's at
  the fix. The patched builds were read around the change, not compared line by line.
- Behaviour on CI runners: all numbers above are from laptops.
- The pages router's React DOM (above) is unpatched; whether it can hit the same bug on
  `/_error` was not checked.
