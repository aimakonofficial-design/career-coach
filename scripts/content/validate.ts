/**
 * pnpm content:validate [--course <id>] [--no-exec] [--json] [--root <dir>]
 * Exit codes: 0 no errors (warnings allowed) · 1 content has errors ·
 * 2 the validator could not run (bad arguments, unreadable tree).
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { findDuplicateKeys } from "../../src/content/json";
import { isHostName } from "../../src/content/links";
import { structureRules } from "../../src/content/rules";
import { discover, loadSchemas } from "./discover";
import { buildReport, formatReport, type Report } from "./report";

export type ValidateOptions = { root: string; course?: string; exec: boolean };

export function validateContent(options: ValidateOptions): Report {
  const { tree, findings } = discover(options.root, loadSchemas(options.root), {
    course: options.course,
  });
  // TODO(plan item 3b): HTML rules. TODO(plan items 4, 5): execution rules; until
  // then a run with exec on reports that nothing was executed.
  const all = [...findings, ...structureRules(tree, { freeHosts: loadFreeHosts(options.root) })];
  return buildReport(tree.courses.length, all, options.exec ? "not implemented" : "skipped");
}

const usage = `Usage: pnpm content:validate [options]
  --course <id>   check one course folder only
  --no-exec       skip running code (structure rules only)
  --json          print the report as JSON
  --root <dir>    content folder to check (default: content)
  --help          show this text
Exit codes: 0 no errors · 1 content has errors · 2 the validator could not run`;

/** validation/hosts.json: `{ "hosts": ["arxiv.org", ...] }`, bare lower-case host names. */
export function loadFreeHosts(root: string): Set<string> {
  const file = path.join(root, "validation", "hosts.json");
  let text: string;
  let data: unknown;
  try {
    text = readFileSync(file, "utf8");
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`cannot load the list of free hosts ${file}: ${(error as Error).message}`);
  }
  const repeated = findDuplicateKeys(text);
  if (repeated.length > 0) throw new Error(`${file} repeats the key ${repeated[0]}`);
  const hosts =
    typeof data === "object" && data !== null ? (data as { hosts?: unknown }).hosts : null;
  if (!Array.isArray(hosts)) throw new Error(`${file} must contain a "hosts" list of host names`);
  const bad = hosts.find((host) => !isHostName(host));
  if (bad !== undefined) {
    throw new Error(
      `${file}: ${JSON.stringify(bad)} is not a host name. ` +
        'Write it bare and in lower case, like "docs.python.org" (no https://, no path, no spaces)',
    );
  }
  return new Set(hosts as string[]);
}

export type RunResult = { output: string; exitCode: 0 | 1 | 2 };

export function run(argv: string[]): RunResult {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        course: { type: "string" },
        root: { type: "string", default: "content" },
        "no-exec": { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
    if (values.help) return { output: usage, exitCode: 0 };
    if (values.root === "") throw new Error("--root needs a folder");
    const root = path.resolve(values.root);
    if (!existsSync(path.join(root, "schemas"))) {
      throw new Error(`no content tree at ${root} (expected a "schemas" folder there)`);
    }
    if (values.course === "") throw new Error("--course needs a course id");
    const report = validateContent({ root, course: values.course, exec: !values["no-exec"] });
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
  const result = run(process.argv.slice(2));
  if (result.exitCode === 2) console.error(result.output);
  else console.log(result.output);
  process.exitCode = result.exitCode;
}
