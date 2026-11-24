import { readFileSync } from "node:fs";
import path from "node:path";
import { buildCustomRoute } from "next/dist/lib/build-custom-route";
import { modifyRouteRegex } from "next/dist/lib/redirect-status";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { describe, expect, it } from "vitest";
import coreFiles from "../scripts/pyodide/core-files.json";

// next.config.ts sets `frame-ancestors 'none'` on every response but the runner's two
// scripts, whose route handlers set the worker's policy (a header set there would replace
// it). The exemption must be those two exact addresses and nothing that merely starts like
// them (qa on #92: a prefix left `/probe.mjs/x`, `/probe.mjsx` and `/probe.mjs.map` without
// the page policy, and every other test stayed green). This reads the rule from the file and
// matches it as Next does, both ways: the regex `buildCustomRoute` writes into the routes
// manifest the production server reads (next/dist/lib/build-custom-route.js), and the
// matcher of next/dist/server/lib/router-utils/filesystem.js; the two must agree.
const config = readFileSync(path.resolve(import.meta.dirname, "../next.config.ts"), "utf8");

/** The `source` of the rule that sets the page policy, as Next receives it. */
function pagePolicySource(text: string): string {
  const rule =
    /\{\s*(?:\/\/[^\n]*\n\s*)*source: `([^`]+)`,\s*headers: \[\{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" \}\]/.exec(
      text,
    );
  if (!rule?.[1]) throw new Error("no frame-ancestors rule found in next.config.ts");
  const version = coreFiles.version.replaceAll(".", "\\.");
  // The file's template literal, evaluated: `${version}` and the doubled backslashes.
  return rule[1].replaceAll("${version}", version).replaceAll("\\\\", "\\");
}

/** Whether the page policy is set on this address; both of Next's matchers must agree. */
function carriesPagePolicy(text: string, address: string): boolean {
  const source = pagePolicySource(text);
  const match = getPathMatch(source, {
    strict: true,
    removeUnnamedParams: true,
    regexModifier: (regex) => modifyRouteRegex(regex),
    sensitive: false,
  });
  const built = buildCustomRoute("header", { source, headers: [] });
  const byManifest = new RegExp(built.regex, "i").test(address);
  const byMatcher = match(address) !== false;
  expect(byManifest, `the two matchers disagree on ${address}`).toBe(byMatcher);
  return byMatcher;
}

const v = coreFiles.version;
const exempt = [
  `/runner/${v}/worker.mjs`,
  `/runner/${v}/worker.mjs/`,
  `/runner/${v}/probe.mjs`,
  `/runner/${v}/probe.mjs/`,
];
const notExempt = [
  `/runner/${v}/probe.mjs/x`,
  `/runner/${v}/worker.mjs/x`,
  `/runner/${v}/probe.mjsx`,
  `/runner/${v}/worker.mjsx`,
  `/runner/${v}/probe.mjs.map`,
  `/runner/${v}/worker.mjs.map`,
  `/runner/${v}/probe`,
  `/runner/${v}/other.mjs`,
  "/runner/latest/probe.mjs",
  "/en/dev/runner",
  "/api/health",
];

describe("the page policy's exemption in next.config.ts", () => {
  it("is the runner's two scripts at their exact addresses, and nothing that only starts like them", () => {
    for (const address of exempt) expect(carriesPagePolicy(config, address), address).toBe(false);
    for (const address of notExempt) expect(carriesPagePolicy(config, address), address).toBe(true);
  });

  it("notices the exemption widened to a prefix (qa's mutation on #92)", () => {
    const widened = config.replace("(?:worker|probe)\\\\.mjs/?$", "(?:worker|probe)");
    expect(widened, "the mutation changed something").not.toBe(config);
    const leaks = notExempt.filter((address) => !carriesPagePolicy(widened, address));
    expect(leaks).toEqual([
      `/runner/${v}/probe.mjs/x`,
      `/runner/${v}/worker.mjs/x`,
      `/runner/${v}/probe.mjsx`,
      `/runner/${v}/worker.mjsx`,
      `/runner/${v}/probe.mjs.map`,
      `/runner/${v}/worker.mjs.map`,
      `/runner/${v}/probe`,
    ]);
  });
});
