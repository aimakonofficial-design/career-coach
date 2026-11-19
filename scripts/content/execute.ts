/**
 * Execution rules: run content code in Pyodide and compare it with what the
 * content claims.
 *   X1 a quiz output snippet prints exactly answers[0] (one final line break aside) and raises nothing
 *   X7 a snippet that runs longer than the time limit
 *   X8 a snippet needs a module Pyodide does not have and is not on the reviewed
 *      not-executed list; or a list entry no longer matches any code
 *   X9 a snippet imports js, pyodide, pyodide_js or _pyodide (the host environment);
 *      the harness refuses it before anything runs
 * Code on the not-executed list is syntax-checked only and counted as
 * "not executed (needs runner)", never as passed.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Finding } from "../../src/content/findings";
import { HOST_IMPORT, withoutFinalNewline, type SnippetJob } from "../../src/content/py-harness";
import type { ContentTree } from "../../src/content/tree";
import type { PoolOutcome } from "./pyodide-pool";

export type NotExecutedEntry = { course: string; sha256: string; reason: string };
export type ExecutionSummary = { executed: number; notExecuted: number; failed: number };
export type Runner = { run(job: SnippetJob): Promise<PoolOutcome> };

export const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const listFile = "schemas/not-executed.json";

/** Reads content/schemas/not-executed.json. A tree without the file has nothing on the list. */
export function loadNotExecuted(root: string): NotExecutedEntry[] {
  const file = path.join(root, listFile);
  if (!existsSync(file)) return [];
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`cannot load ${file}: ${(error as Error).message}`);
  }
  const snippets = (data as { snippets?: unknown } | null)?.snippets;
  const valid =
    Array.isArray(snippets) &&
    snippets.every(
      (entry: Partial<NotExecutedEntry> | null) =>
        typeof entry?.course === "string" &&
        typeof entry.sha256 === "string" &&
        /^[0-9a-f]{64}$/.test(entry.sha256) &&
        typeof entry.reason === "string" &&
        entry.reason.trim() !== "",
    );
  if (!valid) {
    throw new Error(`${file} must contain "snippets": entries with course, sha256 and a reason`);
  }
  return snippets as NotExecutedEntry[];
}

type Snippet = { course: string; file: string; at: string; code: string; expected: string };

function quizSnippets(tree: ContentTree): Snippet[] {
  const snippets: Snippet[] = [];
  for (const entry of tree.courses) {
    // Translations carry byte-identical code and answers (rule Q3), so English is enough.
    entry.quiz.en?.forEach((item, index) => {
      if (Array.isArray(item)) return;
      snippets.push({
        course: entry.id,
        file: `courses/${entry.id}/quiz.en.json`,
        at: `/${index}/code`,
        code: item.code,
        expected: item.answers[0],
      });
    });
  }
  return snippets;
}

const shorten = (text: string) => {
  const shown = JSON.stringify(text);
  return shown.length > 120 ? `${shown.slice(0, 117)}..."` : shown;
};

export async function executionRules(
  tree: ContentTree,
  notExecuted: readonly NotExecutedEntry[],
  runner: Runner,
  options: { complete: boolean },
): Promise<{ findings: Finding[]; summary: ExecutionSummary }> {
  const findings: Finding[] = [];
  const summary: ExecutionSummary = { executed: 0, notExecuted: 0, failed: 0 };
  const listed = new Map(
    notExecuted.map((entry) => [`${entry.course}\u0000${entry.sha256}`, entry]),
  );
  const used = new Set<string>();

  await Promise.all(
    quizSnippets(tree).map(async (snippet) => {
      const fail = (rule: string, message: string) => {
        summary.failed += 1;
        findings.push({
          level: "error",
          rule,
          course: snippet.course,
          file: snippet.file,
          at: snippet.at,
          message,
        });
      };
      const key = `${snippet.course}\u0000${sha256(snippet.code)}`;
      const entry = listed.get(key);
      if (entry) used.add(key);

      const outcome = await runner.run({
        parts: [{ name: "snippet", code: snippet.code, mode: entry ? "compile" : "run" }],
      });
      if (outcome.kind === "timeout") {
        fail("X7", `ran longer than ${outcome.seconds} seconds and was stopped`);
      } else if (outcome.kind === "crash") {
        fail("X1", `could not be run: ${outcome.message}`);
      } else if (outcome.result.error) {
        const { type, message, line, module } = outcome.result.error;
        if (type === HOST_IMPORT) {
          fail(
            "X9",
            `imports "${module}", which reaches the host environment; content code must not`,
          );
        } else if (module && type === "ModuleNotFoundError") {
          fail(
            "X8",
            `needs the module "${module}", which Pyodide does not have. If this code cannot run in ` +
              `the browser, add it to content/${listFile} with the reason (a reviewed list)`,
          );
        } else {
          fail("X1", `raised ${type}: ${message}${line === null ? "" : ` (line ${line})`}`);
        }
      } else if (entry) {
        summary.notExecuted += 1;
      } else if (withoutFinalNewline(outcome.result.stdout) !== snippet.expected) {
        const printed = shorten(withoutFinalNewline(outcome.result.stdout));
        fail("X1", `printed ${printed}, but answers[0] is ${shorten(snippet.expected)}`);
      } else {
        summary.executed += 1;
      }
    }),
  );

  if (options.complete) {
    for (const [key, entry] of listed) {
      if (used.has(key)) continue;
      summary.failed += 1;
      findings.push({
        level: "error",
        rule: "X8",
        course: tree.courseIds.includes(entry.course) ? entry.course : null,
        file: listFile,
        message:
          `the entry for ${entry.course} (${entry.sha256.slice(0, 12)}…) matches no code: ` +
          "the code changed or was removed. Run the new code, then update or delete the entry",
      });
    }
  }
  return { findings, summary };
}
