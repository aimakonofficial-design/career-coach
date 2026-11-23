import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RUNNER_PROJECTS, skippedRunnerTests } from "../scripts/ci/no-skipped-runner-tests";

// Plan phase 2, section 11.4: after the Playwright run, CI fails if any runner test was
// skipped in any of the four projects. This is the check, read against reports shaped as
// Playwright's JSON reporter writes them.

type Test = {
  projectName: string;
  status: string;
  expectedStatus?: string;
  results?: { status: string }[];
};
const test = (projectName: string, status = "expected", extra: Partial<Test> = {}): Test => ({
  projectName,
  status,
  expectedStatus: "passed",
  results: [{ status: status === "skipped" ? "skipped" : "passed" }],
  ...extra,
});
const everywhere = (status = "expected") => RUNNER_PROJECTS.map((name) => test(name, status));
/** A report of the runner's spec, its specs nested in a describe, plus another file. */
const report = (runner: Test[][], other: Test[] = [test("desktop", "skipped")]) => ({
  suites: [
    {
      title: "runner.spec.ts",
      file: "runner.spec.ts",
      specs: [],
      suites: [
        {
          title: "/dev/runner",
          file: "runner.spec.ts",
          specs: runner.map((tests, i) => ({ title: `case ${i}`, file: "runner.spec.ts", tests })),
        },
      ],
    },
    {
      title: "auth.spec.ts",
      file: "auth.spec.ts",
      specs: [{ title: "elsewhere", file: "auth.spec.ts", tests: other }],
    },
  ],
});

describe("no runner test is skipped", () => {
  it("names the four projects", () => {
    expect([...RUNNER_PROJECTS].sort()).toEqual([
      "desktop",
      "mobile",
      "runner-firefox",
      "runner-webkit",
    ]);
  });

  it("passes when every runner test ran in all four projects (skips in other files are not its business)", () => {
    expect(skippedRunnerTests(report([everywhere(), everywhere("flaky")]))).toEqual([]);
  });

  it("names a runner test that was skipped, in which project", () => {
    const tests = everywhere();
    tests[3] = test("runner-webkit", "skipped");
    expect(skippedRunnerTests(report([everywhere(), tests]))).toEqual([
      "runner-webkit › /dev/runner › case 1: skipped",
    ]);
  });

  it("counts a test marked to be skipped, or with any skipped attempt, as skipped", () => {
    const marked = everywhere();
    marked[0] = test("desktop", "expected", { expectedStatus: "skipped" });
    const attempt = everywhere();
    attempt[1] = test("mobile", "expected", {
      results: [{ status: "skipped" }, { status: "passed" }],
    });
    expect(skippedRunnerTests(report([marked, attempt]))).toEqual([
      "desktop › /dev/runner › case 0: skipped",
      "mobile › /dev/runner › case 1: skipped",
    ]);
  });

  it("a test that is missing from a project fails too: not run is not passed", () => {
    const tests = everywhere().filter((entry) => entry.projectName !== "runner-firefox");
    expect(skippedRunnerTests(report([everywhere(), tests]))).toEqual([
      "runner-firefox › /dev/runner › case 1: not run",
    ]);
  });

  it("a report with no runner tests at all fails: the check must be looking at something", () => {
    expect(skippedRunnerTests(report([]))).toEqual(["runner.spec.ts: no tests in the report"]);
    expect(skippedRunnerTests({})).toEqual(["runner.spec.ts: no tests in the report"]);
  });

  it("as a command: exit 0 when clean, 1 with the list when not, 1 when the report is missing", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "skipped-"));
    const script = path.resolve(import.meta.dirname, "../scripts/ci/no-skipped-runner-tests.ts");
    const runWith = (file: string) =>
      spawnSync(process.execPath, ["--import", "tsx", script, file], { encoding: "utf8" });

    const clean = path.join(dir, "clean.json");
    writeFileSync(clean, JSON.stringify(report([everywhere()])));
    const ok = runWith(clean);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain("4 projects");

    const skipped = path.join(dir, "skipped.json");
    writeFileSync(skipped, JSON.stringify(report([everywhere("skipped")])));
    const bad = runWith(skipped);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("runner-firefox › /dev/runner › case 0: skipped");

    expect(runWith(path.join(dir, "absent.json")).status).toBe(1);
  });
});

describe("the Playwright job", () => {
  const ci = readFileSync(path.resolve(import.meta.dirname, "../.github/workflows/ci.yml"), "utf8");
  const e2e = ci.slice(ci.indexOf("\n  e2e:\n"), ci.indexOf("\n  security:\n"));
  const config = readFileSync(path.resolve(import.meta.dirname, "../playwright.config.ts"), "utf8");

  it("installs the three engines with their system dependencies", () => {
    expect(e2e).toContain(
      "- run: pnpm exec playwright install --with-deps chromium firefox webkit\n",
    );
  });

  it("checks the JSON report for skipped runner tests after the run", () => {
    const run = e2e.indexOf("- run: pnpm test:e2e\n");
    const check = e2e.indexOf(
      "run: pnpm exec tsx scripts/ci/no-skipped-runner-tests.ts .tmp/e2e-results.json\n",
    );
    expect(run).toBeGreaterThan(0);
    expect(check).toBeGreaterThan(run);
    expect(config).toContain('E2E_RESULTS = ".tmp/e2e-results.json"');
    expect(config).toContain('["json", { outputFile: E2E_RESULTS }]');
  });

  it("has the two runner projects, each limited to the runner's spec", () => {
    for (const [name, device] of [
      ["runner-firefox", "Desktop Firefox"],
      ["runner-webkit", "Desktop Safari"],
    ]) {
      expect(config).toMatch(
        new RegExp(
          `name: "${name}",\\s*testMatch: "runner\\.spec\\.ts",\\s*use: \\{ \\.\\.\\.devices\\["${device}"\\] \\}`,
        ),
      );
    }
  });
});
