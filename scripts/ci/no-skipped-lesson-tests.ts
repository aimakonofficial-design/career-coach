/**
 * Fails CI if a lesson journey was skipped, retried or missing in the named lesson projects
 * (plan item CI6); the judging is in ./lesson-skips.ts. Like ./no-skipped-runner-tests.ts,
 * this file is the command and nothing else, so it always runs.
 *
 *   E2E_STARTED_AT=$(date +%s)   # before the run
 *   tsx scripts/ci/no-skipped-lesson-tests.ts <report.json> <project>...
 */
import { readFileSync } from "node:fs";
import { checkLessonReport } from "./lesson-skips";

const [file = "", ...projects] = process.argv.slice(2);
let text: string | null = null;
try {
  text = readFileSync(file, "utf8");
} catch {
  // Reported below as a missing report.
}
const { problems, summary } = checkLessonReport(text, projects, process.env.E2E_STARTED_AT);
if (problems.length > 0) {
  process.stderr.write(
    `Lesson journeys that did not pass once everywhere (${file}):\n${problems.join("\n")}\n`,
  );
  process.exit(1);
}
process.stdout.write(
  `Every lesson journey ran once, at the first attempt, in ${projects.join(", ")}: ${summary}.\n`,
);
