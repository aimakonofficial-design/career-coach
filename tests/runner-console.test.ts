import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { COMPARISON_OPERATORS, NO_INPUT, type ChecksReport } from "../src/content/py-harness";
import en from "../messages/en.json";
import ru from "../messages/ru.json";
import uz from "../messages/uz.json";
import { CONSOLE_KEYS, consoleLines, type ConsoleLine } from "../src/runner/console-lines";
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

  it("an AssertionError from a check that is not an assert stopped with an error, even with no line in the learner's code (qa on #126)", () => {
    // Without the `assert` clause of the rule this would read "failed".
    const checks = failing(
      2,
      0,
      fail({ source: "check()", type: "AssertionError", learnerLine: null }),
    );
    expect(read(consoleLines(result(checks), {}))).toEqual([
      'bad:checkRaised {"n":1,"total":2}',
      "code:check()",
      "code:AssertionError",
    ]);
  });

  it("the last check failing leaves nothing 'not run'", () => {
    const checks = failing(2, 1, fail({ check: 2 }));
    expect(read(consoleLines(result(checks), {}))).toEqual([
      'bad:checkFailed {"n":2,"total":2}',
      "code:assert f() == 1",
    ]);
  });

  it("an AssertionError from inside the learner's code while an assert's operand is evaluated stopped with an error (plan 7.2, 'a check raises')", () => {
    // The harness's shape: no operator (the comparison never ran), the learner's line set.
    const checks = failing(
      5,
      1,
      fail({
        check: 2,
        source: "assert countdown(0) == []",
        message: "n must be positive",
        learnerLine: 4,
      }),
    );
    // The learner's own message is Python's line, never looked up as the test's.
    const translated = { "n must be positive": "перевод" };
    expect(read(consoleLines(result(checks), translated))).toEqual([
      'bad:checkRaised {"n":2,"total":5}',
      "code:assert countdown(0) == []",
      "code:AssertionError: n must be positive",
      'dim:learnerLine {"line":4}',
    ]);
    // The same with an assert that has a message of its own and is not a comparison.
    const withMessage = failing(
      3,
      0,
      fail({ source: "assert ok(1), 'ok(1) is True'", message: "inner", learnerLine: 7 }),
    );
    expect(read(consoleLines(result(withMessage), { inner: "x" }))).toEqual([
      'bad:checkRaised {"n":1,"total":3}',
      "code:assert ok(1), 'ok(1) is True'",
      "code:AssertionError: inner",
      'dim:learnerLine {"line":7}',
    ]);
  });

  it("an assert that is not a comparison and is false failed, with no sides and no line in the learner's code", () => {
    const checks = failing(3, 0, fail({ source: "assert is_even(4)", learnerLine: null }));
    expect(read(consoleLines(result(checks), {}))).toEqual([
      'bad:checkFailed {"n":1,"total":3}',
      "code:assert is_even(4)",
      'dim:notRun {"count":2}',
    ]);
    const message = failing(
      1,
      0,
      fail({ source: "assert is_even(4), 'four is even'", message: "four is even" }),
    );
    expect(read(consoleLines(result(message), { "four is even": "четыре чётное" }))).toEqual([
      'bad:checkFailed {"n":1,"total":1}',
      "code:assert is_even(4), 'four is even'",
      "text:четыре чётное",
    ]);
  });
});

describe("every key a console line can name is a message (plan item L1)", () => {
  type Tree = { [key: string]: string | Tree };
  const at = (tree: Tree, key: string) =>
    key
      .split(".")
      .reduce<string | Tree | undefined>(
        (node, part) => (typeof node === "object" ? node[part] : undefined),
        tree,
      );
  it.each([
    ["en", en],
    ["ru", ru],
    ["uz", uz],
  ])("in %s, under lesson.console", (locale, messages) => {
    const console = messages.lesson.console as Tree;
    for (const key of [...CONSOLE_KEYS, "expected", "got"]) {
      expect(typeof at(console, key), key).toBe("string");
    }
    // Each one formats, with the values the lines give it.
    const t = createTranslator({ locale, messages, namespace: "lesson.console" });
    const values = { n: 1, total: 3, ran: 0, count: 2, line: 4 };
    for (const key of CONSOLE_KEYS) {
      // The keyboard advice sets its code examples in <code> (issue #106); the page uses t.rich.
      const text = key === "noInput" ? t.markup(key, { code: (c) => c }) : t(key, values);
      expect(text, key).not.toMatch(/[{}<>]/);
    }
  });

  it("says plan 7.2's sentences in English", () => {
    const t = createTranslator({ locale: "en", messages: en, namespace: "lesson.console" });
    expect(t("checksRan", { ran: 0, total: 3 })).toBe("0 of 3 checks ran");
    expect(t("checksRan", { ran: 0, total: 1 })).toBe("0 of 1 check ran");
    expect(t("passed", { total: 5 })).toBe("✓ 5 of 5 checks passed");
    expect(t("checkFailed", { n: 1, total: 5 })).toBe("✗ Check 1 of 5 failed");
    expect(t("notRun", { count: 4 })).toBe("Stopped at the first failing check; 4 not run");
  });
});
