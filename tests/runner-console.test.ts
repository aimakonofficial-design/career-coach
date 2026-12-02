import { describe, expect, it } from "vitest";
import { COMPARISON_OPERATORS, NO_INPUT, type ChecksReport } from "../src/content/py-harness";
import { consoleLines, type ConsoleLine } from "../src/runner/console-lines";
import type { Outcome } from "../src/runner/outcome";

// Plan for Phase 2, section 7.2: what the lesson's console says, one case per row, each
// taken from Course 1 as qa ran it.

type Failed = NonNullable<ChecksReport["failed"]>;
const empty = { text: "", cut: false };
const result = (
  checks: ChecksReport | null,
  error: Extract<Outcome, { kind: "result" }>["error"] = null,
): Outcome => ({ kind: "result", stdout: empty, stderr: empty, error, checks });
const failing = (total: number, passed: number, failed: Failed): ChecksReport => ({
  total,
  passed,
  failed,
});
const fail = (fields: Partial<Failed>): Failed => ({
  check: 1,
  line: 1,
  source: "assert f() == 1",
  type: "AssertionError",
  message: "",
  learnerLine: null,
  ...fields,
});
const error = (type: string, message: string, line: number | null, part = "program") => ({
  part,
  type,
  message,
  line,
  module: null,
});
/** The lines as one readable list: a message key with its values, or the text shown. */
const read = (lines: ConsoleLine[]) =>
  lines.map((line) =>
    "key" in line
      ? `${line.tone}:${line.key}${line.values ? ` ${JSON.stringify(line.values)}` : ""}`
      : "label" in line
        ? `${line.label}=${line.text}`
        : `${line.code ? "code" : "text"}:${line.text}`,
  );

describe("consoleLines: the console after a run (plan section 7.2)", () => {
  it("a check fails (lesson 2, `while n >= 0`): the statement, expected and got, and how many did not run", () => {
    const checks = failing(
      5,
      0,
      fail({
        source: "assert list(countdown(5)) == [5, 4, 3, 2, 1]",
        operator: "==",
        left: "[5, 4, 3, 2, 1, 0]",
        right: "[5, 4, 3, 2, 1]",
        rightIsLiteral: true,
      }),
    );
    expect(read(consoleLines(result(checks), {}))).toEqual([
      'bad:checkFailed {"n":1,"total":5}',
      "code:assert list(countdown(5)) == [5, 4, 3, 2, 1]",
      "expected=[5, 4, 3, 2, 1]",
      "got=[5, 4, 3, 2, 1, 0]",
      'dim:notRun {"count":4}',
    ]);
  });

  it("names no expected value unless the operator is == and the right side a literal; shows both sides with any operator", () => {
    for (const operator of COMPARISON_OPERATORS) {
      for (const rightIsLiteral of [true, false]) {
        const checks = failing(
          2,
          1,
          fail({ check: 2, operator, left: "3", right: "4", rightIsLiteral }),
        );
        const lines = read(consoleLines(result(checks), {}));
        if (operator === "==" && rightIsLiteral) {
          expect(lines.slice(2)).toEqual(["expected=4", "got=3"]);
        } else {
          expect(lines.slice(2)).toEqual([`code:3 ${operator} 4`]);
        }
      }
    }
  });

  it("shows an assertion's own message in the learner's language when the lesson translates it, else as written", () => {
    const checks = failing(2, 0, fail({ message: "triple(2) should be 6" }));
    const translated = { "triple(2) should be 6": "triple(2) должно быть 6" };
    expect(read(consoleLines(result(checks), translated))).toContain(
      "text:triple(2) должно быть 6",
    );
    expect(read(consoleLines(result(checks), {}))).toContain("text:triple(2) should be 6");
    // An own-property lookup: a message named like an object's method is shown as it is.
    const odd = failing(2, 0, fail({ message: "constructor" }));
    expect(read(consoleLines(result(odd), {}))).toContain("text:constructor");
  });

  it("a check raises (lesson 2's untouched starter): stopped with an error, Python's line, and the line in the learner's code", () => {
    const checks = failing(
      5,
      0,
      fail({
        source: "assert list(countdown(5)) == [5, 4, 3, 2, 1]",
        type: "TypeError",
        message: "'NoneType' object is not iterable",
        learnerLine: 3,
      }),
    );
    expect(read(consoleLines(result(checks), {}))).toEqual([
      'bad:checkRaised {"n":1,"total":5}',
      "code:assert list(countdown(5)) == [5, 4, 3, 2, 1]",
      "code:TypeError: 'NoneType' object is not iterable",
      'dim:learnerLine {"line":3}',
    ]);
  });

  it("the learner's own test function fails (lesson 7's bare calls): an AssertionError outside an assert stopped with an error", () => {
    const checks = failing(
      6,
      3,
      fail({ check: 4, source: "test_parse()", type: "AssertionError", learnerLine: 12 }),
    );
    expect(read(consoleLines(result(checks), {}))).toEqual([
      'bad:checkRaised {"n":4,"total":6}',
      "code:test_parse()",
      "code:AssertionError",
      'dim:learnerLine {"line":12}',
    ]);
  });

  it("a setup step raises (lesson 8's starter): the checks could not start, and how many ran", () => {
    const checks = failing(
      3,
      0,
      fail({ check: null, source: "main(['x'])", type: "SystemExit", message: "2" }),
    );
    expect(read(consoleLines(result(checks), {}))).toEqual([
      "bad:setupFailed",
      "code:main(['x'])",
      "code:SystemExit: 2",
      'dim:checksRan {"ran":0,"total":3}',
    ]);
  });

  it("the learner's code has an error when loaded: its line when known, Python's line, no checks ran", () => {
    const syntax = result(null, error("SyntaxError", "invalid syntax", 3));
    expect(read(consoleLines(syntax, {}))).toEqual([
      'bad:codeErrorAt {"line":3}',
      "code:SyntaxError: invalid syntax",
      "dim:noChecks",
    ]);
    const unknown = result(null, error("MemoryError", "", null));
    expect(read(consoleLines(unknown, {}))).toEqual([
      "bad:codeError",
      "code:MemoryError",
      "dim:noChecks",
    ]);
  });

  it("reading the keyboard (issue #106): the advice below Python's line, when the code is loaded and in a check", () => {
    const loaded = result(null, error(NO_INPUT, "[Errno 29] I/O error", 2));
    expect(read(consoleLines(loaded, {}))).toEqual([
      'bad:codeErrorAt {"line":2}',
      "code:NoInput: [Errno 29] I/O error",
      "plain:noInput",
      "dim:noChecks",
    ]);
    const inCheck = failing(2, 0, fail({ type: NO_INPUT, message: "[Errno 29] I/O error" }));
    expect(read(consoleLines(result(inCheck), {})).slice(2, 4)).toEqual([
      "code:NoInput: [Errno 29] I/O error",
      "plain:noInput",
    ]);
  });

  it("all pass: the count, and never the source of a check", () => {
    const lines = consoleLines(result({ total: 5, passed: 5, failed: null }), {});
    expect(read(lines)).toEqual(['ok:passed {"total":5}']);
  });

  it("a run that did not end with a result: its own sentence", () => {
    for (const kind of ["timeout", "flood", "failed", "unavailable"] as const) {
      expect(read(consoleLines({ kind }, {}))).toEqual([`bad:ended.${kind}`]);
    }
    // A result with neither checks nor an error (the tests did not run): the run failed.
    expect(read(consoleLines(result(null), {}))).toEqual(["bad:ended.failed"]);
  });

  it("the last check failing leaves nothing 'not run'", () => {
    const checks = failing(2, 1, fail({ check: 2 }));
    expect(read(consoleLines(result(checks), {}))).toEqual([
      'bad:checkFailed {"n":2,"total":2}',
      "code:assert f() == 1",
    ]);
  });
});
