/**
 * Fails CI if a test of the lesson spec files was skipped, did not run, or did not pass at
 * its first and only attempt in the named lesson projects, or if a file has no test there
 * (plan item CI6; the owner's answer of 2026-12-13). The files are LESSON_SPECS, the list
 * playwright.config.ts selects the projects' tests with. No pinned list of journeys (a
 * follow-up, plan row CI6). The command is scripts/ci/no-skipped-lesson-tests.ts.
 */
import { LESSON_SPECS } from "../../playwright.config";
import { isSkipped, passedOnce, readReport, type Report, specsOf } from "./runner-skips";

export const LESSON_PROJECTS = ["desktop-lesson", "mobile-lesson"] as const;

const baseName = (file: unknown) => (typeof file === "string" ? (file.split("/").pop() ?? "") : "");
const testsIn = (report: Report, project: string, file: string) =>
  specsOf(report.suites, (name) => baseName(name) === file).map(({ name, spec }) => ({
    name,
    tests: (spec.tests ?? []).filter((test) => test.projectName === project),
  }));

/** What is wrong, one line each; empty when every lesson test passed once in each project. */
export function lessonProblems(report: Report, projects: readonly string[]): string[] {
  if (projects.length === 0) return ["no projects named"];
  const unknown = projects.filter(
    (project) => !(LESSON_PROJECTS as readonly string[]).includes(project),
  );
  if (unknown.length > 0) return [`unknown projects: ${unknown.join(", ")}`];
  const problems: string[] = [];
  for (const project of projects) {
    for (const file of LESSON_SPECS) {
      const specs = testsIn(report, project, file);
      if (specs.every(({ tests }) => tests.length === 0)) {
        problems.push(`${project} › ${file}: no tests in the report`);
        continue;
      }
      for (const { name, tests } of specs) {
        if (tests.length === 0) problems.push(`${project} › ${name}: not run`);
        else if (tests.some(isSkipped)) problems.push(`${project} › ${name}: skipped`);
        else if (!tests.every(passedOnce))
          problems.push(`${project} › ${name}: retried or not passed at the first attempt`);
      }
    }
  }
  return problems;
}

/** The whole check of one report, with how many tests ran per project and file for the log. */
export function checkLessonReport(
  text: string | null,
  projects: readonly string[],
  startedAt: string | undefined,
): { problems: string[]; summary: string } {
  const read = readReport(text, startedAt);
  if ("problem" in read) return { problems: [read.problem], summary: "" };
  const summary = projects.map((project) => {
    const counts = LESSON_SPECS.map((file) => ({
      file,
      n: testsIn(read.report, project, file).flatMap(({ tests }) => tests).length,
    }));
    const total = counts.reduce((sum, { n }) => sum + n, 0);
    return `${project} ${total} (${counts.map(({ file, n }) => `${file} ${n}`).join(", ")})`;
  });
  return { problems: lessonProblems(read.report, projects), summary: summary.join("; ") };
}
