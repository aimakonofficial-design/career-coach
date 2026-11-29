/**
 * pnpm content:validate [--course <id>] [--no-exec] [--json] [--root <dir>] [--schemas <dir>]
 * Exit codes: 0 no errors (warnings allowed) · 1 content has errors ·
 * 2 the validator could not run (bad arguments, unreadable tree).
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { assertPlacementRules, type ParseTests } from "../../src/content/assert-placement";
import { findDuplicateKeys } from "../../src/content/json";
import { parseHostList, type HostList } from "../../src/content/host-list";
import { linkStatusRule } from "../../src/content/link-status";
import { structureRules } from "../../src/content/rules";
import { discover, loadSchemas } from "./discover";
import { executionRules, loadNotExecuted } from "./execute";
import { readLinkStatus } from "./link-status";
import { PyodidePool } from "./pyodide-pool";
import { parseTestsWithPython } from "./python-parse";
import { buildReport, formatReport, type Execution, type Report } from "./report";

export type ValidateOptions = {
  root: string;
  /** The schemas folder; the tree's own `schemas` unless set (the test fixtures have none). */
  schemas?: string;
  course?: string;
  exec: boolean;
  /** Rule X10's parser; Python's own unless a test replaces it. */
  parse?: ParseTests;
  /** The weekly link check's results (rule U4); not read when unset. */
  linkStatus?: string;
};

export async function validateContent(options: ValidateOptions): Promise<Report> {
  const { tree, findings } = discover(options.root, loadSchemas(options.root, options.schemas), {
    course: options.course,
  });
  const hostList = loadHostList(options.root);
  const all = [...findings, ...structureRules(tree, { hostList })];
  // Rule U4: warnings only. A missing, damaged or old file adds none (plan phase 2, 6.3).
  const status =
    options.linkStatus === undefined ? undefined : readLinkStatus(options.linkStatus, new Date());
  all.push(...linkStatusRule(tree, hostList, status ?? null));
  // X10 parses the tests with Python and runs none of them, so --no-exec keeps it.
  const placement = await assertPlacementRules(tree, options.parse ?? parseTestsWithPython);
  all.push(...placement.findings);
  const report = (execution: Execution) =>
    buildReport(
      tree.courses.length,
      all,
      execution,
      placement.checked,
      status === undefined ? undefined : (status?.checkedAt ?? null),
    );
  if (!options.exec) return report({ status: "skipped" });

  const notExecuted = loadNotExecuted(options.root);
  const pool = new PyodidePool();
  try {
    const executed = await executionRules(tree, notExecuted, pool, {
      complete: options.course === undefined,
    });
    all.push(...executed.findings);
    return report({ status: "ran", ...executed.summary });
  } finally {
    await pool.close();
  }
}

const usage = `Usage: pnpm content:validate [options]
  --course <id>   check one course folder only
  --no-exec       skip running code (structure rules, and X10, which only parses tests)
  --json          print the report as JSON
  --root <dir>    content folder to check (default: content)
  --schemas <dir> schemas folder (default: the content folder's own schemas)
  --link-status <file>  the last link check's results, for rule U4 (warnings only;
                  default: .content/link-status.json)
  --help          show this text
Exit codes: 0 no errors · 1 content has errors · 2 the validator could not run`;

/** Reads and checks validation/hosts.json; any problem is a one-line error naming the file. */
export function loadHostList(root: string): HostList {
  const file = path.join(root, "validation", "hosts.json");
  let text: string;
  let data: unknown;
  try {
    text = readFileSync(file, "utf8");
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`cannot load the host list ${file}: ${(error as Error).message}`);
  }
  const repeated = findDuplicateKeys(text);
  if (repeated.length > 0) throw new Error(`${file} repeats the key ${repeated[0]}`);
  try {
    return parseHostList(data);
  } catch (error) {
    throw new Error(`${file}: ${(error as Error).message}`);
  }
}

export type RunResult = { output: string; exitCode: 0 | 1 | 2 };

export async function run(argv: string[], parse?: ParseTests): Promise<RunResult> {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        course: { type: "string" },
        root: { type: "string", default: "content" },
        schemas: { type: "string" },
        "link-status": { type: "string", default: ".content/link-status.json" },
        "no-exec": { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
    if (values.help) return { output: usage, exitCode: 0 };
    if (values.root === "") throw new Error("--root needs a folder");
    const root = path.resolve(values.root);
    if (values.schemas === "") throw new Error("--schemas needs a folder");
    const schemas = values.schemas === undefined ? undefined : path.resolve(values.schemas);
    if (!existsSync(schemas ?? path.join(root, "schemas"))) {
      throw new Error(
        schemas
          ? `no schemas folder at ${schemas}`
          : `no content tree at ${root} (expected a "schemas" folder there)`,
      );
    }
    if (values.course === "") throw new Error("--course needs a course id");
    if (values["link-status"] === "") throw new Error("--link-status needs a file");
    const linkStatus = path.resolve(values["link-status"]);
    const exec = !values["no-exec"];
    const { course } = values;
    const report = await validateContent({ root, schemas, course, exec, parse, linkStatus });
    return {
      output: values.json ? JSON.stringify(report, null, 2) : formatReport(report),
      exitCode: report.ok ? 0 : 1,
    };
  } catch (error) {
    return {
      output: `content:validate could not run: ${(error as Error).message.split("\n")[0]} (--help shows usage)`,
      exitCode: 2,
    };
  }
}

// Compare real paths: argv[1] may be a symlink, import.meta.url never is.
const entry = process.argv[1];
if (entry && existsSync(entry) && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  // No top-level await: tsx runs this file as CommonJS.
  void run(process.argv.slice(2)).then((result) => {
    if (result.exitCode === 2) console.error(result.output);
    else console.log(result.output);
    process.exitCode = result.exitCode;
  });
}
