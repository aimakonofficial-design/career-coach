import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Issue #111 (decision 0016): the React that Next ships resumed a suspended element during
// hydration from the wrong place in the document and failed with error #418. The fix,
// facebook/react#35494, is backported by patches/next@15.5.29.patch until a Next release
// ships it. These are the builds of React DOM's client that the app can load: the browser
// bundle (production), `next dev` (development) and `next build --profile` (profiling).
const require = createRequire(import.meta.url);
const reactDom = path.join(
  path.dirname(require.resolve("next/package.json")),
  "dist/compiled/react-dom/cjs",
);
const builds = [
  "react-dom-client.production.js",
  "react-dom-client.development.js",
  "react-dom-profiling.profiling.js",
  "react-dom-profiling.development.js",
];

describe("the React DOM that Next ships restores the hydration cursor before replaying an element", () => {
  it.each(builds)("%s", (file) => {
    const source = readFileSync(path.join(reactDom, file), "utf8");

    // The replay of a host component (tag 5) restores the cursor before it begins again.
    expect(source).toMatch(
      /case 5:\s*resetHooksOnUnwind\((\w+)\);\s*popHydrationStateOnInterruptedWork\(\1\);\s*default:/,
    );
    // And the restore puts the cursor back on the element's own node.
    const restore = source.slice(source.indexOf("function popHydrationStateOnInterruptedWork("));
    expect(restore).toMatch(/^function popHydrationStateOnInterruptedWork\(fiber\) \{/);
    expect(restore.slice(0, 1200)).toMatch(/nextHydratableInstance = fiber\.stateNode/);
  });
});
