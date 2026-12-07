/**
 * What the lesson's console says after a run (plan phase 2, section 7.2). The first line is
 * the verdict. A line is a message of the lesson's strings (`lesson.console.<key>`) or text
 * from the run, which is rendered as a text node; `code` marks a statement or Python's own
 * line, shown in monospace and marked English. The source of a check that passed is never
 * here: only the failing statement's.
 */
import { NO_INPUT } from "@/content/py-harness";
import { localizeTestMessage } from "@/content/test-messages";
import type { Outcome } from "./outcome";

type Tone = "ok" | "bad" | "dim" | "plain";
/** Every key a line may name; tests/runner-console.test.ts checks each against the messages. */
export const CONSOLE_KEYS = [
  "passed",
  "checkFailed",
  "checkRaised",
  "setupFailed",
  "checksRan",
  "notRun",
  "codeError",
  "codeErrorAt",
  "noChecks",
  "learnerLine",
  "noInput",
  "loadFailed",
  "unsafe",
  "ended.timeout",
  "ended.flood",
  "ended.failed",
  "ended.unavailable",
] as const;
export type ConsoleKey = (typeof CONSOLE_KEYS)[number];
export type ConsoleLine =
  | { key: ConsoleKey; values?: Record<string, number>; tone: Tone }
  | { label: "expected" | "got"; text: string }
  | { text: string; code: boolean; bad?: boolean };

const python = (type: string, message: string): ConsoleLine[] => [
  { text: message ? `${type}: ${message}` : type, code: true },
  ...(type === NO_INPUT ? [{ key: "noInput", tone: "plain" } as const] : []),
];

export function consoleLines(
  outcome: Outcome,
  testMessages: Readonly<Record<string, string>>,
): ConsoleLine[] {
  if (outcome.kind !== "result") return [{ key: `ended.${outcome.kind}`, tone: "bad" }];
  const { checks, error } = outcome;
  if (checks && !checks.failed)
    return [{ key: "passed", values: { total: checks.total }, tone: "ok" }];
  if (checks?.failed) {
    const { total, passed } = checks;
    const { check, source, type, message, learnerLine, operator, left, right } = checks.failed;
    const statement = { text: source, code: true };
    if (check === null) {
      const ran = { key: "checksRan", values: { ran: passed, total }, tone: "dim" } as const;
      return [{ key: "setupFailed", tone: "bad" }, statement, ...python(type, message), ran];
    }
    const head = { values: { n: check, total }, tone: "bad" } as const;
    // A false `assert` failed: the harness gives a comparison's operator, and the assert of
    // anything else raises outside the learner's code. Anything else that raised, an
    // AssertionError from inside the learner's code included, stopped with an error.
    const falseAssert =
      type === "AssertionError" &&
      /^assert\b/.test(source) &&
      (operator !== undefined || learnerLine === null);
    if (!falseAssert) {
      const where =
        learnerLine === null
          ? []
          : [{ key: "learnerLine", values: { line: learnerLine }, tone: "dim" } as const];
      return [{ key: "checkRaised", ...head }, statement, ...python(type, message), ...where];
    }
    const lines: ConsoleLine[] = [{ key: "checkFailed", ...head }, statement];
    if (message) lines.push({ text: localizeTestMessage(message, testMessages), code: false });
    if (
      operator === "==" &&
      checks.failed.rightIsLiteral &&
      left !== undefined &&
      right !== undefined
    ) {
      lines.push({ label: "expected", text: right }, { label: "got", text: left });
    } else if (operator !== undefined) {
      lines.push({ text: `${left} ${operator} ${right}`, code: true });
    }
    const notRun = total - check;
    if (notRun > 0) lines.push({ key: "notRun", values: { count: notRun }, tone: "dim" });
    return lines;
  }
  if (!error) return [{ key: "ended.failed", tone: "bad" }];
  const at =
    error.line === null
      ? ({ key: "codeError" } as const)
      : ({ key: "codeErrorAt", values: { line: error.line } } as const);
  return [
    { ...at, tone: "bad" },
    ...python(error.type, error.message),
    { key: "noChecks", tone: "dim" },
  ];
}

/** What the console's status region shows: the verdict, or what is happening instead. */
export type ConsoleStatus =
  | { kind: "loading" }
  | { kind: "running" }
  | { kind: "line"; line: ConsoleLine }
  | { kind: "nothing" };

/**
 * The status region and the lines under it (section 7.2): while a Run is going, only the
 * loading or running line; after it, the verdict and then the rest; before any, "nothing".
 */
export function consoleView(
  lines: ConsoleLine[],
  run: { waiting: boolean; loading: boolean },
): { status: ConsoleStatus; rest: ConsoleLine[] } {
  const [head, ...rest] = lines;
  const status: ConsoleStatus = run.loading
    ? { kind: "loading" }
    : run.waiting
      ? { kind: "running" }
      : head
        ? { kind: "line", line: head }
        : { kind: "nothing" };
  return { status, rest: run.waiting ? [] : rest };
}
