import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Source rules for the runner's spec files (e2e/runner*.spec.ts). Each guards a flake that
// qa reproduced (PR #81): a rule removed by a later edit would bring it back, and only now
// and then, so nothing else would notice in time.
const e2e = path.resolve(import.meta.dirname, "../e2e");
const files = readdirSync(e2e)
  .filter((name) => /^runner[\w-]*\.spec\.ts$/.test(name))
  .sort();
const read = (name: string) => readFileSync(path.join(e2e, name), "utf8");
const spec = read("runner.spec.ts");

/** The text without comment lines: a rule must be met by code, not by a comment quoting it. */
const code = (text: string) =>
  text
    .split("\n")
    .map((line) => (/^\s*(\/\/|\/?\*)/.test(line) ? "" : line))
    .join("\n");

/** The problems with a spec's text; empty when both rules hold. */
function runnerSpecProblems(text: string): string[] {
  const source = code(text);
  const problems: string[] = [];
  // 1. A route handler still fetching for a late worker when a test ends failed the test
  //    after it passed ("Response has been disposed", "Test ended"). Every test lets go of
  //    its routes at the end: a file-level afterEach, outside any describe.
  const hook =
    /^test\.afterEach\(async \(\{ page \}\) => \{\n {2}await page\.unrouteAll\(\{ behavior: "ignoreErrors" \}\);\n\}\);$/m;
  if (!hook.test(source))
    problems.push("no file-level afterEach that unroutes every test's routes");
  // 2. With the clock installed but running, the real time a journey spent waiting counted
  //    toward the page's timers, and a jump of 59 seconds crossed a 60-second limit. Every
  //    installed clock is paused before the journey's first jump, and not resumed before it.
  for (const [index, install] of [...source.matchAll(/page\.clock\.install\(/g)].entries()) {
    const after = source.slice(install.index);
    const pause = after.search(/page\.clock\.pauseAt\(/);
    const jump = after.search(/page\.clock\.(fastForward|runFor|setSystemTime)\(/);
    if (pause < 0 || (jump >= 0 && jump < pause))
      problems.push(`clock ${index + 1}: not paused before it is moved`);
    else if (jump >= 0 && after.slice(pause, jump).includes("page.clock.resume("))
      problems.push(`clock ${index + 1}: resumed before it is moved`);
  }
  return problems;
}

describe("e2e/runner*.spec.ts", () => {
  it("every runner spec file lets go of every test's routes, and pauses every clock it installs before moving it", () => {
    expect(files).toEqual([
      "runner-lesson.spec.ts",
      "runner-probe-control.spec.ts",
      "runner-probe.spec.ts",
      "runner-wheels.spec.ts",
      "runner.spec.ts",
    ]);
    for (const name of files) expect(runnerSpecProblems(read(name)), name).toEqual([]);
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
      "the afterEach only quoted in a comment",
      (text: string) =>
        text.replace(/^test\.afterEach\([\s\S]*?\n\}\);\n/m, (hook) =>
          hook
            .split("\n")
            .map((line) => (line ? `// ${line}` : line))
            .join("\n"),
        ),
      "no file-level afterEach that unroutes every test's routes",
    ],
    [
      "the clock no longer paused",
      (text: string) => text.replace(/await page\.clock\.pauseAt\([^;]*;/, ""),
      "clock 1: not paused before it is moved",
    ],
    [
      "the pause only in a comment",
      (text: string) =>
        text.replace(/await page\.clock\.pauseAt\(/, "// await page.clock.pauseAt("),
      "clock 1: not paused before it is moved",
    ],
    [
      "the clock resumed between the pause and the first jump",
      (text: string) =>
        text.replace(/(await page\.clock\.pauseAt\([^;]*;)/, "$1\n    await page.clock.resume();"),
      "clock 1: resumed before it is moved",
    ],
  ])("notices %s", (_, mutate, problem) => {
    const mutated = mutate(spec);
    expect(mutated, "the mutation changed something").not.toBe(spec);
    expect(runnerSpecProblems(mutated)).toContain(problem);
  });

  it("a resume after the first jump is fine, and a comment that names one is not code", () => {
    expect(runnerSpecProblems(spec)).toEqual([]);
    const commented = spec.replace(
      /(await page\.clock\.pauseAt\([^;]*;)/,
      "$1\n    // page.clock.resume( would be wrong here",
    );
    expect(commented).not.toBe(spec);
    expect(runnerSpecProblems(commented)).toEqual([]);
  });
});
