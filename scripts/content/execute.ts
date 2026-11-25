/**
 * Execution rules: run content code in Pyodide and compare it with what the
 * content claims.
 *   X1 a quiz output snippet prints exactly answers[0] (one final line break aside) and raises nothing
 *   X2 a runnable screen example prints its stored output (on the stated stream, exact or "endswith")
 *   X3 an example marked not runnable still compiles
 *   X4 an exercise's solution runs, and its tests then pass in the same namespace. The
 *      tests run in the harness's "checks" mode, the one the lesson page uses, so the
 *      validator and a learner's browser judge with the same code
 *   X5 an exercise's starter compiles
 *   X6 the tests also pass against the starter, so they check nothing (warning)
 *   X7 a snippet that runs longer than the time limit
 *   X8 a snippet needs a module Pyodide does not have and is not on the reviewed
 *      not-executed list; a listed snippet that does run; or a list entry that no
 *      longer matches any code
 *   X9 code imports js, pyodide, pyodide_js or _pyodide (the host environment);
 *      the harness refuses it before anything runs
 * X4 to X7 and X9 apply to the landing exercise as to a lesson's (plan section 7.8).
 * Code on the not-executed list is run too, and has to fail: the list cannot switch
 * the check off for code that works here. A listed snippet that fails is counted as
 * "not executed (needs runner)", never as passed; its answer is not verified.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Finding } from "../../src/content/findings";
import { findDuplicateKeys } from "../../src/content/json";
import {
  HOST_IMPORT,
  withoutFinalNewline,
  type ChecksReport,
  type SnippetJob,
  type SnippetResult,
} from "../../src/content/py-harness";
import type { ContentTree } from "../../src/content/tree";
import type { ExampleSource, ExerciseSource } from "../../src/content/types";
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
  let repeated: string[];
  try {
    const text = readFileSync(file, "utf8");
    data = JSON.parse(text);
    repeated = findDuplicateKeys(text);
  } catch (error) {
    throw new Error(`cannot load ${file}: ${(error as Error).message}`);
  }
  if (repeated.length > 0) {
    throw new Error(`${file} repeats the key ${repeated.map((key) => `"${key}"`).join(", ")}`);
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

/** The modules the harness refuses (src/content/py-harness.ts, host_modules). */
const hostModules = new Set(["js", "pyodide", "pyodide_js", "_pyodide"]);
const isHostModule = (module: string) => hostModules.has(module.split(".")[0]!);
const syntaxErrors = new Set(["SyntaxError", "IndentationError", "TabError"]);
const missingMessage = (module: string) =>
  `cannot import "${module}". Check the name first. Only code that needs a package which ` +
  "cannot be installed in Pyodide (torch, jax)";

const shorten = (text: string) => {
  const shown = JSON.stringify(text);
  return shown.length > 120 ? `${shown.slice(0, 117)}..."` : shown;
};

const cut = (text: string) => (text.length > 120 ? `${text.slice(0, 117)}...` : text);

/** Which check of the tests failed, its statement, and the two values when the harness has them. */
function failedCheck({ total, passed, failed }: ChecksReport, codePart: string): string | null {
  if (!failed) return null;
  const where =
    failed.check === null
      ? `the tests stopped in a setup step, after ${passed} of ${total} checks`
      : `check ${failed.check} of ${total} failed`;
  const type = cut(failed.type);
  const raised = failed.message === "" ? type : `${type}: ${cut(failed.message)}`;
  // "Expected" is only honest for == against a literal; otherwise: left, operator, right.
  const expected = failed.operator === "==" && failed.rightIsLiteral;
  const values =
    failed.left === undefined || failed.right === undefined
      ? ""
      : expected
        ? `; got ${cut(failed.left)}, expected ${cut(failed.right)}`
        : `; left ${cut(failed.left)}, ${failed.operator} right ${cut(failed.right)}`;
  const inCode = failed.learnerLine === null ? "" : ` (${codePart} line ${failed.learnerLine})`;
  return `${where} (tests line ${failed.line}): ${shorten(failed.source)} raised ${raised}${values}${inCode}`;
}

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
  const context: Context = { findings, summary, runner };

  const quiz = quizSnippets(tree).map(async (snippet) => {
    const fail = failer(context, snippet.course, snippet.file, snippet.at);
    const key = `${snippet.course}\u0000${sha256(snippet.code)}`;
    const entry = listed.get(key);
    if (entry) used.add(key);

    const outcome = await runner.run({
      parts: [{ name: "snippet", code: snippet.code, mode: "run" }],
    });
    if (outcome.kind === "timeout") {
      fail("X7", `ran longer than ${outcome.seconds} seconds and was stopped`);
    } else if (outcome.kind === "crash") {
      fail("X1", `could not be run: ${outcome.message}`);
    } else if (outcome.result.error) {
      const { type, message, line, module } = outcome.result.error;
      const missing = type === "ModuleNotFoundError" && module ? module : null;
      if (type === HOST_IMPORT || (missing && isHostModule(missing))) {
        fail("X9", hostMessage(module ?? "a host module"));
      } else if (entry && !syntaxErrors.has(type)) {
        // Listed, and it does fail here: the reviewed reason stands. Nothing was verified.
        summary.notExecuted += 1;
      } else if (missing) {
        fail(
          "X8",
          `${missingMessage(missing)} goes on the reviewed list content/${listFile}, with the reason`,
        );
      } else {
        fail("X1", `raised ${type}: ${message}${line === null ? "" : ` (line ${line})`}`);
      }
    } else if (entry) {
      fail(
        "X8",
        `is on the not-executed list (content/${listFile}) but runs here. Delete the entry, ` +
          "so that its output is checked",
      );
    } else if (withoutFinalNewline(outcome.result.stdout) !== snippet.expected) {
      const printed = shorten(withoutFinalNewline(outcome.result.stdout));
      fail("X1", `printed ${printed}, but answers[0] is ${shorten(snippet.expected)}`);
    } else {
      summary.executed += 1;
    }
  });

  const screens = tree.courses.flatMap((entry) =>
    // Translations carry the same code (rule S2), so English is enough.
    (entry.screens.en ?? []).flatMap((screen, index) => {
      const file = `courses/${entry.id}/screens.en.json`;
      const jobs: Promise<void>[] = [];
      if (screen.example) {
        const fail = failer(context, entry.id, file, `/${index}/example/code`);
        jobs.push(checkExample(context, fail, screen.example));
      }
      if (screen.exercise) {
        jobs.push(checkExercise(context, entry.id, file, `/${index}/exercise`, screen.exercise));
      }
      return jobs;
    }),
  );
  // The landing exercise (plan section 7.8): translations carry the same code (rule S2).
  const landing = tree.landing?.en;
  if (landing) screens.push(checkExercise(context, null, "landing/exercise.en.json", "", landing));

  await Promise.all([...quiz, ...screens]);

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

type Context = { findings: Finding[]; summary: ExecutionSummary; runner: Runner };
type Fail = (rule: string, message: string) => void;

const hostMessage = (host: string) =>
  `imports "${host}", which reaches the host environment; content code must not`;

function failer(
  context: Context,
  course: string | null,
  file: string,
  at: string,
  count: () => void = () => void (context.summary.failed += 1),
): Fail {
  return (rule, message) => {
    count();
    context.findings.push({ level: "error", rule, course, file, at, message });
  };
}

/**
 * Runs the parts and returns the result when nothing went wrong. Timeouts,
 * crashes, missing modules and exceptions are reported through `fail` (the
 * exception under `rule`) and yield null.
 */
async function attempt(
  context: Context,
  fail: Fail,
  rule: string,
  parts: SnippetJob["parts"],
): Promise<SnippetResult | null> {
  const outcome = await context.runner.run({ parts });
  if (outcome.kind === "timeout") {
    fail("X7", `ran longer than ${outcome.seconds} seconds and was stopped`);
  } else if (outcome.kind === "crash") {
    fail(rule, `could not be run: ${outcome.message}`);
  } else if (outcome.result.error) {
    const { part, type, message, line, module } = outcome.result.error;
    const missing = type === "ModuleNotFoundError" && module ? module : null;
    if (type === HOST_IMPORT || (missing && isHostModule(missing))) {
      const where = parts.length > 1 ? ` (in ${part})` : "";
      fail("X9", `${hostMessage(module ?? "a host module")}${where}`);
    } else if (missing) {
      const where = parts.length > 1 ? ` (in ${part})` : "";
      fail(
        "X8",
        `${missingMessage(missing)} is marked instead of run: an example with "runnable": false, ` +
          `an exercise with "runtime": "torch"${where}`,
      );
    } else {
      const where = parts.length > 1 ? `${part} ` : "";
      const text = message === "" ? type : `${type}: ${message}`;
      const check = outcome.result.checks && failedCheck(outcome.result.checks, parts[0]!.name);
      fail(rule, check ?? `${where}raised ${text}${line === null ? "" : ` (line ${line})`}`);
    }
  } else {
    return outcome.result;
  }
  return null;
}

async function checkExample(context: Context, fail: Fail, example: ExampleSource): Promise<void> {
  if (example.runnable !== true) {
    // Not runnable, or not yet marked (rule S3 reports the missing mark): syntax only.
    const compiled = await attempt(context, fail, "X3", [
      { name: "example", code: example.code, mode: "compile" },
    ]);
    if (compiled) context.summary.notExecuted += 1;
    return;
  }
  const result = await attempt(context, fail, "X2", [
    { name: "example", code: example.code, mode: "run" },
  ]);
  if (!result) return;
  const stream = example.output_stream ?? "stdout";
  const printed = withoutFinalNewline(result[stream]);
  const expected = example.output ?? "";
  const matches =
    example.output_match === "endswith" ? printed.endsWith(expected) : printed === expected;
  if (matches) {
    context.summary.executed += 1;
  } else {
    const how = example.output_match === "endswith" ? "does not end with" : "is not";
    fail(
      "X2",
      `${stream} is ${shorten(printed)}, which ${how} the stored output ${shorten(expected)}`,
    );
  }
}

/** `base` is the exercise's JSON pointer in `file`: "/3/exercise", or "" for the landing exercise. */
async function checkExercise(
  context: Context,
  course: string | null,
  file: string,
  base: string,
  exercise: Pick<ExerciseSource, "solution" | "starter" | "tests" | "runtime">,
): Promise<void> {
  const at = (field: string) => `${base}/${field}`;
  // One exercise is one unit in the summary, however many of its parts fail.
  let counted: keyof ExecutionSummary | null = null;
  const count = (as: keyof ExecutionSummary) => {
    if (counted === "failed") return;
    if (counted) context.summary[counted] -= 1;
    context.summary[as] += 1;
    counted = as;
  };
  const failSolution = failer(context, course, file, at("solution"), () => count("failed"));
  const failStarter = failer(context, course, file, at("starter"), () => count("failed"));
  const tests = exercise.tests;

  // The Phase 4 runner executes torch exercises; until then they are syntax-checked.
  const run = exercise.runtime === "torch" ? "compile" : "run";
  // The tests run as the lesson page runs them: statement by statement ("checks").
  const judge = run === "run" ? "checks" : "compile";
  const solved = await attempt(context, failSolution, "X4", [
    { name: "solution", code: exercise.solution, mode: run },
    ...(tests === undefined ? [] : [{ name: "tests", code: tests, mode: judge } as const]),
  ]);
  if (solved) {
    count(run === "compile" || tests === undefined ? "notExecuted" : "executed");
  }

  // Run the tests against the starter too: they must fail, or they check nothing. Running
  // the starter also compiles it. Without runnable tests the starter is only compiled.
  const runTests = tests !== undefined && run === "run";
  const starter = await context.runner.run({
    parts: runTests
      ? [
          { name: "starter", code: exercise.starter, mode: "run" },
          { name: "tests", code: tests, mode: "checks" },
        ]
      : [{ name: "starter", code: exercise.starter, mode: "compile" }],
  });
  if (starter.kind !== "result") return; // a starter that hangs or crashes fails its tests: fine
  const error = starter.result.error;
  if (error?.type === HOST_IMPORT && error.part === "starter") {
    failStarter("X9", `${hostMessage(error.module ?? "a host module")} (in starter)`);
  } else if (error && syntaxErrors.has(error.type) && error.part === "starter") {
    failStarter("X5", `does not compile: ${error.message} (line ${error.line ?? "?"})`);
  } else if (!error && runTests) {
    context.findings.push({
      level: "warning",
      rule: "X6",
      course,
      file,
      at: at("tests"),
      message: "the tests pass against the starter code, so they do not check the exercise",
    });
  }
}
