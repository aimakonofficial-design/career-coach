/**
 * Fails CI if any test of e2e/runner.spec.ts was skipped, or did not run, in any of the
 * four Playwright projects (plan phase 2, section 11.4). Reads the JSON reporter's output.
 *
 *   tsx scripts/ci/no-skipped-runner-tests.ts <report.json>
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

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
export function skippedRunnerTests(report: { suites?: Suite[] }): string[] {
  const specs = runnerSpecs(report.suites);
  if (specs.length === 0) return [`${RUNNER_FILE}: no tests in the report`];
  const problems: string[] = [];
  for (const { name, spec } of specs) {
    for (const project of RUNNER_PROJECTS) {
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

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const file = process.argv[2] ?? "";
  let problems: string[];
  try {
    problems = skippedRunnerTests(JSON.parse(readFileSync(file, "utf8")) as { suites?: Suite[] });
  } catch (error) {
    problems = [`cannot read the Playwright report ${file}: ${String(error)}`];
  }
  if (problems.length > 0) {
    process.stderr.write(`Runner tests that did not run everywhere:\n${problems.join("\n")}\n`);
    process.exit(1);
  }
  process.stdout.write(`Every runner test ran in all ${RUNNER_PROJECTS.length} projects.\n`);
}
