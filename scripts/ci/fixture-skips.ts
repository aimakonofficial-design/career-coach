/**
 * Fails CI if a journey of the fixture server's specs was skipped, retried, did not run in
 * a project that runs its file, or if the journeys that ran are not exactly the pinned ones
 * (follow-up 8 of #104). Those specs carry the fail-closed and leak proofs of plan item FX1.
 * `e2e/fixture-server.spec.ts` runs in `desktop` and `mobile` (it starts the build itself);
 * the `*.fixture.spec.ts` files run in `fixture-desktop` and `fixture-mobile`.
 *
 * The pinned list, scripts/ci/fixture-journeys.json, names every journey as
 * "file › describe › title" (or "file › title"). A journey added, renamed or deleted fails
 * CI until the list is changed in the same pull request. Reads the JSON reporter's output
 * the way ./runner-skips.ts does; the command is scripts/ci/no-skipped-fixture-tests.ts.
 */
import journeys from "./fixture-journeys.json";
import { isSkipped, readReport, type Report, type ReportTest, specsOf } from "./runner-skips";

export const FIXTURE_PROJECTS = ["desktop", "mobile", "fixture-desktop", "fixture-mobile"] as const;
export const FIXTURE_JOURNEYS: readonly string[] = journeys;
const LIST = "scripts/ci/fixture-journeys.json";

const baseName = (file: unknown) => (typeof file === "string" ? (file.split("/").pop() ?? "") : "");

/** Whether `project` runs this spec file, among the fixture specs. */
export function runsFixtureFile(project: string, file: unknown): boolean {
  const name = baseName(file);
  return project.startsWith("fixture-")
    ? name.endsWith(".fixture.spec.ts")
    : name === "fixture-server.spec.ts";
}

/** Passed at the first and only attempt. */
const passedOnce = (test: ReportTest) =>
  test.status === "expected" && (test.results ?? []).length === 1;

/** What is wrong, one line each; empty when every pinned journey passed once everywhere. */
export function fixtureProblems(
  report: Report,
  projects: readonly string[],
  pinned: readonly string[] = FIXTURE_JOURNEYS,
): string[] {
  if (projects.length === 0) return ["no projects named"];
  const unknown = projects.filter(
    (project) => !(FIXTURE_PROJECTS as readonly string[]).includes(project),
  );
  if (unknown.length > 0) return [`unknown projects: ${unknown.join(", ")}`];
  const problems: string[] = [];
  for (const project of projects) {
    const specs = specsOf(report.suites, (file) => runsFixtureFile(project, file));
    if (specs.length === 0) {
      problems.push(`${project}: no fixture journeys in the report`);
      continue;
    }
    const ran: string[] = [];
    for (const { name, spec } of specs) {
      const tests = (spec.tests ?? []).filter((test) => test.projectName === project);
      if (tests.length === 0) problems.push(`${project} › ${name}: not run`);
      else if (tests.some(isSkipped)) problems.push(`${project} › ${name}: skipped`);
      else if (!tests.every(passedOnce))
        problems.push(`${project} › ${name}: retried or not passed at the first attempt`);
      ran.push(...tests.map(() => name));
    }
    const expected = pinned.filter((name) => runsFixtureFile(project, name.split(" › ")[0]));
    for (const name of expected) {
      if (!ran.includes(name)) problems.push(`${project} › ${name}: missing (pinned in ${LIST})`);
    }
    for (const name of new Set(ran)) {
      if (!expected.includes(name)) problems.push(`${project} › ${name}: not in ${LIST}`);
    }
    if (ran.length !== expected.length) {
      problems.push(
        `${project}: ${ran.length} fixture journeys ran, ${expected.length} are pinned`,
      );
    }
  }
  return problems;
}

/** The whole check of one report, with how many journeys ran per project for the log. */
export function checkFixtureReport(
  text: string | null,
  projects: readonly string[],
  startedAt: string | undefined,
  pinned: readonly string[] = FIXTURE_JOURNEYS,
): { problems: string[]; summary: string } {
  const read = readReport(text, startedAt);
  if ("problem" in read) return { problems: [read.problem], summary: "" };
  const counts = projects.map((project) => {
    const tests = specsOf(read.report.suites, (file) => runsFixtureFile(project, file)).flatMap(
      ({ spec }) => (spec.tests ?? []).filter((test) => test.projectName === project),
    );
    return `${project} ${tests.length}`;
  });
  return {
    problems: fixtureProblems(read.report, projects, pinned),
    summary: `${counts.join(", ")} (${pinned.length} pinned)`,
  };
}
