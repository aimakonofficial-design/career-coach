/**
 * Fails CI if a fixture server journey was skipped, retried or missing in the named
 * Playwright projects (follow-up 8 of #104); the judging is in ./fixture-skips.ts. Like
 * ./no-skipped-runner-tests.ts, this file is the command and nothing else, so it always runs.
 *
 *   E2E_STARTED_AT=$(date +%s)   # before the run
 *   tsx scripts/ci/no-skipped-fixture-tests.ts <report.json> <project>...
 */
import { readFileSync } from "node:fs";
import { checkFixtureReport } from "./fixture-skips";

const [file = "", ...projects] = process.argv.slice(2);
let text: string | null = null;
try {
  text = readFileSync(file, "utf8");
} catch {
  // Reported below as a missing report.
}
const { problems, summary } = checkFixtureReport(text, projects, process.env.E2E_STARTED_AT);
if (problems.length > 0) {
  process.stderr.write(
    `Fixture journeys that did not pass once everywhere (${file}):\n${problems.join("\n")}\n`,
  );
  process.exit(1);
}
process.stdout.write(
  `Every fixture journey ran once, at the first attempt, in ${projects.join(", ")}: ${summary}.\n`,
);
