import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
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
      "runner-probe-control.spec.ts",
      "runner-probe.spec.ts",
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
    expect(unpinnedRunnerTests(pinnedReport("expected", rest), ["desktop"])).toEqual([
      `desktop › ${first}: missing (pinned in scripts/ci/runner-journeys.json)`,
      `desktop: ${rest.length} runner journeys ran, ${RUNNER_JOURNEYS.length} are pinned`,
    ]);
  });

  it("a journey moved to another file, or filtered out of one project, is noticed", () => {
    const moved = RUNNER_JOURNEYS.map((name, i) => (i === 0 ? `runner-moved.spec.ts › x` : name));
    expect(unpinnedRunnerTests(pinnedReport("expected", moved), ["mobile"])).toContain(
      `mobile › ${RUNNER_JOURNEYS[0]}: missing (pinned in scripts/ci/runner-journeys.json)`,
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
      "runner-webkit › runner.spec.ts › /dev/runner › case 1: skipped",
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
      "desktop › runner.spec.ts › /dev/runner › case 0: skipped",
      "mobile › runner.spec.ts › /dev/runner › case 1: skipped",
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
    expect(skippedRunnerTests(report([tests]), ["desktop", "mobile"])).toEqual([]);
    expect(skippedRunnerTests(report([tests]), ["runner-firefox", "runner-webkit"])).toEqual([
      "runner-webkit › runner.spec.ts › /dev/runner › case 0: skipped",
    ]);
    expect(skippedRunnerTests(report([everywhere()]), [])).toEqual(["no projects named"]);
    expect(skippedRunnerTests(report([everywhere()]), ["desktop", "runner-chrome"])).toEqual([
      "unknown projects: runner-chrome",
    ]);
  });

  it("tells the log how many runner tests ran in each project", () => {
    const tests = everywhere().filter((entry) => entry.projectName !== "mobile");
    expect(runnerTestCounts(report([everywhere(), tests]), RUNNER_PROJECTS)).toBe(
      "desktop 2, mobile 1, runner-firefox 2, runner-webkit 2",
    );
  });
});

describe("the report it reads is this run's", () => {
  const now = () => String(Math.floor(Date.now() / 1000));
  const fresh = JSON.stringify(report([everywhere()]));
  const pinned = ["runner.spec.ts › /dev/runner › case 0"];

  it("accepts a report written after the run began, and summarises it", () => {
    expect(checkRunnerReport(fresh, ["desktop"], now(), pinned)).toEqual({
      problems: [],
      summary: "desktop 1 (1 pinned)",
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
      expect(checkRunnerReport(text, ["desktop"], started, pinned).problems).toEqual([
        "the Playwright report is older than this run (or has no start time): run the tests again",
      ]);
    }
  });

  it("refuses without the run's start time, without a report (and says when one is written), and with one that is not JSON", () => {
    for (const started of [undefined, "", "soon", "0"]) {
      expect(checkRunnerReport(fresh, ["desktop"], started).problems[0]).toMatch(
        /^E2E_STARTED_AT is not set/,
      );
    }
    expect(checkRunnerReport(null, ["desktop"], now()).problems).toEqual([
      "no Playwright JSON report: it is written only when the run has CI=1",
    ]);
    expect(checkRunnerReport("{", ["desktop"], now()).problems).toEqual([
      "the Playwright report is not JSON",
    ]);
    // JSON, but not a report: a readable refusal, not a TypeError.
    for (const text of ["null", "7", '"report"', "[]"]) {
      expect(checkRunnerReport(text, ["desktop"], now()).problems, text).toEqual([
        "the Playwright report is not a JSON object",
      ]);
    }
  });

  it("as a command: exit 0 when clean, 1 with the list when not, 1 when the report is missing", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "skipped-"));
    const script = path.resolve(import.meta.dirname, "../scripts/ci/no-skipped-runner-tests.ts");
    const runWith = (file: string, projects = [...RUNNER_PROJECTS], command = script) =>
      spawnSync(process.execPath, ["--import", "tsx", command, file, ...projects], {
        encoding: "utf8",
        env: { ...process.env, E2E_STARTED_AT: now() },
      });

    const clean = path.join(dir, "clean.json");
    writeFileSync(clean, JSON.stringify(pinnedReport()));
    const ok = runWith(clean);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain("desktop, mobile, runner-firefox, runner-webkit");
    const n = RUNNER_JOURNEYS.length;
    expect(ok.stdout).toContain(
      `desktop ${n}, mobile ${n}, runner-firefox ${n}, runner-webkit ${n} (${n} pinned)`,
    );
    expect(runWith(clean, []).status).toBe(1);

    // The committed list is what the command compares with: a report short of one fails.
    const short = path.join(dir, "short.json");
    writeFileSync(short, JSON.stringify(pinnedReport("expected", RUNNER_JOURNEYS.slice(1))));
    const missing = runWith(short);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain(`desktop › ${RUNNER_JOURNEYS[0]}: missing`);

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
  });
});

/** The text of a job of a workflow: from its key to the next job's. */
function jobOf(text: string, id: string): string {
  const start = text.indexOf(`\n  ${id}:\n`);
  if (start < 0) return "";
  const next = text.slice(start + 1).search(/\n {2}[\w-]+:\n/);
  return next < 0 ? text.slice(start) : text.slice(start, start + 1 + next);
}

/**
 * What would quietly switch the Playwright gate off, or let a flaky journey pass on a
 * second try. Empty when the three jobs and the configuration are as they must be.
 */
function playwrightGateProblems(ci: string, config: string): string[] {
  const problems: string[] = [];
  const runnerCheck = (projects: string) =>
    `run: pnpm exec tsx scripts/ci/no-skipped-runner-tests.ts .tmp/e2e-results.json ${projects}\n`;
  const fixtureCheck = (projects: string) =>
    `run: pnpm exec tsx scripts/ci/no-skipped-fixture-tests.ts .tmp/e2e-results.json ${projects}\n`;
  // Plan 11.8: the journeys are split into jobs, never trimmed. Each job runs exactly its
  // projects and checks them after the run: the runner's check for the projects that run
  // the runner's specs, the fixture check for those that run the fixture server's.
  const jobs = [
    {
      id: "e2e-desktop",
      engines: "chromium",
      projects: ["desktop", "fixture-desktop"],
      checks: [runnerCheck("desktop"), fixtureCheck("desktop fixture-desktop")],
    },
    {
      id: "e2e-mobile",
      engines: "chromium",
      projects: ["mobile", "fixture-mobile"],
      checks: [runnerCheck("mobile"), fixtureCheck("mobile fixture-mobile")],
    },
    {
      id: "e2e-engines",
      engines: "firefox webkit",
      projects: ["runner-firefox", "runner-webkit"],
      checks: [runnerCheck("runner-firefox runner-webkit")],
    },
  ] as const;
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
  for (const { id, engines, projects, checks } of jobs) {
    const body = jobOf(ci, id);
    if (!body) {
      problems.push(`${id}: no such job`);
      continue;
    }
    const selection = projects.map((project) => `--project=${project}`).join(" ");
    // Waiting on another job would let that job's failure or skip skip this one.
    if (/^ {4}needs:/m.test(body)) problems.push(`${id}: has needs:`);
    // Neither the job nor any step may be made conditional or allowed to fail.
    if (/^\s+(?:- )?if:/m.test(body)) {
      // The upload of the report on failure is the one allowed condition.
      const ifs = body.match(/^\s+(?:- )?if:.*$/gm) ?? [];
      if (ifs.some((line) => line.trim() !== "if: failure()")) problems.push(`${id}: has an if:`);
    }
    if (/continue-on-error/.test(body)) problems.push(`${id}: has continue-on-error`);
    if (!body.includes(`- run: pnpm exec playwright install --with-deps ${engines}\n`))
      problems.push(`${id}: does not install ${engines}`);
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
  // Every pull request runs the gate: a filter on the trigger would skip it for some.
  const trigger = ci.slice(ci.search(/^on:/m), ci.search(/^concurrency:/m));
  const pullRequest = /^ {2}pull_request:.*\n((?: {4}.*\n)*)/m.exec(trigger);
  if (!pullRequest) problems.push("the workflow does not run on pull_request");
  else if (/^ {4}(paths|paths-ignore|branches|branches-ignore|types):/m.test(pullRequest[1] ?? ""))
    problems.push("the pull_request trigger is filtered");
  if (!jobOf(ci, "e2e-desktop").includes("run: pnpm dlx @lhci/cli@0.16.1 autorun\n"))
    problems.push("e2e-desktop: Lighthouse does not run");
  const named = [...ci.matchAll(/--project=([\w-]+)/g)].map((match) => match[1]).sort();
  for (const project of new Set(named)) {
    if (named.filter((name) => name === project).length > 1)
      problems.push(`${project}: in more than one job`);
  }
  // The runner's four projects, and the fixture server's two (plan item FX1).
  const every = [...RUNNER_PROJECTS, "fixture-desktop", "fixture-mobile"].sort();
  if (JSON.stringify(named) !== JSON.stringify(every))
    problems.push(`the jobs run ${named.join(", ")}, not the six projects`);
  if (!/^\s*retries: isCI \? 0 : \d+,$/m.test(config)) problems.push("CI retries are not 0");
  if (!/^\s*workers: isCI \? 1 : undefined,$/m.test(config)) problems.push("CI workers are not 1");
  if (
    !config.includes('E2E_RESULTS = ".tmp/e2e-results.json"') ||
    !config.includes('["json", { outputFile: E2E_RESULTS }]')
  )
    problems.push("the JSON report is not written where the check reads it");
  for (const [name, device] of [
    ["runner-firefox", "Desktop Firefox"],
    ["runner-webkit", "Desktop Safari"],
  ]) {
    const project = new RegExp(
      `name: "${name}",\\s*testMatch: "runner\\*\\.spec\\.ts",\\s*use: \\{ \\.\\.\\.devices\\["${device}"\\] \\}`,
    );
    if (!project.test(config))
      problems.push(`${name}: not a ${device} project limited to the runner's specs`);
  }
  return problems;
}

// Plan 11.8: past 15 minutes the journeys are split into parallel jobs, never trimmed.
// With Firefox and WebKit the one job took 21.5 minutes, so it became two; Chromium's then
// passed 15 minutes with the fixture server's projects (#102), so it is two as well.
describe("the Playwright jobs", () => {
  const ci = readFileSync(path.resolve(import.meta.dirname, "../.github/workflows/ci.yml"), "utf8");
  const config = readFileSync(path.resolve(import.meta.dirname, "../playwright.config.ts"), "utf8");

  it("run, check and gate all six projects in three jobs (each checked after its run), with Lighthouse, no retries and one worker", () => {
    expect(playwrightGateProblems(ci, config)).toEqual([]);
  });

  // Each change below would switch part of the gate off and leave CI green; each is seen.
  const mutations: [string, () => [string, string], string][] = [
    [
      "the engines' job switched off with if: false",
      () => [
        ci.replace(
          "    name: Playwright runner (Firefox and WebKit)\n",
          "    name: Playwright runner (Firefox and WebKit)\n    if: false\n",
        ),
        config,
      ],
      "e2e-engines: has an if:",
    ],
    [
      "a step's if: changed to always()",
      () => [ci.replace("if: failure()", "if: always() && false"), config],
      "e2e-desktop: has an if:",
    ],
    [
      "the check step allowed to fail",
      () => [
        ci.replace(
          "      - name: No runner test skipped (desktop)\n",
          "      - name: No runner test skipped (desktop)\n        continue-on-error: true\n",
        ),
        config,
      ],
      "e2e-desktop: has continue-on-error",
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
      "e2e-desktop: Lighthouse does not run",
    ],
    [
      "the engines' run trimmed to one project",
      () => [
        ci.replace(
          "--project=runner-firefox --project=runner-webkit\n",
          "--project=runner-firefox\n",
        ),
        config,
      ],
      "e2e-engines: does not run --project=runner-firefox --project=runner-webkit",
    ],
    [
      "the fixture server's project dropped from the desktop job",
      () => [ci.replace(" --project=fixture-desktop\n", "\n"), config],
      "the jobs run desktop, fixture-mobile, mobile, runner-firefox, runner-webkit, not the six projects",
    ],
    [
      "the run's start time not recorded",
      () => [ci.replace('- run: echo "E2E_STARTED_AT=$(date +%s)" >> "$GITHUB_ENV"\n', ""), config],
      "e2e-desktop: does not record when the run began",
    ],
    [
      "the engines' job waiting on another",
      () => [
        ci.replace(
          "    name: Playwright runner (Firefox and WebKit)\n",
          "    name: Playwright runner (Firefox and WebKit)\n    needs: [static]\n",
        ),
        config,
      ],
      "e2e-engines: has needs:",
    ],
    ...(
      [
        "paths: [src/**]",
        "paths-ignore: [docs/**]",
        "branches: [main]",
        // Only some events of a pull request: a push to it would not run the gate.
        "types: [opened]",
      ] as const
    ).map((filter): [string, () => [string, string], string] => [
      `the pull_request trigger filtered by ${filter}`,
      () => [ci.replace("on:\n  pull_request:\n", `on:\n  pull_request:\n    ${filter}\n`), config],
      "the pull_request trigger is filtered",
    ]),
  ];
  // The split of Chromium's journeys (plan 11.8): nothing it moved may fall out of the gate.
  const mobileRun = "- run: pnpm test:e2e --project=mobile --project=fixture-mobile\n";
  const desktopRun = "- run: pnpm test:e2e --project=desktop --project=fixture-desktop\n";
  const check = (script: string, projects: string) =>
    `        run: pnpm exec tsx scripts/ci/${script}.ts .tmp/e2e-results.json ${projects}\n`;
  const lighthouse =
    "      # Reuses the production build made by the Playwright web server.\n      - name: Lighthouse (performance and accessibility >= 90)\n        run: pnpm dlx @lhci/cli@0.16.1 autorun\n";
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
      "mobile: in more than one job",
    ],
    [
      "a project run again in a second step of the same job",
      () => [ci.replace(desktopRun, `${desktopRun}      ${desktopRun}`), config],
      "desktop: in more than one job",
    ],
    [
      "Lighthouse removed",
      () => [ci.replace(lighthouse, ""), config],
      "e2e-desktop: Lighthouse does not run",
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
      "e2e-desktop: Lighthouse does not run",
    ],
    [
      "the runner check missing after the mobile job",
      () => [ci.replace(check("no-skipped-runner-tests", "mobile"), ""), config],
      "e2e-mobile: does not run: pnpm exec tsx scripts/ci/no-skipped-runner-tests.ts .tmp/e2e-results.json mobile after the run",
    ],
    [
      "the runner check missing after the desktop job",
      () => [ci.replace(check("no-skipped-runner-tests", "desktop"), ""), config],
      "e2e-desktop: does not run: pnpm exec tsx scripts/ci/no-skipped-runner-tests.ts .tmp/e2e-results.json desktop after the run",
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
        const line = check("no-skipped-runner-tests", "mobile");
        return [
          ci.replace(line, "").replace(mobileRun, `- name: early\n${line}      ${mobileRun}`),
          config,
        ];
      },
      "e2e-mobile: does not run: pnpm exec tsx scripts/ci/no-skipped-runner-tests.ts .tmp/e2e-results.json mobile after the run",
    ],
    ...(["e2e-desktop", "e2e-mobile"] as const).flatMap(
      (id): [string, () => [string, string], string][] => [
        [
          `the job ${id} made conditional`,
          () => [
            ci.replace(jobHead(id), `  ${id}:\n    if: github.event_name == 'push'\n    name: `),
            config,
          ],
          `${id}: has an if:`,
        ],
        [
          `the job ${id} waiting on another`,
          () => [ci.replace(jobHead(id), `  ${id}:\n    needs: [static]\n    name: `), config],
          `${id}: has needs:`,
        ],
        [
          `the job ${id} removed`,
          () => [ci.replace(jobHead(id), `  ${id}-gone:\n    name: `), config],
          `${id}: no such job`,
        ],
      ],
    ),
    [
      "a fourth job running Playwright",
      () => [
        ci.replace(
          "  security:\n",
          "  e2e-more:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pnpm test:e2e --project=other\n\n  security:\n",
        ),
        config,
      ],
      "the Playwright jobs are e2e-desktop, e2e-engines, e2e-mobile, e2e-more, not e2e-desktop, e2e-engines, e2e-mobile",
    ],
  );
  mutations.push([
    "the engines' projects limited to runner.spec.ts again (the probe's files would not run there)",
    () => [ci, config.replaceAll('testMatch: "runner*.spec.ts"', 'testMatch: "runner.spec.ts"')],
    "runner-firefox: not a Desktop Firefox project limited to the runner's specs",
  ]);
  it.each(mutations)("notices %s", (_, mutate, problem) => {
    const [mutatedCi, mutatedConfig] = mutate();
    expect(mutatedCi + mutatedConfig, "the mutation changed something").not.toBe(ci + config);
    expect(playwrightGateProblems(mutatedCi, mutatedConfig)).toContain(problem);
  });
});
