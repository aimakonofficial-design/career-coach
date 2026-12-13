import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestCase, TestResult } from "@playwright/test/reporter";
import { afterAll, describe, expect, it } from "vitest";
import DurationsReporter, { durationSummary } from "../scripts/ci/durations-reporter";

// Plan item CI5: the Playwright jobs print each test's duration and the fifteen slowest, so
// the owner can see where a job's time goes. Nothing reads these lines: the gates read the
// JSON report, and this reporter must neither change it nor the run's exit code.

const row = (project: string, title: string, ms: number, status = "passed") => ({
  project,
  title,
  ms,
  status,
});

describe("the durations summary", () => {
  it("prints the time before the first test, each project's total and the slowest tests first", () => {
    const rows = [
      row("desktop", "a.spec.ts › one", 1_000),
      row("fixture-desktop", "b.fixture.spec.ts › two", 30_000, "failed"),
      row("desktop", "a.spec.ts › three", 2_500),
    ];
    expect(durationSummary({ rows, setupMs: 68_400, testsMs: 40_000, afterMs: 1_200 }, 2)).toEqual([
      "Durations (plan item CI5)",
      "  before the first test (build, both servers, global setup): 68.4s",
      "  from the first test's start to the last one's end: 40.0s",
      "  after the last test (teardown, servers stopped): 1.2s",
      "  desktop: 2 tests, 3.5s",
      "  fixture-desktop: 1 test, 30.0s",
      "  all projects: 3 tests, 33.5s",
      "The 2 slowest tests:",
      "   1.   30.0s  failed  fixture-desktop › b.fixture.spec.ts › two",
      "   2.    2.5s  passed  desktop › a.spec.ts › three",
    ]);
  });

  it("says so when no test ran, and leaves out times it does not know", () => {
    expect(durationSummary({ rows: [], setupMs: null, testsMs: null, afterMs: null })).toEqual([
      "Durations (plan item CI5)",
      "  all projects: 0 tests, 0.0s",
      "The 0 slowest tests:",
    ]);
  });
});

/** A test case as the reporter sees it: only what it reads. */
const testCase = (project: string, titles: string[]) =>
  ({
    titlePath: () => ["", project, ...titles],
    parent: { project: () => ({ name: project }) },
  }) as unknown as TestCase;
const result = (duration: number, status: TestResult["status"], retry = 0) =>
  ({ duration, status, retry }) as TestResult;

describe("the durations reporter", () => {
  it("prints a line per test as it ends and the summary at the end, timed from its own start", () => {
    const lines: string[] = [];
    let clock = 0;
    const reporter = new DurationsReporter({ now: () => clock, write: (line) => lines.push(line) });
    clock = 71_000;
    reporter.onTestBegin();
    clock = 75_000;
    reporter.onTestEnd(testCase("mobile", ["a.spec.ts", "group", "one"]), result(4_000, "passed"));
    reporter.onTestEnd(testCase("mobile", ["a.spec.ts", "two"]), result(500, "timedOut", 1));
    clock = 77_000;
    expect(reporter.onEnd()).toBeUndefined();
    expect(lines.slice(0, 2)).toEqual([
      "[duration]    4.0s  passed  mobile › a.spec.ts › group › one",
      "[duration]    0.5s  timedOut (retry 1)  mobile › a.spec.ts › two",
    ]);
    expect(lines.slice(2, 6)).toEqual([
      "Durations (plan item CI5)",
      "  before the first test (build, both servers, global setup): 71.0s",
      "  from the first test's start to the last one's end: 4.0s",
      "  after the last test (teardown, servers stopped): 2.0s",
    ]);
    expect(lines).toContain("  mobile: 2 tests, 4.5s");
  });

  it("never throws into Playwright, whatever goes wrong in it (a throw would fail the run)", () => {
    const failing = new DurationsReporter({
      write: () => {
        throw new Error("stdout closed");
      },
    });
    const broken = {} as TestCase;
    expect(() => failing.onTestBegin()).not.toThrow();
    expect(() => failing.onTestEnd(broken, {} as TestResult)).not.toThrow();
    expect(() => failing.onEnd()).not.toThrow();
    expect(failing.onEnd()).toBeUndefined();
    expect(failing.printsToStdio()).toBe(false);
  });

  it("is in the CI reporters of playwright.config.ts, after the JSON report", () => {
    const config = readFileSync(
      path.resolve(import.meta.dirname, "../playwright.config.ts"),
      "utf8",
    );
    expect(config).toContain(
      '["json", { outputFile: E2E_RESULTS }],\n        ["./scripts/ci/durations-reporter.ts"],\n      ]\n    : "list",',
    );
  });
});

// A real Playwright run, without a browser: the JSON report and the exit code are the same
// with and without the reporter, and the summary is printed when a test fails.
describe("the durations reporter in a real Playwright run", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const dir = path.join(root, ".tmp", `ci5-durations-${process.pid}`);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const reporterPath = path.join(root, "scripts/ci/durations-reporter.ts");

  // Both configurations of a case sit next to the same spec file, so the reports can match.
  function run(name: string, specs: string, config: string, extra: string) {
    const caseDir = path.join(dir, name);
    mkdirSync(caseDir, { recursive: true });
    writeFileSync(
      path.join(caseDir, "a.spec.ts"),
      `import { test, expect } from "@playwright/test";\n${specs}`,
    );
    const configFile = path.join(caseDir, `${config}.config.ts`);
    writeFileSync(
      configFile,
      `export default { testDir: ".", workers: 1, retries: 0, projects: [{ name: "p" }], reporter: [["json", { outputFile: "${config}.json" }]${extra}] };\n`,
    );
    const out = spawnSync(
      process.execPath,
      [path.join(root, "node_modules/@playwright/test/cli.js"), "test", "--config", configFile],
      { cwd: root, encoding: "utf8", env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: "" } },
    );
    // Everything but the configuration (it names the reporters) and the clock's readings.
    const report = JSON.parse(
      readFileSync(path.join(caseDir, `${config}.json`), "utf8"),
      (key, value) => (["config", "startTime", "duration"].includes(key) ? undefined : value),
    ) as unknown;
    return { status: out.status, stdout: out.stdout, report };
  }

  const specs =
    'test("passes", () => expect(1).toBe(1));\ntest("fails", () => expect(1).toBe(2));\n';
  const withIt = `, [${JSON.stringify(reporterPath)}]`;

  it("leaves the JSON report and the failing exit code as they were, and prints the summary", () => {
    const plain = run("red", specs, "plain", "");
    const added = run("red", specs, "added", withIt);
    expect(plain.status).toBe(1);
    expect(added.status).toBe(1);
    expect(added.report).toEqual(plain.report);
    expect(JSON.stringify(added.report)).toContain('"status":"failed"');
    expect(added.stdout).toMatch(/\[duration\] +\d+\.\ds {2}failed {2}p › a\.spec\.ts › fails/);
    expect(added.stdout).toContain("The 2 slowest tests:");
    expect(plain.stdout).not.toContain("Durations (plan item CI5)");
  }, 60_000);

  it("keeps a green run green when its own output fails", () => {
    const green = 'test("passes", () => expect(1).toBe(1));\n';
    const failing = `, [${JSON.stringify(reporterPath)}, { write: () => { throw new Error("no stdout"); } }]`;
    const added = run("green", green, "added", withIt);
    expect(added.status).toBe(0);
    expect(added.stdout).toContain("Durations (plan item CI5)");
    const broken = run("green", green, "broken", failing);
    expect(broken.status).toBe(0);
    expect(broken.stdout).not.toContain("Durations (plan item CI5)");
  }, 60_000);
});
