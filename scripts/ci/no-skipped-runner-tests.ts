/**
 * Fails CI if any test of the runner's specs (e2e/runner*.spec.ts) was skipped, or did not
 * run, in the named Playwright projects (plan phase 2, section 11.4); the judging is in
 * ./runner-skips.ts.
 * This file is the command and nothing else, so it always runs: there is no "am I the
 * main module" guard that a symlink or a loader could make false, and so pass in silence.
 *
 *   E2E_STARTED_AT=$(date +%s)   # before the run
 *   tsx scripts/ci/no-skipped-runner-tests.ts <report.json> <project>...
 */
import { readFileSync } from "node:fs";
import { checkRunnerReport } from "./runner-skips";

const [file = "", ...projects] = process.argv.slice(2);
let text: string | null = null;
try {
  text = readFileSync(file, "utf8");
} catch {
  // Reported below as a missing report.
}
const { problems, summary } = checkRunnerReport(text, projects, process.env.E2E_STARTED_AT);
if (problems.length > 0) {
  process.stderr.write(
    `Runner tests that did not run everywhere (${file}):\n${problems.join("\n")}\n`,
  );
  process.exit(1);
}
process.stdout.write(
  `Every runner test ran in ${projects.join(", ")}. Runner tests per project: ${summary}.\n`,
);
