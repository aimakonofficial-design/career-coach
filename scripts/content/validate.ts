/**
 * pnpm content:validate [--course <id>] [--no-exec] [--json] [--root <dir>]
 * Exits 1 when there is at least one error. Warnings never fail the run.
 */
import path from "node:path";
import { parseArgs } from "node:util";
import { countFindings } from "../../src/content/findings";
import { discover, loadSchemas } from "./discover";
import { buildReport, formatReport, type Report } from "./report";

export type ValidateOptions = { root: string; course?: string; exec: boolean };

export function validateContent(options: ValidateOptions): Report {
  const { tree, findings } = discover(options.root, loadSchemas(options.root), {
    course: options.course,
  });
  // Cross-file, text and execution rules are added by the next plan items.
  return buildReport(tree.courses.length, findings);
}

function main(): void {
  const { values } = parseArgs({
    options: {
      course: { type: "string" },
      root: { type: "string", default: "content" },
      "no-exec": { type: "boolean", default: false },
      json: { type: "boolean", default: false },
    },
  });
  const report = validateContent({
    root: path.resolve(values.root),
    course: values.course,
    exec: !values["no-exec"],
  });
  console.log(values.json ? JSON.stringify(report, null, 2) : formatReport(report));
  if (countFindings(report.findings).error > 0) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) main();
