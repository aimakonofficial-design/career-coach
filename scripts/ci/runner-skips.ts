/**
 * Fails CI if any test of e2e/runner.spec.ts was skipped, or did not run, in any of the
 * four Playwright projects (plan phase 2, section 11.4). Reads the JSON reporter's output.
 * The four run in two CI jobs (plan 11.8: the job passed 15 minutes), so each job names
 * the projects it ran; together they must name all four (tests/ci-skipped-tests.test.ts).
 *
 * The command is scripts/ci/no-skipped-runner-tests.ts; this file only judges a report.
 */

export const RUNNER_PROJECTS = ["desktop", "mobile", "runner-firefox", "runner-webkit"] as const;
const RUNNER_FILE = "runner.spec.ts";

type ReportTest = {
  projectName?: unknown;
  status?: unknown;
  expectedStatus?: unknown;
  results?: { status?: unknown }[];
};
type Spec = { title?: unknown; file?: unknown; tests?: ReportTest[] };
type Suite = { title?: unknown; file?: unknown; specs?: Spec[]; suites?: Suite[] };
export type Report = { suites?: Suite[]; stats?: { startTime?: unknown } };

/** Every spec of the runner's file, with the titles of the describes around it. */
function runnerSpecs(suites: Suite[] = [], titles: string[] = []): { name: string; spec: Spec }[] {
  return suites.flatMap((suite) => {
    // The file's own suite carries the file name as its title: it is not a describe.
    const inner = suite.title === suite.file ? titles : [...titles, String(suite.title)];
    const own = (suite.specs ?? [])
      .filter((spec) => typeof spec.file === "string" && spec.file.endsWith(RUNNER_FILE))
      .map((spec) => ({ name: [...inner, String(spec.title)].join(" › "), spec }));
    return [...own, ...runnerSpecs(suite.suites, inner)];
  });
}

/** What is wrong, one line each; empty when every runner test ran in every project. */
export function skippedRunnerTests(
  report: Report,
  projects: readonly string[] = RUNNER_PROJECTS,
): string[] {
  const unknown = projects.filter(
    (project) => !(RUNNER_PROJECTS as readonly string[]).includes(project),
  );
  if (projects.length === 0) return ["no projects named"];
  if (unknown.length > 0) return [`unknown projects: ${unknown.join(", ")}`];
  const specs = runnerSpecs(report.suites);
  if (specs.length === 0) return [`${RUNNER_FILE}: no tests in the report`];
  const problems: string[] = [];
  for (const { name, spec } of specs) {
    for (const project of projects) {
      const tests = (spec.tests ?? []).filter((test) => test.projectName === project);
      const skipped = tests.some(
        (test) =>
          test.status === "skipped" ||
          test.expectedStatus === "skipped" ||
          (test.results ?? []).some((result) => result.status === "skipped"),
      );
      if (tests.length === 0) problems.push(`${project} › ${name}: not run`);
      else if (skipped) problems.push(`${project} › ${name}: skipped`);
    }
  }
  return problems;
}

/** How many runner tests ran in each project, for the log: "desktop 69, mobile 69". */
export function runnerTestCounts(report: Report, projects: readonly string[]): string {
  const tests = runnerSpecs(report.suites).flatMap(({ spec }) => spec.tests ?? []);
  return projects
    .map((project) => `${project} ${tests.filter((test) => test.projectName === project).length}`)
    .join(", ");
}

/**
 * The whole check of one report. `startedAt` is when the run began, in seconds since 1970
 * (E2E_STARTED_AT, set by the workflow before the run): a report written before it is a
 * stale one from an earlier run and proves nothing about this one.
 */
export function checkRunnerReport(
  text: string | null,
  projects: readonly string[],
  startedAt: string | undefined,
): { problems: string[]; summary: string } {
  const started = Number(startedAt);
  if (!startedAt || !Number.isFinite(started) || started <= 0) {
    return {
      problems: ["E2E_STARTED_AT is not set: export E2E_STARTED_AT=$(date +%s) before the run"],
      summary: "",
    };
  }
  if (text === null) {
    return {
      problems: ["no Playwright JSON report: it is written only when the run has CI=1"],
      summary: "",
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { problems: ["the Playwright report is not JSON"], summary: "" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { problems: ["the Playwright report is not a JSON object"], summary: "" };
  }
  const report = parsed as Report;
  const begun = Date.parse(String(report.stats?.startTime ?? ""));
  if (!(begun >= started * 1000)) {
    return {
      problems: [
        "the Playwright report is older than this run (or has no start time): run the tests again",
      ],
      summary: "",
    };
  }
  return {
    problems: skippedRunnerTests(report, projects),
    summary: runnerTestCounts(report, projects),
  };
}
