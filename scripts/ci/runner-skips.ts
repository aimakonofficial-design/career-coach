/**
 * Fails CI if any test of the runner's spec files (e2e/runner*.spec.ts) was skipped, did
 * not run, or did not pass at its first and only attempt, in any of the four Playwright
 * projects that run them (plan phase 2, section 11.4: Chromium on a desktop and on a phone,
 * Firefox, WebKit), or if the journeys that ran are not exactly the pinned ones. Reads the
 * JSON reporter's output. The four run in four CI jobs, one each (plan 11.8: a job that
 * passes 20 minutes is split; item CI3), so each job names the project it ran; together
 * they must name all four (tests/ci-skipped-tests.test.ts).
 *
 * The pinned list, scripts/ci/runner-journeys.json, names every runner journey as
 * "file › describe › title". A journey deleted, renamed, moved to another file or filtered
 * out of a project fails CI until the list is changed in the same pull request, where a
 * reviewer sees it.
 *
 * The command is scripts/ci/no-skipped-runner-tests.ts; this file only judges a report.
 */
import journeys from "./runner-journeys.json";

export const RUNNER_PROJECTS = [
  "runner-desktop",
  "runner-mobile",
  "runner-firefox",
  "runner-webkit",
] as const;
export const RUNNER_JOURNEYS: readonly string[] = journeys;
const LIST = "scripts/ci/runner-journeys.json";
/** The runner's spec files, by name: e2e/runner.spec.ts, e2e/runner-probe.spec.ts, ... */
const isRunnerFile = (file: unknown) =>
  typeof file === "string" && /^runner[\w-]*\.spec\.ts$/.test(file.split("/").pop() ?? "");

export type ReportTest = {
  projectName?: unknown;
  status?: unknown;
  expectedStatus?: unknown;
  results?: { status?: unknown }[];
};
type Spec = { title?: unknown; file?: unknown; tests?: ReportTest[] };
type Suite = { title?: unknown; file?: unknown; specs?: Spec[]; suites?: Suite[] };
export type Report = { suites?: Suite[]; stats?: { startTime?: unknown } };

/**
 * Every spec of the files `isFile` accepts: "file › describes › title". Shared with the
 * fixture server's check (./fixture-skips.ts).
 */
export function specsOf(
  suites: Suite[] = [],
  isFile: (file: unknown) => boolean,
  titles: string[] = [],
): { name: string; spec: Spec }[] {
  return suites.flatMap((suite) => {
    // The file's own suite carries the file name as its title: it is not a describe.
    const inner = suite.title === suite.file ? titles : [...titles, String(suite.title)];
    const own = (suite.specs ?? [])
      .filter((spec) => isFile(spec.file))
      .map((spec) => ({
        name: [String(spec.file), ...inner, String(spec.title)].join(" › "),
        spec,
      }));
    return [...own, ...specsOf(suite.suites, isFile, inner)];
  });
}
const runnerSpecs = (suites?: Suite[]) => specsOf(suites, isRunnerFile);

/** Skipped: marked to be, reported as, or with any attempt that was. */
export const isSkipped = (test: ReportTest): boolean =>
  test.status === "skipped" ||
  test.expectedStatus === "skipped" ||
  (test.results ?? []).some((result) => result.status === "skipped");

/**
 * Passed at the first and only attempt, and expected to pass: a `test.fail()` that fails is
 * "expected" too, and an interrupted attempt is not a pass.
 */
export const passedOnce = (test: ReportTest): boolean =>
  test.status === "expected" &&
  test.expectedStatus === "passed" &&
  (test.results ?? []).length === 1 &&
  test.results?.[0]?.status === "passed";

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
  if (specs.length === 0) return ["runner*.spec.ts: no tests in the report"];
  const problems: string[] = [];
  for (const { name, spec } of specs) {
    for (const project of projects) {
      const tests = (spec.tests ?? []).filter((test) => test.projectName === project);
      const skipped = tests.some(isSkipped);
      if (tests.length === 0) problems.push(`${project} › ${name}: not run`);
      else if (skipped) problems.push(`${project} › ${name}: skipped`);
      else if (!tests.every(passedOnce))
        problems.push(`${project} › ${name}: retried or not passed at the first attempt`);
    }
  }
  return problems;
}

/**
 * What differs, per project, between the runner journeys in the report and the pinned
 * list: a pinned journey that is not there, one there that is not pinned, and the counts.
 */
export function unpinnedRunnerTests(
  report: Report,
  projects: readonly string[],
  pinned: readonly string[] = RUNNER_JOURNEYS,
): string[] {
  const specs = runnerSpecs(report.suites);
  const problems: string[] = [];
  for (const project of projects) {
    const ran = specs
      .filter(({ spec }) => (spec.tests ?? []).some((test) => test.projectName === project))
      .map(({ name }) => name);
    for (const name of pinned) {
      if (!ran.includes(name)) problems.push(`${project} › ${name}: missing (pinned in ${LIST})`);
    }
    for (const name of ran) {
      if (!pinned.includes(name)) problems.push(`${project} › ${name}: not in ${LIST}`);
    }
    const count = specs
      .flatMap(({ spec }) => spec.tests ?? [])
      .filter((test) => test.projectName === project).length;
    if (count !== pinned.length) {
      problems.push(`${project}: ${count} runner journeys ran, ${pinned.length} are pinned`);
    }
  }
  return problems;
}

/** How many runner tests ran in each project, for the log: "runner-desktop 49, runner-mobile 49". */
export function runnerTestCounts(report: Report, projects: readonly string[]): string {
  const tests = runnerSpecs(report.suites).flatMap(({ spec }) => spec.tests ?? []);
  return projects
    .map((project) => `${project} ${tests.filter((test) => test.projectName === project).length}`)
    .join(", ");
}

/**
 * The report of this run, or why it cannot be used. `startedAt` is when the run began, in
 * seconds since 1970 (E2E_STARTED_AT, set by the workflow before the run): a report written
 * before it is a stale one from an earlier run and proves nothing about this one.
 */
export function readReport(
  text: string | null,
  startedAt: string | undefined,
): { report: Report } | { problem: string } {
  const started = Number(startedAt);
  if (!startedAt || !Number.isFinite(started) || started <= 0) {
    return {
      problem: "E2E_STARTED_AT is not set: export E2E_STARTED_AT=$(date +%s) before the run",
    };
  }
  if (text === null) {
    return { problem: "no Playwright JSON report: it is written only when the run has CI=1" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { problem: "the Playwright report is not JSON" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { problem: "the Playwright report is not a JSON object" };
  }
  const report = parsed as Report;
  const begun = Date.parse(String(report.stats?.startTime ?? ""));
  if (!(begun >= started * 1000)) {
    return {
      problem:
        "the Playwright report is older than this run (or has no start time): run the tests again",
    };
  }
  return { report };
}

/** The whole check of one report (see `readReport` for `startedAt`). */
export function checkRunnerReport(
  text: string | null,
  projects: readonly string[],
  startedAt: string | undefined,
  pinned: readonly string[] = RUNNER_JOURNEYS,
): { problems: string[]; summary: string } {
  const read = readReport(text, startedAt);
  if ("problem" in read) return { problems: [read.problem], summary: "" };
  const { report } = read;
  const skipped = skippedRunnerTests(report, projects);
  return {
    // A report with no runner tests at all says so once, not once per pinned journey.
    problems: skipped[0]?.endsWith("no tests in the report")
      ? skipped
      : [...skipped, ...unpinnedRunnerTests(report, projects, pinned)],
    summary: `${runnerTestCounts(report, projects)} (${pinned.length} pinned)`,
  };
}
