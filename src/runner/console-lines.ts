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
export type ConsoleLine =
  | { key: string; values?: Record<string, number>; tone: Tone }
  | { label: "expected" | "got"; text: string }
  | { text: string; code: boolean };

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
    // A false `assert` failed; anything else that raised in a check stopped with an error.
    if (type !== "AssertionError" || !/^assert\b/.test(source)) {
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
      ? { key: "codeError" }
      : { key: "codeErrorAt", values: { line: error.line } };
  return [
    { ...at, tone: "bad" },
    ...python(error.type, error.message),
    { key: "noChecks", tone: "dim" },
  ];
}
