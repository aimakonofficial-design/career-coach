import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { devices } from "@playwright/test";
import { describe, expect, it } from "vitest";
import playwrightConfig, { FIXTURE_SPECS, LESSON_SPECS, RUNNER_SPECS } from "../playwright.config";
import {
  checkRunnerReport,
  RUNNER_JOURNEYS,
  RUNNER_PROJECTS,
  runnerTestCounts,
  skippedRunnerTests,
  unpinnedRunnerTests,
} from "../scripts/ci/runner-skips";

// Plan phase 2, section 11.4: after the Playwright run, CI fails if any runner test was
// skipped in any of the four projects. This is the check, read against reports shaped as
// Playwright's JSON reporter writes them.

type Suite = { title: string; file: string; specs: Spec[]; suites?: Suite[] };
type Spec = { title: string; file: string; tests: Test[] };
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
const report = (
  runner: Test[][],
  other: Test[] = [test("desktop", "skipped")],
  startTime = new Date().toISOString(),
): Record<string, unknown> & { suites: Suite[] } => ({
  stats: { startTime },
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

/**
 * A report as Playwright writes it, holding each named journey ("file › describe › title")
 * once per project, in the files and describes its name says.
 */
function pinnedReport(status = "expected", names: readonly string[] = RUNNER_JOURNEYS) {
  const files = new Map<string, Suite>();
  for (const name of names) {
    const [file = "", ...rest] = name.split(" › ");
    const title = rest.pop() ?? "";
    let suite = files.get(file) ?? { title: file, file, specs: [], suites: [] };
    files.set(file, suite);
    for (const describe of rest) {
      const inner = suite.suites?.find((child) => child.title === describe);
      const next = inner ?? { title: describe, file, specs: [], suites: [] };
      if (!inner) suite.suites?.push(next);
      suite = next;
    }
    suite.specs.push({ title, file, tests: everywhere(status) });
  }
  return { stats: { startTime: new Date().toISOString() }, suites: [...files.values()] };
}

describe("the runner's journeys are the pinned ones (scripts/ci/runner-journeys.json)", () => {
  it("passes when each project ran exactly the pinned journeys, in every runner spec file", () => {
    expect(unpinnedRunnerTests(pinnedReport(), RUNNER_PROJECTS)).toEqual([]);
    expect(skippedRunnerTests(pinnedReport())).toEqual([]);
    // More than one file is read: the probe's journeys are in files of their own.
    const files = new Set(RUNNER_JOURNEYS.map((name) => name.split(" › ")[0]));
    expect([...files].sort()).toEqual([
      "runner-lesson.spec.ts",
      "runner-probe-control.spec.ts",
      "runner-probe.spec.ts",
      "runner-wheels.spec.ts",
      "runner.spec.ts",
    ]);
  });

  it("a journey deleted or renamed fails until the list is changed with it, naming it and the project", () => {
    const [first = "", ...rest] = RUNNER_JOURNEYS;
    const renamed = [`${first} (renamed)`, ...rest];
    expect(unpinnedRunnerTests(pinnedReport("expected", renamed), ["runner-webkit"])).toEqual([
      `runner-webkit › ${first}: missing (pinned in scripts/ci/runner-journeys.json)`,
      `runner-webkit › ${first} (renamed): not in scripts/ci/runner-journeys.json`,
    ]);
    expect(unpinnedRunnerTests(pinnedReport("expected", rest), ["runner-desktop"])).toEqual([
      `runner-desktop › ${first}: missing (pinned in scripts/ci/runner-journeys.json)`,
      `runner-desktop: ${rest.length} runner journeys ran, ${RUNNER_JOURNEYS.length} are pinned`,
    ]);
  });

  it("a journey moved to another file, or filtered out of one project, is noticed", () => {
    const moved = RUNNER_JOURNEYS.map((name, i) => (i === 0 ? `runner-moved.spec.ts › x` : name));
    expect(unpinnedRunnerTests(pinnedReport("expected", moved), ["runner-mobile"])).toContain(
      `runner-mobile › ${RUNNER_JOURNEYS[0]}: missing (pinned in scripts/ci/runner-journeys.json)`,
    );
    const filtered = pinnedReport();
    const spec = filtered.suites[0]?.suites?.[0]?.specs[0];
    if (spec) spec.tests = spec.tests.filter((entry) => entry.projectName !== "runner-firefox");
    expect(unpinnedRunnerTests(filtered, RUNNER_PROJECTS)).toEqual([
      `runner-firefox › ${RUNNER_JOURNEYS[0]}: missing (pinned in scripts/ci/runner-journeys.json)`,
      `runner-firefox: ${RUNNER_JOURNEYS.length - 1} runner journeys ran, ${RUNNER_JOURNEYS.length} are pinned`,
    ]);
  });

  it("files not named runner*.spec.ts are not its business", () => {
    const withOther = pinnedReport("expected", [...RUNNER_JOURNEYS, "lesson.spec.ts › a › b"]);
    expect(unpinnedRunnerTests(withOther, RUNNER_PROJECTS)).toEqual([]);
  });

  it("the committed list: no duplicate, every entry a runner spec's, and the journeys security named", () => {
    expect(new Set(RUNNER_JOURNEYS).size).toBe(RUNNER_JOURNEYS.length);
    for (const name of RUNNER_JOURNEYS) expect(name).toMatch(/^runner[\w-]*\.spec\.ts › .+ › .+$/);
    // The security agent's three (review of #81), the probe with its positive control, and the
    // server's 404 under /pyodide/ (security on #93).
    for (const required of [
      "runner.spec.ts › /dev/runner › the worker starts under its policy, passes its self-test, imports Pyodide and runs Python",
      "runner.spec.ts › /dev/runner › a worker served without its policy reports unsafe, loads no Pyodide and runs nothing",
      "runner.spec.ts › running code on /dev/runner › what a ready worker says about itself is not believed, before a Run or during one",
      "runner-probe.spec.ts › the probe of the worker's policy › under the policy only the control arrives: nothing else reaches a route, a listener or a response, the verdicts are the engine's pinned ones, and a Run still works",
      "runner-probe.spec.ts › the probe of the worker's policy › the server keeps a doubled slash, an encoded slash and dot segments under /pyodide/ in that folder: a 404, never /api/health",
      "runner-probe-control.spec.ts › the probe's positive control › with the policy taken off, every entry that can be reached is, and is seen arriving; the verdicts are the engine's pinned ones",
    ]) {
      expect(RUNNER_JOURNEYS).toContain(required);
    }
  });
});

describe("no runner test is skipped", () => {
  it("names the four projects", () => {
    expect([...RUNNER_PROJECTS].sort()).toEqual([
      "runner-desktop",
      "runner-firefox",
      "runner-mobile",
      "runner-webkit",
    ]);
  });

  it("passes when every runner test ran in all four projects (skips in other files are not its business)", () => {
    expect(skippedRunnerTests(report([everywhere(), everywhere()]))).toEqual([]);
  });

  // Security on #105: a pass is a pass at the first and only attempt, expected to pass. CI
  // has no retries, so "flaky" there means a retry configured in a spec; `test.fail()`
  // reports a failure as "expected"; an interrupted attempt is not a pass.
  it("refuses a retried, expected-to-fail or interrupted runner test", () => {
    for (const [entry, label] of [
      [
        test("runner-mobile", "flaky", { results: [{ status: "failed" }, { status: "passed" }] }),
        "flaky",
      ],
      [
        test("runner-mobile", "expected", {
          expectedStatus: "failed",
          results: [{ status: "failed" }],
        }),
        "test.fail()",
      ],
      [
        test("runner-mobile", "unexpected", { results: [{ status: "interrupted" }] }),
        "interrupted",
      ],
      [
        test("runner-mobile", "expected", { results: [{ status: "interrupted" }] }),
        "interrupted, as expected",
      ],
    ] as const) {
      const tests = everywhere().map((one) => (one.projectName === "runner-mobile" ? entry : one));
      expect(skippedRunnerTests(report([everywhere(), tests])), label).toEqual([
        "runner-mobile › runner.spec.ts › /dev/runner › case 1: retried or not passed at the first attempt",
      ]);
    }
  });

  it("names a runner test that was skipped, in which project", () => {
    const tests = everywhere();
    tests[3] = test("runner-webkit", "skipped");
    expect(skippedRunnerTests(report([everywhere(), tests]))).toEqual([
      "runner-webkit › runner.spec.ts › /dev/runner › case 1: skipped",
    ]);
  });

  it("counts a test marked to be skipped, or with any skipped attempt, as skipped", () => {
    const marked = everywhere();
    marked[0] = test("runner-desktop", "expected", { expectedStatus: "skipped" });
    const attempt = everywhere();
    attempt[1] = test("runner-mobile", "expected", {
      results: [{ status: "skipped" }, { status: "passed" }],
    });
    expect(skippedRunnerTests(report([marked, attempt]))).toEqual([
      "runner-desktop › runner.spec.ts › /dev/runner › case 0: skipped",
      "runner-mobile › runner.spec.ts › /dev/runner › case 1: skipped",
    ]);
  });

  it("a test that is missing from a project fails too: not run is not passed", () => {
    const tests = everywhere().filter((entry) => entry.projectName !== "runner-firefox");
    expect(skippedRunnerTests(report([everywhere(), tests]))).toEqual([
      "runner-firefox › runner.spec.ts › /dev/runner › case 1: not run",
    ]);
  });

  it("a report with no runner tests at all fails: the check must be looking at something", () => {
    expect(skippedRunnerTests(report([]))).toEqual(["runner*.spec.ts: no tests in the report"]);
    expect(skippedRunnerTests({})).toEqual(["runner*.spec.ts: no tests in the report"]);
  });

  it("checks only the projects it is given, and refuses none or an unknown one", () => {
    const tests = everywhere();
    tests[3] = test("runner-webkit", "skipped");
    expect(skippedRunnerTests(report([tests]), ["runner-desktop", "runner-mobile"])).toEqual([]);
    expect(skippedRunnerTests(report([tests]), ["runner-firefox", "runner-webkit"])).toEqual([
      "runner-webkit › runner.spec.ts › /dev/runner › case 0: skipped",
    ]);
    expect(skippedRunnerTests(report([everywhere()]), [])).toEqual(["no projects named"]);
    expect(skippedRunnerTests(report([everywhere()]), ["runner-desktop", "runner-chrome"])).toEqual(
      ["unknown projects: runner-chrome"],
    );
    // Plan item CI2: desktop and mobile no longer run the runner's specs.
    expect(skippedRunnerTests(report([everywhere()]), ["desktop", "mobile"])).toEqual([
      "unknown projects: desktop, mobile",
    ]);
  });

  it("tells the log how many runner tests ran in each project", () => {
    const tests = everywhere().filter((entry) => entry.projectName !== "runner-mobile");
    expect(runnerTestCounts(report([everywhere(), tests]), RUNNER_PROJECTS)).toBe(
      "runner-desktop 2, runner-mobile 1, runner-firefox 2, runner-webkit 2",
    );
  });
});

describe("the report it reads is this run's", () => {
  const now = () => String(Math.floor(Date.now() / 1000));
  // When "the run began": read before any report below is built, so a report's start time
  // is never earlier, even when a second boundary falls between the two (issue #108).
  const started = now();
  const fresh = JSON.stringify(report([everywhere()]));
  const pinned = ["runner.spec.ts › /dev/runner › case 0"];

  it("accepts a report written after the run began, and summarises it", () => {
    expect(checkRunnerReport(fresh, ["runner-desktop"], started, pinned)).toEqual({
      problems: [],
      summary: "runner-desktop 1 (1 pinned)",
    });
  });

  it("refuses a report from before the run began, or with no start time: a stale one proves nothing", () => {
    const old = JSON.stringify(report([everywhere()], [], "2026-01-01T00:00:00.000Z"));
    const later = String(Math.floor(Date.now() / 1000) + 60);
    for (const [text, started] of [
      [old, now()],
      [fresh, later],
      [JSON.stringify({ ...report([everywhere()]), stats: {} }), now()],
    ] as const) {
      expect(checkRunnerReport(text, ["runner-desktop"], started, pinned).problems).toEqual([
        "the Playwright report is older than this run (or has no start time): run the tests again",
      ]);
    }
  });

  it("refuses without the run's start time, without a report (and says when one is written), and with one that is not JSON", () => {
    for (const started of [undefined, "", "soon", "0"]) {
      expect(checkRunnerReport(fresh, ["runner-desktop"], started).problems[0]).toMatch(
        /^E2E_STARTED_AT is not set/,
      );
    }
    expect(checkRunnerReport(null, ["runner-desktop"], now()).problems).toEqual([
      "no Playwright JSON report: it is written only when the run has CI=1",
    ]);
    expect(checkRunnerReport("{", ["runner-desktop"], now()).problems).toEqual([
      "the Playwright report is not JSON",
    ]);
    // JSON, but not a report: a readable refusal, not a TypeError.
    for (const text of ["null", "7", '"report"', "[]"]) {
      expect(checkRunnerReport(text, ["runner-desktop"], now()).problems, text).toEqual([
        "the Playwright report is not a JSON object",
      ]);
    }
  });

  // Each run starts a Node process that compiles the check with tsx, several in a row;
  // under load that passed Vitest's 5-second default once (security on #105).
  it("as a command: exit 0 when clean, 1 with the list when not, 1 when the report is missing", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "skipped-"));
    const script = path.resolve(import.meta.dirname, "../scripts/ci/no-skipped-runner-tests.ts");
    const runWith = (file: string, projects = [...RUNNER_PROJECTS], command = script) =>
      spawnSync(process.execPath, ["--import", "tsx", command, file, ...projects], {
        encoding: "utf8",
        env: { ...process.env, E2E_STARTED_AT: started },
      });

    const clean = path.join(dir, "clean.json");
    writeFileSync(clean, JSON.stringify(pinnedReport()));
    const ok = runWith(clean);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain("runner-desktop, runner-mobile, runner-firefox, runner-webkit");
    const n = RUNNER_JOURNEYS.length;
    expect(ok.stdout).toContain(
      `runner-desktop ${n}, runner-mobile ${n}, runner-firefox ${n}, runner-webkit ${n} (${n} pinned)`,
    );
    expect(runWith(clean, []).status).toBe(1);

    // The committed list is what the command compares with: a report short of one fails.
    const short = path.join(dir, "short.json");
    writeFileSync(short, JSON.stringify(pinnedReport("expected", RUNNER_JOURNEYS.slice(1))));
    const missing = runWith(short);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain(`runner-desktop › ${RUNNER_JOURNEYS[0]}: missing`);

    const skipped = path.join(dir, "skipped.json");
    writeFileSync(skipped, JSON.stringify(pinnedReport("skipped")));
    const bad = runWith(skipped);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain(`runner-firefox › ${RUNNER_JOURNEYS[0]}: skipped`);

    const absent = runWith(path.join(dir, "absent.json"));
    expect(absent.status).toBe(1);
    expect(absent.stderr).toContain("written only when the run has CI=1");

    // Started through a symlink (a path that is not the file's own) it still checks:
    // the command has no "am I the main module" guard that could be false and pass in silence.
    const link = path.join(dir, "linked-check.ts");
    symlinkSync(script, link);
    const linked = runWith(skipped, [...RUNNER_PROJECTS], link);
    expect(linked.status).toBe(1);
    expect(linked.stderr).toContain("skipped");
    expect(readFileSync(script, "utf8")).not.toMatch(/import\.meta\.(url|main)|process\.argv\[1\]/);
  }, 30_000);
});

/** The text of a job of a workflow: from its key to the next job's. */
function jobOf(text: string, id: string): string {
  const start = text.indexOf(`\n  ${id}:\n`);
  if (start < 0) return "";
  const next = text.slice(start + 1).search(/\n {2}[\w-]+:\n/);
  return next < 0 ? text.slice(start) : text.slice(start, start + 1 + next);
}

/**
 * The steps of a job, each from its `- ` line to the next one at the same indentation, with
 * comment and blank lines left out (as tests/ci-workflows.test.ts reads them).
 */
const stepsOf = (body: string) =>
  body
    .split(/\n(?= {6}- )/)
    .slice(1)
    .map((step) =>
      step
        .split("\n")
        .filter((line) => line.trim() !== "" && !line.trim().startsWith("#"))
        .join("\n"),
    );

/** A step as the workflow writes it: its first line after `- `, the rest indented under it. */
const stepText = (...lines: string[]) =>
  lines.map((line, i) => (i === 0 ? `      - ${line}` : `        ${line}`)).join("\n");

/** The lines of a workflow that are not comments. */
const codeLines = (text: string) => text.split("\n").filter((line) => !/^\s*#/.test(line));

/** Plan item CI4: the two lines a job skipped for a docs-only change carries under its name. */
const NEEDS = "    needs: changes";
const FULL_IF = "    if: needs.changes.outputs.full != 'false'";
function gatedProblems(id: string, body: string): string[] {
  if (!body) return [`${id}: no such job`];
  const problems: string[] = [];
  const lines = body.split("\n");
  if (JSON.stringify(lines.filter((line) => /^ {4}needs:/.test(line))) !== JSON.stringify([NEEDS]))
    problems.push(`${id}: its needs: is not exactly "needs: changes"`);
  if (JSON.stringify(lines.filter((line) => /^ {4}if:/.test(line))) !== JSON.stringify([FULL_IF]))
    problems.push(`${id}: its if: is not exactly "${FULL_IF.trim()}"`);
  if (!new RegExp(`^ {2}${id}:\n {4}name: .*\n${NEEDS}\n${FULL_IF}\n`).test(body.slice(1)))
    problems.push(`${id}: the two lines are not directly under its name`);
  return problems;
}
const changesJob = [
  "  changes:",
  "    name: What needs to run?",
  "    runs-on: ubuntu-latest",
  "    outputs:",
  "      exec: ${{ steps.decide.outputs.exec }}",
  "      full: ${{ steps.decide.outputs.full }}",
  "    steps:",
  "      - uses: actions/checkout@v4",
  "        with: { fetch-depth: 0, persist-credentials: false }",
  "      - id: decide",
  "        env:",
  "          EVENT_NAME: ${{ github.event_name }}",
  "          BASE: ${{ github.event.pull_request.base.sha }}",
  "        run: scripts/ci/changes.sh",
];
const execJob = [
  "  content-exec:",
  "    name: Content code execution",
  "    needs: changes",
  "    if: needs.changes.outputs.exec == 'true'",
  "    uses: ./.github/workflows/content-exec.yml",
  "    permissions:",
  "      contents: read",
];
const pinnedConcurrency = [
  "concurrency:",
  "  group: ci-${{ github.ref }}",
  "  cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
];

const packageJson = readFileSync(path.resolve(import.meta.dirname, "../package.json"), "utf8");

/**
 * Plan items CI2 and CI6: what is wrong with the projects each spec file runs in, judged by
 * the file's name alone: a fixture spec in the fixture server's two projects, a runner spec in
 * the runner's four, a lesson spec (LESSON_SPECS) in the two lesson projects, and every other
 * spec in desktop and mobile, so a file runs in exactly one project of each pair.
 */
function selectionProblems(
  projectsOf: ReadonlyMap<string, ReadonlySet<string>>,
  onDisk: readonly string[],
): string[] {
  return onDisk.flatMap((file) => {
    const expected = file.endsWith(".fixture.spec.ts")
      ? ["fixture-desktop", "fixture-mobile"]
      : /^runner[\w-]*\.spec\.ts$/.test(file)
        ? ["runner-desktop", "runner-firefox", "runner-mobile", "runner-webkit"]
        : (LESSON_SPECS as readonly string[]).includes(file)
          ? ["desktop-lesson", "mobile-lesson"]
          : ["desktop", "mobile"];
    const got = [...(projectsOf.get(file) ?? [])].sort();
    return JSON.stringify(got) === JSON.stringify(expected)
      ? []
      : [`${file}: runs in ${got.join(", ")}, not ${expected.join(", ")}`];
  });
}

type Project = NonNullable<typeof playwrightConfig.projects>[number];
/**
 * Plan item CI6: what makes a lesson project differ from its main project in more than its
 * name and files, read from the loaded configuration. The lesson project matches the very
 * LESSON_SPECS list and ignores nothing; the main one ignores every lesson file.
 */
function parityProblems(projects: readonly Project[]): string[] {
  const problems: string[] = [];
  const without = (project: Project) => {
    const rest: Record<string, unknown> = { ...project };
    for (const key of ["name", "testMatch", "testIgnore"]) delete rest[key];
    return rest;
  };
  for (const main of ["desktop", "mobile"]) {
    const parent = projects.find((project) => project.name === main);
    const lesson = projects.find((project) => project.name === `${main}-lesson`);
    if (!parent || !lesson) {
      problems.push(`${parent ? `${main}-lesson` : main}: no such project`);
      continue;
    }
    if (!isDeepStrictEqual(without(parent), without(lesson)))
      problems.push(`${main}-lesson: differs from ${main} in more than its name and files`);
    if (lesson.testMatch !== LESSON_SPECS)
      problems.push(`${main}-lesson: its testMatch is not LESSON_SPECS`);
    if (lesson.testIgnore !== undefined) problems.push(`${main}-lesson: has a testIgnore`);
    const ignored = [parent.testIgnore ?? []].flat();
    if (!LESSON_SPECS.every((file) => ignored.includes(file)))
      problems.push(`${main}: does not ignore LESSON_SPECS`);
  }
  return problems;
}

/**
 * What would quietly switch the Playwright gate off, or let a flaky journey pass on a
 * second try. Empty when the eight jobs and the configuration are as they must be.
 */
function playwrightGateProblems(ci: string, config: string, pkg = packageJson): string[] {
  const problems: string[] = [];
  const runnerCheck = (projects: string) =>
    `run: pnpm exec tsx scripts/ci/no-skipped-runner-tests.ts .tmp/e2e-results.json ${projects}\n`;
  const fixtureCheck = (projects: string) =>
    `run: pnpm exec tsx scripts/ci/no-skipped-fixture-tests.ts .tmp/e2e-results.json ${projects}\n`;
  const lessonCheck = (projects: string) =>
    `run: pnpm exec tsx scripts/ci/no-skipped-lesson-tests.ts .tmp/e2e-results.json ${projects}\n`;
  const upload = (name: string) =>
    stepText(
      "uses: actions/upload-artifact@v4",
      "if: failure()",
      `with: { name: ${name}, path: playwright-report, retention-days: 7 }`,
    );
  const checkStep = (name: string, check: string) => stepText(`name: ${name}`, check.trim());
  const lighthouse = stepText(
    "name: Lighthouse (performance and accessibility >= 90)",
    "run: pnpm dlx @lhci/cli@0.16.1 autorun",
  );
  // Plan item LH0: the signed-in lesson page, after the public pages.
  const lessonLighthouse = stepText(
    "name: Lighthouse on the signed-in lesson and path pages (performance and accessibility >= 90)",
    "run: pnpm exec tsx scripts/ci/lighthouse-lesson.ts",
  );
  // Plan 11.8: the journeys are split into jobs, never trimmed. Each job runs exactly its
  // projects and checks them after the run: the runner's check for the projects that run
  // the runner's specs, the fixture check for those that run the fixture server's.
  const jobs = [
    {
      id: "e2e-desktop",
      engines: "chromium",
      projects: ["desktop", "fixture-desktop"],
      checks: [fixtureCheck("desktop fixture-desktop")],
      // Every step from the start time on, exactly: nothing between the run and its checks,
      // no env:, shell: or working-directory: on them, the upload the only step with an if:.
      after: [
        checkStep(
          "No fixture journey skipped or retried (desktop, fixture-desktop)",
          fixtureCheck("desktop fixture-desktop"),
        ),
        upload("playwright-report-desktop"),
      ],
    },
    {
      id: "e2e-mobile",
      engines: "chromium",
      projects: ["mobile", "fixture-mobile"],
      checks: [fixtureCheck("mobile fixture-mobile")],
      after: [
        checkStep(
          "No fixture journey skipped or retried (mobile, fixture-mobile)",
          fixtureCheck("mobile fixture-mobile"),
        ),
        upload("playwright-report-mobile"),
      ],
    },
    // Plan item CI6: the lesson spec files, one project per job, each checked after its run.
    ...(["desktop", "mobile"] as const).map((device) => ({
      id: `e2e-${device}-lesson`,
      engines: "chromium",
      projects: [`${device}-lesson`],
      checks: [lessonCheck(`${device}-lesson`)],
      after: [
        checkStep(
          `No lesson journey skipped or retried (${device}-lesson)`,
          lessonCheck(`${device}-lesson`),
        ),
        upload(`playwright-report-${device}-lesson`),
      ],
    })),
    // Plan item CI3: the runner's specs, one project per job; Lighthouse after runner-desktop.
    {
      id: "e2e-runner-desktop",
      engines: "chromium",
      projects: ["runner-desktop"],
      checks: [runnerCheck("runner-desktop")],
      after: [
        checkStep("No runner test skipped (Chromium, desktop)", runnerCheck("runner-desktop")),
        upload("playwright-report-runner-desktop"),
        lighthouse,
        lessonLighthouse,
      ],
    },
    {
      id: "e2e-runner-mobile",
      engines: "chromium",
      projects: ["runner-mobile"],
      checks: [runnerCheck("runner-mobile")],
      after: [
        checkStep("No runner test skipped (Chromium, mobile)", runnerCheck("runner-mobile")),
        upload("playwright-report-runner-mobile"),
      ],
    },
    {
      id: "e2e-firefox",
      engines: "firefox",
      projects: ["runner-firefox"],
      checks: [runnerCheck("runner-firefox")],
      after: [
        checkStep("No runner test skipped (Firefox)", runnerCheck("runner-firefox")),
        upload("playwright-report-firefox"),
      ],
    },
    {
      id: "e2e-webkit",
      engines: "webkit",
      projects: ["runner-webkit"],
      checks: [runnerCheck("runner-webkit")],
      after: [
        checkStep("No runner test skipped (WebKit)", runnerCheck("runner-webkit")),
        upload("playwright-report-webkit"),
      ],
    },
  ] as const;
  const pinnedActions = [
    "- uses: actions/checkout@v4",
    "- uses: pnpm/action-setup@v4",
    "- uses: actions/setup-node@v4",
    "- uses: actions/upload-artifact@v4",
  ];
  const checkout = stepText("uses: actions/checkout@v4", "with: { persist-credentials: false }");
  const startStep = stepText('run: echo "E2E_STARTED_AT=$(date +%s)" >> "$GITHUB_ENV"');
  // Exactly these jobs run Playwright: another one, or one more run, is not part of the gate.
  const jobIds = [...ci.slice(ci.search(/^jobs:$/m)).matchAll(/^ {2}([\w-]+):\n/gm)].map(
    (match) => match[1] ?? "",
  );
  const playwrightJobs = jobIds.filter((id) => jobOf(ci, id).includes("pnpm test:e2e")).sort();
  const expectedJobs = jobs.map((job) => job.id).sort();
  if (JSON.stringify(playwrightJobs) !== JSON.stringify(expectedJobs))
    problems.push(
      `the Playwright jobs are ${playwrightJobs.join(", ")}, not ${expectedJobs.join(", ")}`,
    );
  for (const { id, engines, projects, checks, after } of jobs) {
    const body = jobOf(ci, id);
    if (!body) {
      problems.push(`${id}: no such job`);
      continue;
    }
    const selection = projects.map((project) => `--project=${project}`).join(" ");
    // Plan item CI4: the job waits only for "What needs to run?" and is skipped only when it
    // answered that the change is docs only. Anything else at the job's level is refused.
    problems.push(...gatedProblems(id, body));
    // No step may be made conditional or allowed to fail. The upload of the report on failure
    // is the one allowed condition, and only on the upload step.
    const steps = stepsOf(body);
    const conditional = steps.filter((step) => /^\s+(?:- )?if:/m.test(step));
    if (
      conditional.some(
        (step) =>
          !/^ {8}if: failure\(\)$/m.test(step) ||
          !step.startsWith("      - uses: actions/upload-artifact@"),
      )
    )
      problems.push(`${id}: has an if:`);
    // Nothing at the job's level that changes what its steps see or may do; no matrix, which
    // would run the job more than once or with a project left out (reviewer on #170).
    for (const key of ["permissions", "env", "defaults", "container", "strategy"]) {
      if (new RegExp(`^ {4}${key}:`, "m").test(body)) problems.push(`${id}: has its own ${key}:`);
    }
    // Security on #170: exactly these actions, at these tags, and the checkout leaves no job
    // token in .git/config (issue #129).
    const actions = codeLines(body)
      .filter((line) => /^\s*(?:-\s+)?uses:/.test(line))
      .map((line) => line.trim());
    if (JSON.stringify(actions) !== JSON.stringify(pinnedActions))
      problems.push(`${id}: uses ${actions.join(", ")}, not exactly the pinned actions`);
    if (!steps.includes(checkout))
      problems.push(
        `${id}: its checkout is not exactly the pinned one (persist-credentials: false)`,
      );
    const from = steps.indexOf(startStep);
    const tail = [
      startStep,
      stepText(`run: pnpm test:e2e ${projects.map((p) => `--project=${p}`).join(" ")}`),
      ...after,
    ];
    if (from < 0 || JSON.stringify(steps.slice(from)) !== JSON.stringify(tail))
      problems.push(`${id}: the steps from the start time on are not exactly the pinned ones`);
    if (/continue-on-error/.test(body)) problems.push(`${id}: has continue-on-error`);
    if (!body.includes(`- run: pnpm exec playwright install --with-deps ${engines}\n`))
      problems.push(`${id}: does not install ${engines}`);
    // Plan item CI3: one engine per job, installed once.
    if (codeLines(body).filter((line) => /playwright\s+install/.test(line)).length !== 1)
      problems.push(`${id}: installs more than its engine`);
    const started = body.indexOf('- run: echo "E2E_STARTED_AT=$(date +%s)" >> "$GITHUB_ENV"\n');
    const run = body.indexOf(`- run: pnpm test:e2e ${selection}\n`);
    if (started < 0 || run < started) problems.push(`${id}: does not record when the run began`);
    if (run < 0) problems.push(`${id}: does not run ${selection}`);
    const named = [...body.matchAll(/--project=([\w-]+)/g)].map((match) => match[1]).sort();
    if (JSON.stringify(named) !== JSON.stringify([...projects].sort()))
      problems.push(`${id}: names ${named.join(", ")}, not exactly ${projects.join(", ")}`);
    for (const check of checks) {
      if (body.indexOf(check) < run) problems.push(`${id}: does not ${check.trim()} after the run`);
    }
  }
  // Plan item CI4: migrations is skipped on the same condition as the Playwright jobs; the
  // other jobs are never skipped and wait for nothing.
  problems.push(...gatedProblems("migrations", jobOf(ci, "migrations")));
  for (const id of ["static", "unit", "content", "security", "changes"]) {
    if (/^ {4}(needs|if):/m.test(jobOf(ci, id)))
      problems.push(`${id}: has a job-level needs: or if:`);
  }
  // "What needs to run?" and the course-code call, exactly (comments aside).
  if (
    JSON.stringify(codeLines(jobOf(ci, "changes")).filter(Boolean)) !== JSON.stringify(changesJob)
  )
    problems.push("changes: not exactly the pinned job");
  if (
    JSON.stringify(codeLines(jobOf(ci, "content-exec")).filter(Boolean)) !== JSON.stringify(execJob)
  )
    problems.push("content-exec: not exactly the pinned call");
  // Pull requests and the nightly's call, nothing else: no run on a push to main (decision 0025).
  const on = codeLines(ci.slice(ci.search(/^on:/m), ci.search(/^concurrency:/m))).filter(Boolean);
  if (JSON.stringify(on) !== JSON.stringify(["on:", "  pull_request:", "  workflow_call:"]))
    problems.push("the trigger is not exactly pull_request and workflow_call");
  // A newer push to a pull request cancels its run; the nightly's call is never cancelled.
  const concurrency = codeLines(ci.slice(ci.search(/^concurrency:/m), ci.search(/^permissions:/m)));
  if (JSON.stringify(concurrency.filter(Boolean)) !== JSON.stringify(pinnedConcurrency))
    problems.push("the concurrency is not the pinned one");
  // Every pull request runs the gate: a filter on the trigger would skip it for some.
  const trigger = ci.slice(ci.search(/^on:/m), ci.search(/^concurrency:/m));
  const pullRequest = /^ {2}pull_request:.*\n((?: {4}.*\n)*)/m.exec(trigger);
  if (!pullRequest) problems.push("the workflow does not run on pull_request");
  else if (/^ {4}(paths|paths-ignore|branches|branches-ignore|types):/m.test(pullRequest[1] ?? ""))
    problems.push("the pull_request trigger is filtered");
  // Plan item CI3: Lighthouse runs after the runner's Chromium desktop journeys, and only there.
  const lighthouseJob = jobOf(ci, "e2e-runner-desktop");
  if (!lighthouseJob.includes("run: pnpm dlx @lhci/cli@0.16.1 autorun\n"))
    problems.push("e2e-runner-desktop: Lighthouse does not run");
  if (!lighthouseJob.includes("run: pnpm exec tsx scripts/ci/lighthouse-lesson.ts\n"))
    problems.push("e2e-runner-desktop: Lighthouse on the lesson page does not run");
  for (const command of ["@lhci/cli", "scripts/ci/lighthouse-lesson.ts"]) {
    if (codeLines(ci).filter((line) => line.includes(command)).length > 1)
      problems.push("Lighthouse runs in more than one job");
  }
  // Each runner project is checked once over the workflow, and each job's report has its own name.
  const runnerChecked = codeLines(ci)
    .flatMap((line) => /no-skipped-runner-tests\.ts \S+ (.*)$/.exec(line)?.[1]?.split(/\s+/) ?? [])
    .sort();
  if (JSON.stringify(runnerChecked) !== JSON.stringify([...RUNNER_PROJECTS].sort()))
    problems.push(
      `the runner checks name ${runnerChecked.join(", ")}, not each of ${RUNNER_PROJECTS.join(", ")} once`,
    );
  // Plan item CI6: each lesson project is checked once over the workflow.
  const lessonChecked = codeLines(ci)
    .flatMap((line) => /no-skipped-lesson-tests\.ts \S+ (.*)$/.exec(line)?.[1]?.split(/\s+/) ?? [])
    .sort();
  if (JSON.stringify(lessonChecked) !== JSON.stringify(["desktop-lesson", "mobile-lesson"]))
    problems.push(
      `the lesson checks name ${lessonChecked.join(", ")}, not each of desktop-lesson, mobile-lesson once`,
    );
  const reports = jobs.map(
    ({ id }) => /^ {8}with: \{ name: ([\w-]+), path: playwright-report,/m.exec(jobOf(ci, id))?.[1],
  );
  if (new Set(reports).size !== jobs.length || reports.includes(undefined))
    problems.push(`the Playwright reports are not named once each: ${reports.join(", ")}`);
  const named = [...ci.matchAll(/--project=([\w-]+)/g)].map((match) => match[1]).sort();
  const byJob = jobIds.map((id) => ({
    id,
    names: [...jobOf(ci, id).matchAll(/--project=([\w-]+)/g)].map((match) => match[1]),
  }));
  for (const project of new Set(named)) {
    const where = byJob.filter(({ names }) => names.includes(project));
    if (where.length > 1)
      problems.push(`${project}: in more than one job (${where.map(({ id }) => id).join(", ")})`);
    for (const { id, names } of where) {
      const times = names.filter((name) => name === project).length;
      if (times > 1) problems.push(`${project}: named ${times} times in ${id}`);
    }
  }
  // No job of the workflow gets more than the workflow's read-only token.
  if (!/^permissions:\n {2}contents: read\n\n/m.test(ci))
    problems.push("the workflow's permissions are not contents: read");
  for (const { id } of byJob) {
    const own = /^ {4}permissions:.*\n((?: {6}.*\n)*)/m.exec(jobOf(ci, id));
    if (own && (own[0] !== "    permissions:\n      contents: read\n" || id.startsWith("e2e")))
      problems.push(`${id}: has its own permissions:`);
  }
  // The command the jobs run is Playwright itself, with nothing added or filtered.
  const scripts = (JSON.parse(pkg) as { scripts?: Record<string, string> }).scripts ?? {};
  if (scripts["test:e2e"] !== "playwright test")
    problems.push("package.json's test:e2e is not exactly `playwright test`");
  // Every journey but the runner's and the fixture server's, the runner's four projects
  // (plan item CI2), and the fixture server's two (plan item FX1).
  const every = [
    "desktop",
    "mobile",
    "desktop-lesson",
    "mobile-lesson",
    ...RUNNER_PROJECTS,
    "fixture-desktop",
    "fixture-mobile",
  ].sort();
  if (JSON.stringify(named) !== JSON.stringify(every))
    problems.push(`the jobs run ${named.join(", ")}, not the ten projects`);
  // Plan item CI6: every project of the configuration is run by some job.
  const configured = [...config.matchAll(/^\s*(?:\{ )?name: "([\w-]+)",/gm)]
    .map((match) => match[1])
    .sort();
  if (JSON.stringify(configured) !== JSON.stringify(every))
    problems.push(
      `the configuration's projects are ${configured.join(", ")}, not the ten projects`,
    );
  if (!/^\s*retries: isCI \? 0 : \d+,$/m.test(config)) problems.push("CI retries are not 0");
  if (!/^\s*workers: isCI \? 1 : undefined,$/m.test(config)) problems.push("CI workers are not 1");
  if (
    !config.includes('E2E_RESULTS = ".tmp/e2e-results.json"') ||
    !config.includes('["json", { outputFile: E2E_RESULTS }]')
  )
    problems.push("the JSON report is not written where the check reads it");
  // The runner's specs, by their name alone: the four runner projects match them, and
  // desktop and mobile ignore them, so each file runs in exactly one project of each pair.
  const runnerSpecs = config.includes('export const RUNNER_SPECS = "runner*.spec.ts";');
  for (const [name, device] of [
    ["runner-desktop", "Desktop Chrome"],
    ["runner-mobile", "Pixel 7"],
    ["runner-firefox", "Desktop Firefox"],
    ["runner-webkit", "Desktop Safari"],
  ]) {
    const project = new RegExp(
      `\\{\\s*name: "${name}",\\s*testMatch: RUNNER_SPECS,\\s*use: \\{ \\.\\.\\.devices\\["${device}"\\] \\},\\s*testIgnore: FIXTURE_SPECS,\\s*\\}`,
    );
    if (!runnerSpecs || !project.test(config))
      problems.push(`${name}: not a ${device} project limited to the runner's specs`);
  }
  // Plan item CI6: each main project and its lesson project share one device object and
  // differ only in their files: the lesson project matches LESSON_SPECS, the main one ignores
  // them with the fixture and runner specs.
  const lessonSpecs = config.includes(
    'export const LESSON_SPECS = ["lesson-run.spec.ts", "lesson-drafts.spec.ts"];',
  );
  for (const [name, device, shared] of [
    ["desktop", "Desktop Chrome", "DESKTOP"],
    ["mobile", "Pixel 7", "MOBILE"],
  ]) {
    const object = config.includes(`const ${shared} = { use: { ...devices["${device}"] } };`);
    const project = new RegExp(
      `\\{ name: "${name}", \\.\\.\\.${shared}, testIgnore: \\[FIXTURE_SPECS, RUNNER_SPECS, \\.\\.\\.LESSON_SPECS\\] \\},\\n`,
    );
    if (!runnerSpecs || !lessonSpecs || !object || !project.test(config))
      problems.push(
        `${name}: not a ${device} project ignoring exactly the fixture, runner and lesson specs`,
      );
    const lesson = new RegExp(
      `\\{ name: "${name}-lesson", \\.\\.\\.${shared}, testMatch: LESSON_SPECS \\},\\n`,
    );
    if (!lessonSpecs || !object || !lesson.test(config))
      problems.push(`${name}-lesson: not a ${device} project matching exactly the lesson specs`);
  }
  return problems;
}

// Plan 11.8: a job past the line is split into parallel jobs, never trimmed. With Firefox
// and WebKit the one job took 21.5 minutes, so it became two; Chromium's then passed 15
// minutes with the fixture server's projects (#102), so it is two as well. On #137 and #142
// those two passed 15 minutes again, so Chromium's runner journeys have a job of their own
// (plan item CI2). The line became 20 minutes (decision 0022). Both runner jobs then passed
// 20 (22m15s; 20m08s, 23m01s, 23m54s), so each runner project has its own job and
// Lighthouse runs after `runner-desktop` (item CI3; the owner's decision of 2026-12-08: six
// jobs, not eight). The two fixture jobs then reached 20 minutes, and the two lesson spec
// files got two jobs of their own, with a check after each (item CI6; decision 0029).
describe("the Playwright jobs", () => {
  const ci = readFileSync(path.resolve(import.meta.dirname, "../.github/workflows/ci.yml"), "utf8");
  const config = readFileSync(path.resolve(import.meta.dirname, "../playwright.config.ts"), "utf8");

  it("run, check and gate all ten projects in eight jobs (each checked after its run), with Lighthouse, no retries and one worker", () => {
    expect(playwrightGateProblems(ci, config)).toEqual([]);
  });

  // Plan item CI2: checked against the files on disk and Playwright's own selection, not
  // against the configuration's text. Every spec file runs in exactly the projects of its
  // kind: a fixture spec in the fixture server's two, a runner spec in the runner's four
  // (so in exactly one of desktop and runner-desktop, and one of mobile and runner-mobile),
  // and every other spec in desktop and mobile.
  it("every spec file on disk runs in exactly one project of each pair, by its name alone", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const listed = spawnSync(
      process.execPath,
      [
        path.join(root, "node_modules/@playwright/test/cli.js"),
        "test",
        "--list",
        "--reporter=json",
      ],
      { cwd: root, encoding: "utf8", env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: "" } },
    );
    expect(listed.status, listed.stderr).toBe(0);
    type Listed = { file: string; specs?: Spec[]; suites?: Listed[] };
    const projectsOf = new Map<string, Set<string>>();
    const walk = (suites: Listed[] = []) => {
      for (const suite of suites) {
        for (const spec of suite.specs ?? []) {
          const seen = projectsOf.get(spec.file) ?? new Set<string>();
          for (const entry of spec.tests) seen.add(entry.projectName);
          projectsOf.set(spec.file, seen);
        }
        walk(suite.suites);
      }
    };
    walk((JSON.parse(listed.stdout) as { suites?: Listed[] }).suites);
    const onDisk = readdirSync(path.join(root, "e2e"))
      .filter((name) => name.endsWith(".spec.ts"))
      .sort();
    expect(
      onDisk.filter((name) => /^runner[\w-]*\.spec\.ts$/.test(name)).length,
    ).toBeGreaterThanOrEqual(5);
    expect([...projectsOf.keys()].sort()).toEqual(onDisk);
    expect(selectionProblems(projectsOf, onDisk)).toEqual([]);
    // Plan item CI6, each direction: a lesson file also run by desktop, a lesson file left out
    // of desktop-lesson, and a file of desktop's moved out of it.
    const changed = (file: string, change: (projects: Set<string>) => void) => {
      const copy = new Map([...projectsOf].map(([name, set]) => [name, new Set(set)]));
      const projects = copy.get(file);
      if (projects) change(projects);
      return selectionProblems(copy, onDisk);
    };
    expect(changed("lesson-run.spec.ts", (projects) => projects.add("desktop"))).toEqual([
      "lesson-run.spec.ts: runs in desktop, desktop-lesson, mobile-lesson, not desktop-lesson, mobile-lesson",
    ]);
    expect(
      changed("lesson-drafts.spec.ts", (projects) => projects.delete("desktop-lesson")),
    ).toEqual(["lesson-drafts.spec.ts: runs in mobile-lesson, not desktop-lesson, mobile-lesson"]);
    expect(changed("fixture-server.spec.ts", (projects) => projects.delete("mobile"))).toEqual([
      "fixture-server.spec.ts: runs in desktop, not desktop, mobile",
    ]);
  }, 60_000);

  // Plan item CI6: the lesson list names two files on disk by their whole names, and can match
  // no fixture spec (fixture-server.spec.ts stays in desktop and mobile, whose fixture check
  // judges it) and no runner spec.
  it("LESSON_SPECS names lesson files on disk, none a fixture or runner spec", () => {
    const onDisk = readdirSync(path.resolve(import.meta.dirname, "../e2e"));
    expect([...LESSON_SPECS].sort()).toEqual(["lesson-drafts.spec.ts", "lesson-run.spec.ts"]);
    for (const file of LESSON_SPECS) {
      expect(file).toMatch(/^[\w-]+\.spec\.ts$/);
      expect(file).not.toMatch(/fixture|^runner/);
      expect(onDisk).toContain(file);
    }
  });

  it("each lesson project is its main project in everything but its name and files", () => {
    const projects = playwrightConfig.projects ?? [];
    expect(parityProblems(projects)).toEqual([]);
    const mobileLesson = projects.find((project) => project.name === "mobile-lesson");
    expect(mobileLesson?.use).toEqual(devices["Pixel 7"]);
    const change = (name: string, edit: (project: Project) => Project) =>
      parityProblems(projects.map((project) => (project.name === name ? edit(project) : project)));
    const differs = (name: string) =>
      `${name}: differs from ${name.replace("-lesson", "")} in more than its name and files`;
    // The row's mutation: the device dropped from mobile-lesson.
    expect(change("mobile-lesson", (p) => ({ ...p, use: undefined }))).toEqual([
      differs("mobile-lesson"),
    ]);
    expect(
      change("mobile-lesson", (p) => ({ ...p, use: { ...devices["Desktop Chrome"] } })),
    ).toEqual([differs("mobile-lesson")]);
    for (const extra of [
      { retries: 2 },
      { timeout: 120_000 },
      { grep: /x/ },
      { dependencies: ["setup"] },
    ])
      expect(change("desktop-lesson", (p) => ({ ...p, ...extra }))).toEqual([
        differs("desktop-lesson"),
      ]);
    expect(change("desktop-lesson", (p) => ({ ...p, testMatch: [...LESSON_SPECS] }))).toEqual([
      "desktop-lesson: its testMatch is not LESSON_SPECS",
    ]);
    expect(change("desktop-lesson", (p) => ({ ...p, testIgnore: "lesson-run.spec.ts" }))).toEqual([
      "desktop-lesson: has a testIgnore",
    ]);
    expect(change("mobile", (p) => ({ ...p, testIgnore: [FIXTURE_SPECS, RUNNER_SPECS] }))).toEqual([
      "mobile: does not ignore LESSON_SPECS",
    ]);
    expect(parityProblems(projects.filter((project) => project.name !== "desktop-lesson"))).toEqual(
      ["desktop-lesson: no such project"],
    );
  });

  // Plan item CI6: a branch on the name "mobile" or "desktop" would be skipped in silence in
  // mobile-lesson and desktop-lesson. None in the lesson specs or the modules they import.
  it("the lesson specs, and the e2e modules they import, do not branch on the project's name", () => {
    const dir = path.resolve(import.meta.dirname, "../e2e");
    const branch =
      /project\.name\s*[!=]==?|project\.name\s*\.\s*\w+\(|switch\s*\([^)]*project\.name/;
    const read = new Set<string>();
    const visit = (file: string) => {
      if (read.has(file)) return;
      read.add(file);
      const text = readFileSync(path.join(dir, file), "utf8");
      expect(branch.test(text), file).toBe(false);
      for (const match of text.matchAll(/from "\.\/([\w-]+)"/g)) visit(`${match[1]}.ts`);
    };
    for (const file of LESSON_SPECS) visit(file);
    expect([...read].sort()).toEqual(
      [...LESSON_SPECS, "database.ts", "helpers.ts", "site-gate.ts"].sort(),
    );
    // The pattern finds the comparison that does exist, in a spec that stays in mobile.
    expect(branch.test(readFileSync(path.join(dir, "lesson.spec.ts"), "utf8"))).toBe(true);
  });

  // Each change below would switch part of the gate off and leave CI green; each is seen.
  // Each names the problem it must cause, or every problem when it must cause several.
  type Mutation = [string, () => [string, string], string | readonly string[]];
  const mutations: Mutation[] = [
    ...(
      [
        ["e2e-firefox", "Firefox"],
        ["e2e-webkit", "WebKit"],
      ] as const
    ).flatMap(([id, engine]): Mutation[] => [
      [
        `the ${engine} job switched off with if: false`,
        () => [
          ci.replace(
            `    name: Playwright runner (${engine})\n`,
            `    name: Playwright runner (${engine})\n    if: false\n`,
          ),
          config,
        ],
        `${id}: its if: is not exactly "if: needs.changes.outputs.full != 'false'"`,
      ],
      [
        `the ${engine} job waiting on another`,
        () => [
          ci.replace(
            `    name: Playwright runner (${engine})\n`,
            `    name: Playwright runner (${engine})\n    needs: [static]\n`,
          ),
          config,
        ],
        `${id}: its needs: is not exactly "needs: changes"`,
      ],
    ]),
    [
      "a step's if: changed to always()",
      () => [ci.replace("if: failure()", "if: always() && false"), config],
      "e2e-desktop: has an if:",
    ],
    [
      "the check step allowed to fail",
      () => [
        ci.replace(
          "      - name: No fixture journey skipped or retried (desktop, fixture-desktop)\n",
          "      - name: No fixture journey skipped or retried (desktop, fixture-desktop)\n        continue-on-error: true\n",
        ),
        config,
      ],
      "e2e-desktop: has continue-on-error",
    ],
    [
      "the runner job's check step allowed to fail",
      () => [
        ci.replace(
          "      - name: No runner test skipped (Chromium, desktop)\n",
          "      - name: No runner test skipped (Chromium, desktop)\n        continue-on-error: true\n",
        ),
        config,
      ],
      "e2e-runner-desktop: has continue-on-error",
    ],
    [
      "retries in CI",
      () => [ci, config.replace("retries: isCI ? 0 : 1,", "retries: isCI ? 2 : 1,")],
      "CI retries are not 0",
    ],
    [
      "more workers in CI",
      () => [
        ci,
        config.replace("workers: isCI ? 1 : undefined,", "workers: isCI ? 4 : undefined,"),
      ],
      "CI workers are not 1",
    ],
    [
      "Lighthouse replaced by true",
      () => [ci.replace("run: pnpm dlx @lhci/cli@0.16.1 autorun", "run: true"), config],
      "e2e-runner-desktop: Lighthouse does not run",
    ],
    [
      "the Firefox job running WebKit's project",
      () => [ci.replace("--project=runner-firefox\n", "--project=runner-webkit\n"), config],
      "e2e-firefox: does not run --project=runner-firefox",
    ],
    [
      "Firefox and WebKit put back in one job",
      () => [
        ci.replace(
          "--project=runner-firefox\n",
          "--project=runner-firefox --project=runner-webkit\n",
        ),
        config,
      ],
      "e2e-firefox: names runner-firefox, runner-webkit, not exactly runner-firefox",
    ],
    [
      "the fixture server's project dropped from the desktop job",
      () => [ci.replace(" --project=fixture-desktop\n", "\n"), config],
      "the jobs run desktop, desktop-lesson, fixture-mobile, mobile, mobile-lesson, runner-desktop, runner-firefox, runner-mobile, runner-webkit, not the ten projects",
    ],
    [
      "the run's start time not recorded",
      () => [ci.replace('- run: echo "E2E_STARTED_AT=$(date +%s)" >> "$GITHUB_ENV"\n', ""), config],
      "e2e-desktop: does not record when the run began",
    ],
    ...(
      [
        "paths: [src/**]",
        "paths-ignore: [docs/**]",
        "branches: [main]",
        // Only some events of a pull request: a push to it would not run the gate.
        "types: [opened]",
      ] as const
    ).map((filter): Mutation => [
      `the pull_request trigger filtered by ${filter}`,
      () => [ci.replace("on:\n  pull_request:\n", `on:\n  pull_request:\n    ${filter}\n`), config],
      "the pull_request trigger is filtered",
    ]),
  ];
  // The split of Chromium's journeys (plan 11.8): nothing it moved may fall out of the gate.
  const mobileRun = "- run: pnpm test:e2e --project=mobile --project=fixture-mobile\n";
  const desktopRun = "- run: pnpm test:e2e --project=desktop --project=fixture-desktop\n";
  const runnerRun = "- run: pnpm test:e2e --project=runner-desktop\n";
  const runnerMobileRun = "- run: pnpm test:e2e --project=runner-mobile\n";
  const check = (script: string, projects: string) =>
    `        run: pnpm exec tsx scripts/ci/${script}.ts .tmp/e2e-results.json ${projects}\n`;
  const lighthouse =
    "      # Reuses the production build made by the Playwright web server.\n      - name: Lighthouse (performance and accessibility >= 90)\n        run: pnpm dlx @lhci/cli@0.16.1 autorun\n";
  const lessonLighthouse =
    "      # Plan items LH0 and T2c: Course 1's lesson 2 and the path, signed in, in English and\n      # Russian; also fails when the audited page is not the one asked for. Its session is made\n      # in career_coach_ci and removed.\n      - name: Lighthouse on the signed-in lesson and path pages (performance and accessibility >= 90)\n        run: pnpm exec tsx scripts/ci/lighthouse-lesson.ts\n";
  const jobHead = (id: string) => `  ${id}:\n    name: `;
  mutations.push(
    [
      "a project dropped from the mobile job",
      () => [ci.replace(mobileRun, "- run: pnpm test:e2e --project=mobile\n"), config],
      "e2e-mobile: does not run --project=mobile --project=fixture-mobile",
    ],
    [
      "the mobile job's run made to run everything (no projects named)",
      () => [ci.replace(mobileRun, "- run: pnpm test:e2e\n"), config],
      "e2e-mobile: names , not exactly mobile, fixture-mobile",
    ],
    [
      "a project listed in two jobs",
      () => [ci.replace(desktopRun, desktopRun.replace("\n", " --project=mobile\n")), config],
      "mobile: in more than one job (e2e-desktop, e2e-mobile)",
    ],
    [
      "a project run again in a second step of the same job",
      () => [ci.replace(desktopRun, `${desktopRun}      ${desktopRun}`), config],
      "desktop: named 2 times in e2e-desktop",
    ],
    [
      "Lighthouse removed",
      () => [ci.replace(lighthouse, ""), config],
      "e2e-runner-desktop: Lighthouse does not run",
    ],
    [
      "Lighthouse on the lesson page removed",
      () => [ci.replace(lessonLighthouse, ""), config],
      "e2e-runner-desktop: Lighthouse on the lesson page does not run",
    ],
    [
      "Lighthouse on the lesson page replaced by true",
      () => [ci.replace("run: pnpm exec tsx scripts/ci/lighthouse-lesson.ts", "run: true"), config],
      "e2e-runner-desktop: Lighthouse on the lesson page does not run",
    ],
    [
      "Lighthouse on the lesson page allowed to fail",
      () => [
        ci.replace(
          "run: pnpm exec tsx scripts/ci/lighthouse-lesson.ts\n",
          "run: pnpm exec tsx scripts/ci/lighthouse-lesson.ts || true\n",
        ),
        config,
      ],
      "e2e-runner-desktop: Lighthouse on the lesson page does not run",
    ],
    [
      "Lighthouse moved to the mobile job",
      () => [
        ci
          .replace(lighthouse, "")
          .replace(
            "with: { name: playwright-report-mobile, path: playwright-report, retention-days: 7 }\n",
            `with: { name: playwright-report-mobile, path: playwright-report, retention-days: 7 }\n${lighthouse}`,
          ),
        config,
      ],
      "e2e-runner-desktop: Lighthouse does not run",
    ],
    [
      "Lighthouse left in the desktop job as well",
      () => [
        ci.replace(
          "with: { name: playwright-report-desktop, path: playwright-report, retention-days: 7 }\n",
          `with: { name: playwright-report-desktop, path: playwright-report, retention-days: 7 }\n${lighthouse}${lessonLighthouse}`,
        ),
        config,
      ],
      [
        "e2e-desktop: the steps from the start time on are not exactly the pinned ones",
        "Lighthouse runs in more than one job",
      ],
    ],
    [
      "the lesson page's Lighthouse run again in the WebKit job",
      () => [
        ci.replace(
          "with: { name: playwright-report-webkit, path: playwright-report, retention-days: 7 }\n",
          `with: { name: playwright-report-webkit, path: playwright-report, retention-days: 7 }\n${lessonLighthouse}`,
        ),
        config,
      ],
      [
        "e2e-webkit: the steps from the start time on are not exactly the pinned ones",
        "Lighthouse runs in more than one job",
      ],
    ],
    [
      "the runner check missing after the runner job",
      () => [ci.replace(check("no-skipped-runner-tests", "runner-desktop"), ""), config],
      "e2e-runner-desktop: does not run: pnpm exec tsx scripts/ci/no-skipped-runner-tests.ts .tmp/e2e-results.json runner-desktop after the run",
    ],
    [
      "the runner check naming another job's project",
      () => [
        ci.replace(
          check("no-skipped-runner-tests", "runner-desktop"),
          check("no-skipped-runner-tests", "runner-mobile"),
        ),
        config,
      ],
      [
        "e2e-runner-desktop: does not run: pnpm exec tsx scripts/ci/no-skipped-runner-tests.ts .tmp/e2e-results.json runner-desktop after the run",
        "the runner checks name runner-firefox, runner-mobile, runner-mobile, runner-webkit, not each of runner-desktop, runner-mobile, runner-firefox, runner-webkit once",
      ],
    ],
    [
      "a second runner check, for another job's project, in the WebKit job",
      () => [
        ci.replace(
          check("no-skipped-runner-tests", "runner-webkit"),
          check("no-skipped-runner-tests", "runner-webkit runner-firefox"),
        ),
        config,
      ],
      "the runner checks name runner-desktop, runner-firefox, runner-firefox, runner-mobile, runner-webkit, not each of runner-desktop, runner-mobile, runner-firefox, runner-webkit once",
    ],
    [
      "two jobs uploading their report under one name",
      () => [
        ci.replace("name: playwright-report-webkit,", "name: playwright-report-firefox,"),
        config,
      ],
      "the Playwright reports are not named once each: playwright-report-desktop, playwright-report-mobile, playwright-report-desktop-lesson, playwright-report-mobile-lesson, playwright-report-runner-desktop, playwright-report-runner-mobile, playwright-report-firefox, playwright-report-firefox",
    ],
    [
      "the runner-desktop job made to run everything",
      () => [ci.replace(runnerRun, "- run: pnpm test:e2e\n"), config],
      "e2e-runner-desktop: names , not exactly runner-desktop",
    ],
    [
      "the two Chromium runner projects put back in one job",
      () => [
        ci.replace(
          runnerRun,
          "- run: pnpm test:e2e --project=runner-desktop --project=runner-mobile\n",
        ),
        config,
      ],
      "runner-mobile: in more than one job (e2e-runner-desktop, e2e-runner-mobile)",
    ],
    [
      "the runner's Chromium projects moved into the desktop job",
      () => [
        ci
          .replace(runnerRun, "- run: pnpm test:e2e\n")
          .replace(runnerMobileRun, "- run: pnpm test:e2e\n")
          .replace(
            desktopRun,
            desktopRun.replace("\n", " --project=runner-desktop --project=runner-mobile\n"),
          ),
        config,
      ],
      "e2e-desktop: does not run --project=desktop --project=fixture-desktop",
    ],
    [
      "the fixture check missing after the desktop job",
      () => [ci.replace(check("no-skipped-fixture-tests", "desktop fixture-desktop"), ""), config],
      "e2e-desktop: does not run: pnpm exec tsx scripts/ci/no-skipped-fixture-tests.ts .tmp/e2e-results.json desktop fixture-desktop after the run",
    ],
    [
      "the fixture check missing after the mobile job",
      () => [ci.replace(check("no-skipped-fixture-tests", "mobile fixture-mobile"), ""), config],
      "e2e-mobile: does not run: pnpm exec tsx scripts/ci/no-skipped-fixture-tests.ts .tmp/e2e-results.json mobile fixture-mobile after the run",
    ],
    [
      "the fixture check narrowed to one of the job's projects",
      () => [
        ci.replace(
          check("no-skipped-fixture-tests", "mobile fixture-mobile"),
          check("no-skipped-fixture-tests", "mobile"),
        ),
        config,
      ],
      "e2e-mobile: does not run: pnpm exec tsx scripts/ci/no-skipped-fixture-tests.ts .tmp/e2e-results.json mobile fixture-mobile after the run",
    ],
    [
      "a check moved before the run",
      () => {
        const line = check("no-skipped-runner-tests", "runner-desktop");
        return [
          ci.replace(line, "").replace(runnerRun, `- name: early\n${line}      ${runnerRun}`),
          config,
        ];
      },
      "e2e-runner-desktop: does not run: pnpm exec tsx scripts/ci/no-skipped-runner-tests.ts .tmp/e2e-results.json runner-desktop after the run",
    ],
    [
      "the fixture check moved before the run",
      () => {
        const line = check("no-skipped-fixture-tests", "mobile fixture-mobile");
        return [
          ci.replace(line, "").replace(mobileRun, `- name: early\n${line}      ${mobileRun}`),
          config,
        ];
      },
      "e2e-mobile: does not run: pnpm exec tsx scripts/ci/no-skipped-fixture-tests.ts .tmp/e2e-results.json mobile fixture-mobile after the run",
    ],
    ...(
      [
        "e2e-desktop",
        "e2e-mobile",
        "e2e-desktop-lesson",
        "e2e-mobile-lesson",
        "e2e-runner-desktop",
        "e2e-runner-mobile",
        "e2e-firefox",
        "e2e-webkit",
      ] as const
    ).flatMap((id): Mutation[] => [
      [
        `the job ${id} made conditional`,
        () => [
          ci.replace(jobHead(id), `  ${id}:\n    if: github.event_name == 'push'\n    name: `),
          config,
        ],
        `${id}: its if: is not exactly "if: needs.changes.outputs.full != 'false'"`,
      ],
      [
        `the job ${id} waiting on another`,
        () => [ci.replace(jobHead(id), `  ${id}:\n    needs: [static]\n    name: `), config],
        `${id}: its needs: is not exactly "needs: changes"`,
      ],
      [
        `the job ${id} removed`,
        () => [ci.replace(jobHead(id), `  ${id}-gone:\n    name: `), config],
        `${id}: no such job`,
      ],
    ]),
    // Plan item CI6: eight jobs; a ninth is refused.
    [
      "a ninth job running Playwright",
      () => [
        ci.replace(
          "  security:\n",
          "  e2e-more:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pnpm test:e2e --project=other\n\n  security:\n",
        ),
        config,
      ],
      "the Playwright jobs are e2e-desktop, e2e-desktop-lesson, e2e-firefox, e2e-mobile, e2e-mobile-lesson, e2e-more, e2e-runner-desktop, e2e-runner-mobile, e2e-webkit, not e2e-desktop, e2e-desktop-lesson, e2e-firefox, e2e-mobile, e2e-mobile-lesson, e2e-runner-desktop, e2e-runner-mobile, e2e-webkit",
    ],
  );
  // Security on #105: a check is matched as a whole step, not as a piece of text.
  const pinned = (id: string) =>
    `${id}: the steps from the start time on are not exactly the pinned ones`;
  const fixtureMobile = check("no-skipped-fixture-tests", "mobile fixture-mobile");
  const runnerChromium = check("no-skipped-runner-tests", "runner-desktop");
  const fixtureDesktop = check("no-skipped-fixture-tests", "desktop fixture-desktop");
  mutations.push(
    [
      "if: failure() on a fixture check step",
      () => [ci.replace(fixtureMobile, `${fixtureMobile}        if: failure()\n`), config],
      "e2e-mobile: has an if:",
    ],
    [
      "if: failure() on a runner check step",
      () => [ci.replace(runnerChromium, `        if: failure()\n${runnerChromium}`), config],
      "e2e-runner-desktop: has an if:",
    ],
    [
      "a check commented out, with run: 'true' beside it",
      () => [
        ci.replace(
          fixtureMobile,
          `${fixtureMobile.replace("run:", "# run:")}        run: 'true'\n`,
        ),
        config,
      ],
      pinned("e2e-mobile"),
    ],
    [
      "the start time overridden on a check step",
      () => [
        ci.replace(fixtureDesktop, `        env: { E2E_STARTED_AT: 1 }\n${fixtureDesktop}`),
        config,
      ],
      pinned("e2e-desktop"),
    ],
    [
      "the start time overridden on the runner job's check step",
      () => [
        ci.replace(runnerChromium, `        env: { E2E_STARTED_AT: 1 }\n${runnerChromium}`),
        config,
      ],
      pinned("e2e-runner-desktop"),
    ],
    [
      "a step between the runner job's run and its check that overwrites the report",
      () => [
        ci.replace(
          runnerRun,
          `${runnerRun}      - run: cp old-report.json .tmp/e2e-results.json\n`,
        ),
        config,
      ],
      pinned("e2e-runner-desktop"),
    ],
    [
      "a step between the run and its checks that overwrites the report",
      () => [
        ci.replace(
          mobileRun,
          `${mobileRun}      - run: cp old-report.json .tmp/e2e-results.json\n`,
        ),
        config,
      ],
      pinned("e2e-mobile"),
    ],
    [
      "a working-directory on the WebKit job's check",
      () => [
        ci.replace(
          check("no-skipped-runner-tests", "runner-webkit"),
          `        working-directory: elsewhere\n${check("no-skipped-runner-tests", "runner-webkit")}`,
        ),
        config,
      ],
      pinned("e2e-webkit"),
    ],
    [
      "permissions: write-all on e2e-runner-mobile",
      () => [
        ci.replace(
          jobHead("e2e-runner-mobile"),
          "  e2e-runner-mobile:\n    permissions: write-all\n    name: ",
        ),
        config,
      ],
      "e2e-runner-mobile: has its own permissions:",
    ],
    [
      "a job-level env: on e2e-runner-mobile",
      () => [
        ci.replace(
          jobHead("e2e-runner-mobile"),
          "  e2e-runner-mobile:\n    env: { CI: '' }\n    name: ",
        ),
        config,
      ],
      "e2e-runner-mobile: has its own env:",
    ],
    [
      "the runner-desktop job installing another engine",
      () => {
        const body = jobOf(ci, "e2e-runner-desktop");
        return [
          ci.replace(body, body.replace("--with-deps chromium\n", "--with-deps firefox\n")),
          config,
        ];
      },
      "e2e-runner-desktop: does not install chromium",
    ],
    [
      "the Firefox job installing WebKit as well",
      () => [ci.replace("--with-deps firefox\n", "--with-deps firefox webkit\n"), config],
      "e2e-firefox: does not install firefox",
    ],
    [
      "the Firefox job installing WebKit in a second step",
      () => [
        ci.replace(
          "      - run: pnpm exec playwright install --with-deps firefox\n",
          "      - run: pnpm exec playwright install --with-deps firefox\n      - run: pnpm exec playwright install --with-deps webkit\n",
        ),
        config,
      ],
      "e2e-firefox: installs more than its engine",
    ],
    [
      "permissions: write-all on e2e-mobile",
      () => [
        ci.replace(jobHead("e2e-mobile"), "  e2e-mobile:\n    permissions: write-all\n    name: "),
        config,
      ],
      "e2e-mobile: has its own permissions:",
    ],
    [
      "the workflow's token widened",
      () => [
        ci.replace("permissions:\n  contents: read\n\n", "permissions: write-all\n\n"),
        config,
      ],
      "the workflow's permissions are not contents: read",
    ],
    [
      "a job-level env: on e2e-desktop",
      () => [
        ci.replace(jobHead("e2e-desktop"), "  e2e-desktop:\n    env: { CI: '' }\n    name: "),
        config,
      ],
      "e2e-desktop: has its own env:",
    ],
  );
  // Reviewer and security on #170: no matrix, the pinned actions, the token kept off disk.
  mutations.push(
    [
      "a matrix on the WebKit job",
      () => [
        ci.replace(
          jobHead("e2e-webkit"),
          "  e2e-webkit:\n    strategy:\n      matrix: { shard: [1, 2] }\n    name: ",
        ),
        config,
      ],
      "e2e-webkit: has its own strategy:",
    ],
    [
      "actions/checkout@v4 replaced by another action in the Firefox job",
      () => {
        const body = jobOf(ci, "e2e-firefox");
        return [
          ci.replace(
            body,
            body.replace("- uses: actions/checkout@v4\n", "- uses: someone/checkout@v4\n"),
          ),
          config,
        ];
      },
      [
        "e2e-firefox: uses - uses: someone/checkout@v4, - uses: pnpm/action-setup@v4, - uses: actions/setup-node@v4, - uses: actions/upload-artifact@v4, not exactly the pinned actions",
        "e2e-firefox: its checkout is not exactly the pinned one (persist-credentials: false)",
      ],
    ],
    [
      "an action's tag moved in the mobile job",
      () => {
        const body = jobOf(ci, "e2e-mobile");
        return [
          ci.replace(body, body.replace("actions/setup-node@v4\n", "actions/setup-node@main\n")),
          config,
        ];
      },
      "e2e-mobile: uses - uses: actions/checkout@v4, - uses: pnpm/action-setup@v4, - uses: actions/setup-node@main, - uses: actions/upload-artifact@v4, not exactly the pinned actions",
    ],
    [
      "persist-credentials: false removed in the runner-mobile job",
      () => {
        const body = jobOf(ci, "e2e-runner-mobile");
        return [
          ci.replace(body, body.replace("        with: { persist-credentials: false }\n", "")),
          config,
        ];
      },
      "e2e-runner-mobile: its checkout is not exactly the pinned one (persist-credentials: false)",
    ],
    [
      "persist-credentials set to true in the desktop job",
      () => {
        const body = jobOf(ci, "e2e-desktop");
        return [
          ci.replace(
            body,
            body.replace("persist-credentials: false }", "persist-credentials: true }"),
          ),
          config,
        ];
      },
      "e2e-desktop: its checkout is not exactly the pinned one (persist-credentials: false)",
    ],
  );
  // The projects (plan item CI2): each runner spec file runs in exactly one project of each
  // Chromium pair, by its name alone.
  const projectLine = (name: string) =>
    new RegExp(`name: "${name}",\\n\\s*testMatch: RUNNER_SPECS,`);
  const ignoring = (name: string) =>
    new RegExp(
      `(name: "${name}", \\.\\.\\.\\w+, testIgnore: \\[FIXTURE_SPECS), RUNNER_SPECS, \\.\\.\\.LESSON_SPECS\\]`,
    );
  mutations.push(
    [
      "the runner projects limited to runner.spec.ts again (the probe's files would not run there)",
      () => [
        ci,
        config.replace(
          'export const RUNNER_SPECS = "runner*.spec.ts";',
          'export const RUNNER_SPECS = "runner.spec.ts";',
        ),
      ],
      "runner-firefox: not a Desktop Firefox project limited to the runner's specs",
    ],
    [
      "runner-desktop matching less than the runner's specs",
      () => [
        ci,
        config.replace(
          projectLine("runner-desktop"),
          'name: "runner-desktop",\n      testMatch: "runner.spec.ts",',
        ),
      ],
      "runner-desktop: not a Desktop Chrome project limited to the runner's specs",
    ],
    [
      "runner-mobile not on a phone",
      () => [
        ci,
        config.replace(
          /(name: "runner-mobile",\n\s*testMatch: RUNNER_SPECS,\n\s*use: \{ \.\.\.devices\[)"Pixel 7"/,
          '$1"Desktop Chrome"',
        ),
      ],
      "runner-mobile: not a Pixel 7 project limited to the runner's specs",
    ],
    // qa on #151: a key placed before `name:` (a filter on the project's tests) must be seen
    // as well as one after it.
    ...(
      [
        ["runner-desktop", "Desktop Chrome"],
        ["runner-mobile", "Pixel 7"],
        ["runner-firefox", "Desktop Firefox"],
        ["runner-webkit", "Desktop Safari"],
      ] as const
    ).flatMap(([name, device]): Mutation[] =>
      ["grepInvert: /./,", "grep: /no such title/,"].map((filter) => [
        `${name} given ${filter} before its name`,
        () => [
          ci,
          config.replace(`{\n      name: "${name}",`, `{\n      ${filter}\n      name: "${name}",`),
        ],
        `${name}: not a ${device} project limited to the runner's specs`,
      ]),
    ),
    [
      "runner-desktop dropped from the configuration",
      () => [
        ci,
        config.replace(
          projectLine("runner-desktop"),
          'name: "runner-gone",\n      testMatch: RUNNER_SPECS,',
        ),
      ],
      "runner-desktop: not a Desktop Chrome project limited to the runner's specs",
    ],
    [
      "desktop ignoring one pattern more",
      () => [
        ci,
        config.replace(
          ignoring("desktop"),
          '$1, RUNNER_SPECS, ...LESSON_SPECS, "course*.spec.ts"]',
        ),
      ],
      "desktop: not a Desktop Chrome project ignoring exactly the fixture, runner and lesson specs",
    ],
    [
      "mobile running the runner's specs again (twice in Chromium on a phone)",
      () => [ci, config.replace(ignoring("mobile"), "$1, ...LESSON_SPECS]")],
      "mobile: not a Pixel 7 project ignoring exactly the fixture, runner and lesson specs",
    ],
  );
  // Plan item CI4 (decision 0025): when the jobs run. Each change below would let a job be
  // skipped, or a run be missed or cancelled, where it must not.
  const notIf = (id: string) =>
    `${id}: its if: is not exactly "if: needs.changes.outputs.full != 'false'"`;
  const notNeeds = (id: string) => `${id}: its needs: is not exactly "needs: changes"`;
  const gated = `    needs: changes\n    if: needs.changes.outputs.full != 'false'\n`;
  const inJob = (id: string, from: string, to: string) => {
    const body = jobOf(ci, id);
    expect(body.includes(from), `${id} holds ${JSON.stringify(from)}`).toBe(true);
    return ci.replace(body, body.replace(from, to));
  };
  mutations.push(
    ...(["e2e-desktop", "e2e-webkit", "e2e-mobile-lesson", "migrations"] as const).flatMap(
      (id): Mutation[] => [
        [
          `${id} run only when "full" is exactly true`,
          () => [inJob(id, "full != 'false'", "full == 'true'"), config],
          notIf(id),
        ],
        [
          `${id} skipped on every pull request that is not docs only as well`,
          () => [
            inJob(
              id,
              "full != 'false'\n",
              "full != 'false' && github.event_name != 'pull_request'\n",
            ),
            config,
          ],
          notIf(id),
        ],
        [
          `${id} waiting on changes and static`,
          () => [inJob(id, "    needs: changes\n", "    needs: [changes, static]\n"), config],
          notNeeds(id),
        ],
        [
          `${id} with the if: and without the needs:`,
          () => [inJob(id, "    needs: changes\n", ""), config],
          notNeeds(id),
        ],
        [
          `${id} given a second if:`,
          () => [inJob(id, gated, `${gated}    if: always()\n`), config],
          notIf(id),
        ],
        [
          `${id}'s two lines moved away from its name`,
          () => [
            inJob(
              id,
              `${gated}    runs-on: ubuntu-latest\n`,
              `    runs-on: ubuntu-latest\n${gated}`,
            ),
            config,
          ],
          `${id}: the two lines are not directly under its name`,
        ],
      ],
    ),
    ...(["static", "unit", "content", "security", "changes"] as const).map((id): Mutation => [
      `${id} given the docs-only condition`,
      () => [ci.replace(jobHead(id), `  ${id}:\n${gated}    name: `), config],
      `${id}: has a job-level needs: or if:`,
    ]),
    [
      "the migrations job removed",
      () => [ci.replace(jobHead("migrations"), "  migrations-gone:\n    name: "), config],
      "migrations: no such job",
    ],
    [
      "changes given a third output",
      () => [
        inJob(
          "changes",
          "      full: ${{ steps.decide.outputs.full }}\n",
          "      full: ${{ steps.decide.outputs.full }}\n      more: x\n",
        ),
        config,
      ],
      "changes: not exactly the pinned job",
    ],
    [
      "full taken from somewhere other than the decide step",
      () => [inJob("changes", "full: ${{ steps.decide.outputs.full }}", "full: 'false'"), config],
      "changes: not exactly the pinned job",
    ],
    [
      "the decide step allowed to fail",
      () => [
        inJob(
          "changes",
          "        run: scripts/ci/changes.sh\n",
          "        continue-on-error: true\n        run: scripts/ci/changes.sh\n",
        ),
        config,
      ],
      "changes: not exactly the pinned job",
    ],
    [
      "the decide step's command changed",
      () => [
        inJob("changes", "run: scripts/ci/changes.sh\n", "run: scripts/ci/changes.sh || true\n"),
        config,
      ],
      "changes: not exactly the pinned job",
    ],
    [
      "the decide step's base taken from the push event",
      () => [inJob("changes", "github.event.pull_request.base.sha", "github.event.before"), config],
      "changes: not exactly the pinned job",
    ],
    [
      "course code run on the docs-only answer",
      () => [inJob("content-exec", "outputs.exec == 'true'", "outputs.full == 'true'"), config],
      "content-exec: not exactly the pinned call",
    ],
    [
      "the course-code call given write access",
      () => [inJob("content-exec", "      contents: read\n", "      contents: write\n"), config],
      "content-exec: not exactly the pinned call",
    ],
    ...(
      [
        "push:\n    branches: [main]",
        "schedule:\n    - cron: '0 3 * * *'",
        "workflow_dispatch:",
      ] as const
    ).map((trigger): Mutation => [
      `ci.yml given ${trigger.split(":")[0]} again`,
      () => [ci.replace("  workflow_call:\n", `  workflow_call:\n  ${trigger}\n`), config],
      "the trigger is not exactly pull_request and workflow_call",
    ]),
    [
      "the nightly's call removed",
      () => [ci.replace("  workflow_call:\n", ""), config],
      "the trigger is not exactly pull_request and workflow_call",
    ],
    [
      "the concurrency group without the ref",
      () => [ci.replace("group: ci-${{ github.ref }}", "group: ci"), config],
      "the concurrency is not the pinned one",
    ],
    [
      "a newer push no longer cancelling the run",
      () => [
        ci.replace(
          "cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
          "cancel-in-progress: false",
        ),
        config,
      ],
      "the concurrency is not the pinned one",
    ],
  );
  // Plan item CI6: the lesson projects and their two jobs. Each change below would let a lesson
  // journey run twice, not at all, on another device, or unchecked.
  const lessonRun = (device: string) => `- run: pnpm test:e2e --project=${device}-lesson\n`;
  const lessonCheck = check("no-skipped-lesson-tests", "desktop-lesson");
  const lessonProject = (name: string, shared: string) =>
    `{ name: "${name}", ...${shared}, testMatch: LESSON_SPECS },\n`;
  const notLesson = (name: string, device: string) =>
    `${name}-lesson: not a ${device} project matching exactly the lesson specs`;
  mutations.push(
    [
      "mobile-lesson without its device",
      () => [
        ci,
        config.replace(
          lessonProject("mobile-lesson", "MOBILE"),
          '{ name: "mobile-lesson", testMatch: LESSON_SPECS },\n',
        ),
      ],
      notLesson("mobile", "Pixel 7"),
    ],
    [
      "mobile-lesson on the desktop device",
      () => [
        ci,
        config.replace(
          lessonProject("mobile-lesson", "MOBILE"),
          lessonProject("mobile-lesson", "DESKTOP"),
        ),
      ],
      notLesson("mobile", "Pixel 7"),
    ],
    [
      "MOBILE on another phone",
      () => [ci, config.replace('devices["Pixel 7"] } };', 'devices["Pixel 5"] } };')],
      [
        "mobile: not a Pixel 7 project ignoring exactly the fixture, runner and lesson specs",
        notLesson("mobile", "Pixel 7"),
      ],
    ],
    [
      "desktop-lesson given a retry",
      () => [
        ci,
        config.replace(
          lessonProject("desktop-lesson", "DESKTOP"),
          '{ name: "desktop-lesson", ...DESKTOP, testMatch: LESSON_SPECS, retries: 2 },\n',
        ),
      ],
      notLesson("desktop", "Desktop Chrome"),
    ],
    [
      "desktop-lesson given a filter before its name",
      () => [
        ci,
        config.replace(
          lessonProject("desktop-lesson", "DESKTOP"),
          '{ grepInvert: /./, name: "desktop-lesson", ...DESKTOP, testMatch: LESSON_SPECS },\n',
        ),
      ],
      notLesson("desktop", "Desktop Chrome"),
    ],
    [
      "desktop-lesson matching one lesson file only",
      () => [
        ci,
        config.replace(
          lessonProject("desktop-lesson", "DESKTOP"),
          '{ name: "desktop-lesson", ...DESKTOP, testMatch: "lesson-run.spec.ts" },\n',
        ),
      ],
      notLesson("desktop", "Desktop Chrome"),
    ],
    [
      "desktop running the lesson files again",
      () => [ci, config.replace(ignoring("desktop"), "$1, RUNNER_SPECS]")],
      "desktop: not a Desktop Chrome project ignoring exactly the fixture, runner and lesson specs",
    ],
    [
      "LESSON_SPECS widened to every lesson file",
      () => [
        ci,
        config.replace(
          'export const LESSON_SPECS = ["lesson-run.spec.ts", "lesson-drafts.spec.ts"];',
          'export const LESSON_SPECS = ["lesson*.spec.ts"];',
        ),
      ],
      [
        "desktop: not a Desktop Chrome project ignoring exactly the fixture, runner and lesson specs",
        notLesson("desktop", "Desktop Chrome"),
        notLesson("mobile", "Pixel 7"),
      ],
    ],
    [
      "a project in the configuration that no job runs",
      () => [
        ci,
        config.replace(
          lessonProject("mobile-lesson", "MOBILE"),
          `${lessonProject("mobile-lesson", "MOBILE")}    { name: "tablet", ...MOBILE },\n`,
        ),
      ],
      "the configuration's projects are desktop, desktop-lesson, fixture-desktop, fixture-mobile, mobile, mobile-lesson, runner-desktop, runner-firefox, runner-mobile, runner-webkit, tablet, not the ten projects",
    ],
    [
      "the lesson check missing after the desktop lesson job",
      () => [ci.replace(lessonCheck, ""), config],
      [
        "e2e-desktop-lesson: does not run: pnpm exec tsx scripts/ci/no-skipped-lesson-tests.ts .tmp/e2e-results.json desktop-lesson after the run",
        "the lesson checks name mobile-lesson, not each of desktop-lesson, mobile-lesson once",
      ],
    ],
    [
      "the lesson check naming the other lesson project",
      () => [ci.replace(lessonCheck, check("no-skipped-lesson-tests", "mobile-lesson")), config],
      [
        pinned("e2e-desktop-lesson"),
        "the lesson checks name mobile-lesson, mobile-lesson, not each of desktop-lesson, mobile-lesson once",
      ],
    ],
    [
      "the lesson job checked with the fixture check instead",
      () => [ci.replace(lessonCheck, check("no-skipped-fixture-tests", "desktop-lesson")), config],
      pinned("e2e-desktop-lesson"),
    ],
    [
      "the lesson check moved before its run",
      () => [
        ci
          .replace(lessonCheck, "")
          .replace(
            lessonRun("desktop"),
            `- name: early\n${lessonCheck}      ${lessonRun("desktop")}`,
          ),
        config,
      ],
      "e2e-desktop-lesson: does not run: pnpm exec tsx scripts/ci/no-skipped-lesson-tests.ts .tmp/e2e-results.json desktop-lesson after the run",
    ],
    [
      "the start time overridden on the lesson check",
      () => [ci.replace(lessonCheck, `        env: { E2E_STARTED_AT: 1 }\n${lessonCheck}`), config],
      pinned("e2e-desktop-lesson"),
    ],
    [
      "the lesson check allowed to fail",
      () => [ci.replace(lessonCheck, `        continue-on-error: true\n${lessonCheck}`), config],
      "e2e-desktop-lesson: has continue-on-error",
    ],
    [
      "the mobile lesson job running desktop-lesson too",
      () => [
        ci.replace(
          lessonRun("mobile"),
          "- run: pnpm test:e2e --project=mobile-lesson --project=desktop-lesson\n",
        ),
        config,
      ],
      "desktop-lesson: in more than one job (e2e-desktop-lesson, e2e-mobile-lesson)",
    ],
    [
      "the lesson projects run in the main jobs instead",
      () => [
        ci
          .replace(lessonRun("desktop"), "- run: pnpm test:e2e\n")
          .replace(lessonRun("mobile"), "- run: pnpm test:e2e\n")
          .replace(desktopRun, desktopRun.replace("\n", " --project=desktop-lesson\n"))
          .replace(mobileRun, mobileRun.replace("\n", " --project=mobile-lesson\n")),
        config,
      ],
      [
        "e2e-desktop: does not run --project=desktop --project=fixture-desktop",
        "e2e-desktop-lesson: names , not exactly desktop-lesson",
      ],
    ],
    [
      "the lesson job installing another engine",
      () => [
        inJob("e2e-mobile-lesson", "--with-deps chromium\n", "--with-deps chromium firefox\n"),
        config,
      ],
      "e2e-mobile-lesson: does not install chromium",
    ],
  );
  it.each([
    "playwright test --grep-invert fixture",
    "playwright test --pass-with-no-tests",
    "true",
  ])("notices package.json's test:e2e changed to %s", (command) => {
    const mutated = packageJson.replace(
      '"test:e2e": "playwright test"',
      `"test:e2e": "${command}"`,
    );
    expect(mutated).not.toBe(packageJson);
    expect(playwrightGateProblems(ci, config, mutated)).toContain(
      "package.json's test:e2e is not exactly `playwright test`",
    );
  });

  it.each(mutations)("notices %s", (_, mutate, problem) => {
    const [mutatedCi, mutatedConfig] = mutate();
    expect(mutatedCi + mutatedConfig, "the mutation changed something").not.toBe(ci + config);
    const found = playwrightGateProblems(mutatedCi, mutatedConfig);
    for (const one of typeof problem === "string" ? [problem] : problem)
      expect(found).toContain(one);
  });

  it("has no two mutations of the same name", () => {
    expect(new Set(mutations.map(([name]) => name)).size).toBe(mutations.length);
  });
});
