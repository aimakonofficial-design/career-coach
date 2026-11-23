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

  it("checks only the projects it is given, and refuses none or an unknown one", () => {
    const tests = everywhere();
    tests[3] = test("runner-webkit", "skipped");
    expect(skippedRunnerTests(report([tests]), ["desktop", "mobile"])).toEqual([]);
    expect(skippedRunnerTests(report([tests]), ["runner-firefox", "runner-webkit"])).toEqual([
      "runner-webkit › /dev/runner › case 0: skipped",
    ]);
    expect(skippedRunnerTests(report([everywhere()]), [])).toEqual(["no projects named"]);
    expect(skippedRunnerTests(report([everywhere()]), ["desktop", "runner-chrome"])).toEqual([
      "unknown projects: runner-chrome",
    ]);
  });

  it("as a command: exit 0 when clean, 1 with the list when not, 1 when the report is missing", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "skipped-"));
    const script = path.resolve(import.meta.dirname, "../scripts/ci/no-skipped-runner-tests.ts");
    const runWith = (file: string, projects = [...RUNNER_PROJECTS]) =>
      spawnSync(process.execPath, ["--import", "tsx", script, file, ...projects], {
        encoding: "utf8",
      });

    const clean = path.join(dir, "clean.json");
    writeFileSync(clean, JSON.stringify(report([everywhere()])));
    const ok = runWith(clean);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain("desktop, mobile, runner-firefox, runner-webkit");
    expect(runWith(clean, []).status).toBe(1);

    const skipped = path.join(dir, "skipped.json");
    writeFileSync(skipped, JSON.stringify(report([everywhere("skipped")])));
    const bad = runWith(skipped);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("runner-firefox › /dev/runner › case 0: skipped");

    expect(runWith(path.join(dir, "absent.json")).status).toBe(1);
  });
});

/** The text of a job of ci.yml: from its key to the next job's. */
const ci = readFileSync(path.resolve(import.meta.dirname, "../.github/workflows/ci.yml"), "utf8");
function job(id: string): string {
  const start = ci.indexOf(`\n  ${id}:\n`);
  expect(start, id).toBeGreaterThan(0);
  const next = ci.slice(start + 1).search(/\n {2}[\w-]+:\n/);
  return next < 0 ? ci.slice(start) : ci.slice(start, start + 1 + next);
}

// Plan 11.8: past 15 minutes the journeys are split into parallel jobs, never trimmed.
// With Firefox and WebKit the one job took 21.5 minutes, so it is two.
describe("the Playwright jobs", () => {
  const chromium = job("e2e");
  const engines = job("e2e-engines");
  const config = readFileSync(path.resolve(import.meta.dirname, "../playwright.config.ts"), "utf8");
  const check = (projects: string) =>
    `run: pnpm exec tsx scripts/ci/no-skipped-runner-tests.ts .tmp/e2e-results.json ${projects}\n`;

  it("Chromium's job runs the desktop and mobile projects, then checks them, then Lighthouse", () => {
    expect(chromium).toContain("- run: pnpm exec playwright install --with-deps chromium\n");
    const run = chromium.indexOf("- run: pnpm test:e2e --project=desktop --project=mobile\n");
    expect(run).toBeGreaterThan(0);
    expect(chromium.indexOf(check("desktop mobile"))).toBeGreaterThan(run);
    expect(chromium).toContain("Lighthouse");
  });

  it("the engines' job installs Firefox and WebKit with their system dependencies, runs and checks their projects", () => {
    expect(engines).toContain("- run: pnpm exec playwright install --with-deps firefox webkit\n");
    const run = engines.indexOf(
      "- run: pnpm test:e2e --project=runner-firefox --project=runner-webkit\n",
    );
    expect(run).toBeGreaterThan(0);
    expect(engines.indexOf(check("runner-firefox runner-webkit"))).toBeGreaterThan(run);
    // It has the same database and migrations as the Chromium job: global setup needs it.
    expect(engines).toContain("image: postgres:16-alpine");
    expect(engines).toContain("- run: pnpm exec prisma migrate deploy\n");
  });

  it("between them the two jobs check all four projects, and run no other", () => {
    const named = [...ci.matchAll(/--project=([\w-]+)/g)].map((match) => match[1]).sort();
    expect(named).toEqual([...RUNNER_PROJECTS].sort());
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
