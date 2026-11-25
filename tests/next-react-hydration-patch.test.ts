import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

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

// Only review stands between a change to a patch and every visitor's browser (decision 0016:
// any change under patches/ or to patchedDependencies gets a security audit). Pinning the set
// of patches and the hash of each one here makes every such change a visible, named edit.
const PATCHES: Record<string, { file: string; sha256: string }> = {
  "next@15.5.29": {
    file: "patches/next@15.5.29.patch",
    sha256: "d7aaa444c8605fae1428c9bbe1f6049297a8b31e77c16192eeb8078b3b73c5dc",
  },
};

/** The `patchedDependencies` entries of a pnpm YAML file (pnpm-workspace.yaml, the lock file). */
function patchedDependencies(yaml: string): Record<string, string> {
  const lines = yaml.split("\n");
  const start = lines.indexOf("patchedDependencies:");
  expect(start, "a patchedDependencies block").toBeGreaterThanOrEqual(0);
  const entries: Record<string, string> = {};
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(#.*)?$/.test(line)) continue;
    const entry = /^ {2}['"]?([^'":\s]+)['"]?:\s*(\S+)\s*$/.exec(line);
    if (!entry) {
      // Anything else indented under the block is a shape this reader does not know.
      expect(line, "an unexpected line in patchedDependencies").toMatch(/^\S/);
      break;
    }
    entries[entry[1] ?? ""] = entry[2] ?? "";
  }
  return entries;
}

describe("the dependency patches are exactly the pinned ones", () => {
  const sha256 = (file: string) =>
    createHash("sha256")
      .update(readFileSync(path.join(root, file)))
      .digest("hex");

  it("pnpm-workspace.yaml names exactly the pinned patches", () => {
    const workspace = patchedDependencies(
      readFileSync(path.join(root, "pnpm-workspace.yaml"), "utf8"),
    );
    expect(workspace).toEqual(
      Object.fromEntries(Object.entries(PATCHES).map(([name, { file }]) => [name, file])),
    );
  });

  it("each patch file has its pinned hash, and patches/ holds nothing else", () => {
    for (const { file, sha256: pinned } of Object.values(PATCHES))
      expect(sha256(file), file).toBe(pinned);
    expect(
      readdirSync(path.join(root, "patches"))
        .map((name) => `patches/${name}`)
        .sort(),
    ).toEqual(
      Object.values(PATCHES)
        .map(({ file }) => file)
        .sort(),
    );
  });

  it("the lock file records the same patches with the same hashes", () => {
    const lock = patchedDependencies(readFileSync(path.join(root, "pnpm-lock.yaml"), "utf8"));
    expect(lock).toEqual(
      Object.fromEntries(Object.entries(PATCHES).map(([name, { sha256 }]) => [name, sha256])),
    );
  });
});

// The patch covers Next's stable React DOM only. Next switches every page to its experimental
// React builds, which are not patched, when the config turns on one of the features that
// next/dist/lib/needs-experimental-react.js lists. None may be on.
describe("next.config.ts turns on no feature that selects Next's unpatched experimental React", () => {
  const nextDir = path.dirname(require.resolve("next/package.json"));
  const selector = readFileSync(path.join(nextDir, "dist/lib/needs-experimental-react.js"), "utf8");

  /** The features the installed Next checks, read from its own code; fails on any other shape. */
  function experimentalReactFeatures(): string[] {
    // The whole function, exactly: anything else it might check would be missed here.
    const read =
      /function needsExperimentalReact\(config\) \{\s*const \{ ([\w, ]+) \} = config\.experimental \|\| \{\};\s*return Boolean\(([\w |]+)\);\s*\}/.exec(
        selector,
      );
    expect(read, "needs-experimental-react.js has the shape this test reads").not.toBeNull();
    const destructured = (read?.[1] ?? "").split(",").map((name) => name.trim());
    const returned = (read?.[2] ?? "").split("||").map((name) => name.trim());
    expect(returned).toEqual(destructured);
    return destructured;
  }

  it("reads the list from the installed Next", () => {
    expect(experimentalReactFeatures()).toEqual([
      "ppr",
      "taint",
      "viewTransition",
      "routerBFCache",
    ]);
  });

  it("none of them is on, and Next's own check agrees", async () => {
    const { default: config } = await import("../next.config");
    const experimental: Record<string, unknown> = { ...config.experimental };
    for (const feature of experimentalReactFeatures())
      expect(experimental[feature], feature).toBeFalsy();
    const { needsExperimentalReact } = require(
      path.join(nextDir, "dist/lib/needs-experimental-react.js"),
    ) as { needsExperimentalReact: (c: typeof config) => boolean };
    expect(needsExperimentalReact(config)).toBe(false);
  });
});
