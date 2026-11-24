import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Source rules for e2e/runner.spec.ts. Each guards a flake that qa reproduced (PR #81): a
// rule removed by a later edit would bring it back, and only now and then, so nothing
// else would notice in time.
const spec = readFileSync(path.resolve(import.meta.dirname, "../e2e/runner.spec.ts"), "utf8");

/** The problems with a spec's text; empty when both rules hold. */
function runnerSpecProblems(text: string): string[] {
  const problems: string[] = [];
  // 1. A route handler still fetching for a late worker when a test ends failed the test
  //    after it passed ("Response has been disposed", "Test ended"). Every test lets go of
  //    its routes at the end: a file-level afterEach, outside any describe.
  const hook =
    /^test\.afterEach\(async \(\{ page \}\) => \{\n {2}await page\.unrouteAll\(\{ behavior: "ignoreErrors" \}\);\n\}\);$/m;
  if (!hook.test(text)) problems.push("no file-level afterEach that unroutes every test's routes");
  // 2. With the clock installed but running, the real time a journey spent waiting counted
  //    toward the page's timers, and a jump of 59 seconds crossed a 60-second limit. Every
  //    installed clock is paused before the journey's first jump.
  for (const [index, install] of [...text.matchAll(/page\.clock\.install\(/g)].entries()) {
    const after = text.slice(install.index);
    const pause = after.search(/page\.clock\.pauseAt\(/);
    const jump = after.search(/page\.clock\.(fastForward|runFor|setSystemTime)\(/);
    if (pause < 0 || (jump >= 0 && jump < pause))
      problems.push(`clock ${index + 1}: not paused before it is moved`);
  }
  return problems;
}

describe("e2e/runner.spec.ts", () => {
  it("lets go of every test's routes, and pauses every clock it installs before moving it", () => {
    expect(runnerSpecProblems(spec)).toEqual([]);
    // The second rule has something to look at.
    expect(spec).toContain("page.clock.install(");
  });

  it.each([
    [
      "the afterEach removed",
      (text: string) => text.replace(/^test\.afterEach\([\s\S]*?\n\}\);\n/m, ""),
      "no file-level afterEach that unroutes every test's routes",
    ],
    [
      "the afterEach no longer unrouting",
      (text: string) =>
        text.replace('await page.unrouteAll({ behavior: "ignoreErrors" });\n});', "});"),
      "no file-level afterEach that unroutes every test's routes",
    ],
    [
      "the clock no longer paused",
      (text: string) => text.replace(/await page\.clock\.pauseAt\([^;]*;/, ""),
      "clock 1: not paused before it is moved",
    ],
  ])("notices %s", (_, mutate, problem) => {
    const mutated = mutate(spec);
    expect(mutated, "the mutation changed something").not.toBe(spec);
    expect(runnerSpecProblems(mutated)).toContain(problem);
  });
});
