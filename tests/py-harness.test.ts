import { describe, expect, it } from "vitest";
import {
  COMPARISON_OPERATORS,
  HOST_IMPORT,
  NO_INPUT,
  PY_HARNESS,
  parseSnippetResult,
  withoutFinalNewline,
  type ChecksReport,
  type SnippetResult,
} from "@/content/py-harness";

describe("py-harness (the parts that need no interpreter)", () => {
  it("withoutFinalNewline removes one line break at most", () => {
    expect(["a\n", "a\n\n", "a", "", "\n", "a\r\n"].map(withoutFinalNewline)).toEqual([
      "a",
      "a\n",
      "a",
      "",
      "",
      "a\r",
    ]);
  });

  it("the harness defines its entry point and leaves no factory behind", () => {
    expect(PY_HARNESS).toContain("__run_job = __make_run_job()");
    expect(PY_HARNESS).toContain("del __make_run_job");
    expect(HOST_IMPORT).toBe("HostImport");
    expect(NO_INPUT).toBe("NoInput");
    expect(PY_HARNESS).toContain(`class ${NO_INPUT}(OSError)`);
  });
});

/**
 * What comes back from Python is untrusted: from Phase 2 a learner's code runs in the
 * same interpreter and can return anything. The parser accepts only the exact shape
 * and builds a new object, so nothing unknown travels further.
 */
describe("parseSnippetResult", () => {
  const assertion = { part: "tests", type: "AssertionError", message: "", line: 2, module: null };
  const failed = {
    check: 2,
    line: 2,
    source: "assert triple(2) == 6",
    type: "AssertionError",
    message: "",
    learnerLine: null,
    operator: "==",
    left: "4",
    right: "6",
    rightIsLiteral: true,
  };
  const failing = {
    stdout: "",
    stderr: "",
    error: assertion,
    checks: { total: 3, passed: 1, failed },
  };
  const passing = { stdout: "hi\n", stderr: "", error: null, checks: { total: 3, passed: 3 } };
  const report = (
    change: Partial<ChecksReport>,
    base: { checks: Record<string, unknown> } = failing,
  ) => ({
    ...base,
    checks: { ...base.checks, ...change },
  });
  const failure = (change: Record<string, unknown>) =>
    report({ failed: { ...failed, ...change } as ChecksReport["failed"] });

  it("accepts a result without checks, with checks that did not run, and with a report", () => {
    const plain = { stdout: "a", stderr: "b", error: null };
    expect(parseSnippetResult(plain)).toEqual(plain);
    expect("checks" in (parseSnippetResult(plain) as SnippetResult)).toBe(false);
    const notRun = { stdout: "", stderr: "", error: { ...assertion, part: "code" }, checks: null };
    expect(parseSnippetResult(notRun)).toEqual(notRun);
    expect(parseSnippetResult({ ...passing, checks: { ...passing.checks, failed: null } })).toEqual(
      { ...passing, checks: { total: 3, passed: 3, failed: null } },
    );
    expect(parseSnippetResult(failing)).toEqual(failing);
  });

  it("reads the counts of writes a streamed job dropped, and refuses them malformed", () => {
    const plain = { stdout: "a", stderr: "", error: null };
    const counted = { ...plain, dropped: { stdout: 3, stderr: 0 } };
    expect(parseSnippetResult(counted)).toEqual(counted);
    expect(parseSnippetResult({ ...counted, dropped: { stdout: 3, stderr: 0, x: 1 } })).toEqual(
      counted,
    );
    expect("dropped" in (parseSnippetResult(plain) as SnippetResult)).toBe(false);
    for (const dropped of [
      null,
      3,
      { stdout: 1 },
      { stdout: -1, stderr: 0 },
      { stdout: 0.5, stderr: 0 },
    ]) {
      expect(parseSnippetResult({ ...plain, dropped }), JSON.stringify(dropped)).toBeNull();
    }
    const failing = { ...counted, error: { ...assertion, part: "code" }, checks: null };
    expect(parseSnippetResult(failing)).toEqual(failing);
  });

  it("accepts a failure without values, a setup failure, and a line in the learner's code", () => {
    const bare = {
      ...failed,
      operator: undefined,
      left: undefined,
      right: undefined,
      rightIsLiteral: undefined,
    };
    const parsed = parseSnippetResult(failure(bare));
    expect(parsed?.checks?.failed).toEqual({
      check: 2,
      line: 2,
      source: "assert triple(2) == 6",
      type: "AssertionError",
      message: "",
      learnerLine: null,
    });
    expect(Object.keys(parsed?.checks?.failed ?? {})).not.toContain("left");
    const setup = failure({ ...bare, check: null, learnerLine: 7 });
    expect(parseSnippetResult(setup)?.checks?.failed).toMatchObject({
      check: null,
      learnerLine: 7,
    });
  });

  it("returns a new object that holds the known fields only", () => {
    const extra = {
      ...failing,
      html: "<img>",
      error: { ...assertion, extra: 1 },
      checks: { ...failing.checks, verified: true, failed: { ...failed, extra: 1 } },
    };
    const parsed = parseSnippetResult(extra);
    expect(parsed).toEqual(failing);
    expect(parsed).not.toBe(extra);
    expect(parsed?.checks).not.toBe(extra.checks);
  });

  it("refuses anything that is not a result", () => {
    for (const value of [null, undefined, 1, "x", [], [failing], JSON.stringify(failing)]) {
      expect(parseSnippetResult(value)).toBeNull();
    }
    expect(parseSnippetResult({ ...failing, stdout: 1 })).toBeNull();
    expect(parseSnippetResult({ stdout: "", error: null })).toBeNull();
    expect(parseSnippetResult({ stdout: "", stderr: "" })).toBeNull();
    expect(parseSnippetResult({ ...failing, error: "AssertionError" })).toBeNull();
    expect(parseSnippetResult({ ...failing, error: { ...assertion, line: 1.5 } })).toBeNull();
    expect(parseSnippetResult({ ...failing, error: { ...assertion, line: -1 } })).toBeNull();
    expect(parseSnippetResult({ ...failing, error: { ...assertion, module: 3 } })).toBeNull();
    expect(parseSnippetResult({ ...failing, error: { ...assertion, type: null } })).toBeNull();
    expect(parseSnippetResult({ ...failing, checks: "all passed" })).toBeNull();
    expect(parseSnippetResult({ ...failing, checks: [] })).toBeNull();
  });

  it("refuses counts that are not whole numbers or contradict each other", () => {
    for (const total of [-1, 1.5, "3", null, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      expect(parseSnippetResult(report({ total: total as number }))).toBeNull();
    }
    for (const passed of [-1, 0.5, "1", null, 4]) {
      expect(parseSnippetResult(report({ passed: passed as number }))).toBeNull();
    }
    // Nothing failed, so every check passed; a check failed, so it is the one after the last pass.
    expect(parseSnippetResult(report({ failed: null }, passing))).not.toBeNull();
    expect(parseSnippetResult(passing)).toBeNull(); // "failed" must be there, null or not
    expect(parseSnippetResult(report({ failed: null, passed: 2 }, passing))).toBeNull();
    expect(parseSnippetResult(failure({ check: 3 }))).toBeNull();
    expect(parseSnippetResult(failure({ check: 1 }))).toBeNull();
    expect(parseSnippetResult(failure({ check: 0 }))).toBeNull();
    expect(parseSnippetResult(report({ total: 1, passed: 1 }))).toBeNull(); // check 2 of 1
    expect(parseSnippetResult(report({ total: 0, passed: 0 }))).toBeNull();
    // A setup step may fail after any number of passed checks, also after the last one.
    expect(parseSnippetResult(failure({ check: null }))).not.toBeNull();
    expect(
      parseSnippetResult({
        ...failing,
        checks: { total: 3, passed: 3, failed: { ...failed, check: null } },
      }),
    ).not.toBeNull();
  });

  it("a reported failure needs the job's error, and the two must say the same", () => {
    expect(parseSnippetResult({ ...failing, error: null })).toBeNull();
    expect(parseSnippetResult(failure({ type: "TypeError" }))).toBeNull();
    expect(parseSnippetResult(failure({ message: "other" }))).toBeNull();
    expect(
      parseSnippetResult({ ...failing, error: { ...assertion, part: "code", line: 1 } }),
    ).not.toBeNull(); // which part failed is not the report's to say
  });

  it("refuses a failure with a wrong field", () => {
    for (const change of [
      { line: 0 },
      { line: null },
      { line: "2" },
      { source: null },
      { type: 5 },
      { message: undefined },
      { learnerLine: 0 },
      { learnerLine: undefined },
      { learnerLine: "7" },
      { check: "2" },
      { check: undefined },
      { left: 4 },
      { right: null },
      { rightIsLiteral: "yes" },
      // The four value fields come together or not at all.
      { operator: undefined },
      { left: undefined },
      { right: undefined },
      { rightIsLiteral: undefined },
      { left: undefined, right: undefined },
      { operator: undefined, left: undefined, right: undefined },
      // The operator is one of Python's ten comparison operators, as written.
      { operator: "=" },
      { operator: "eq" },
      { operator: "NOT IN" },
      { operator: "<>" },
      { operator: 1 },
      { operator: null },
      { operator: "toString" },
    ]) {
      expect(parseSnippetResult(failure(change)), JSON.stringify(change)).toBeNull();
    }
    expect(parseSnippetResult(report({ failed: "check 2" as never }))).toBeNull();
    expect(parseSnippetResult(report({ failed: [] as never }))).toBeNull();
  });

  it("accepts each comparison operator", () => {
    for (const operator of COMPARISON_OPERATORS) {
      expect(parseSnippetResult(failure({ operator }))?.checks?.failed?.operator).toBe(operator);
    }
    expect(COMPARISON_OPERATORS).toEqual([
      "==",
      "!=",
      "<",
      "<=",
      ">",
      ">=",
      "in",
      "not in",
      "is",
      "is not",
    ]);
  });

  it("an error beside a report in which every check passed is refused", () => {
    // The checks part is the last part of a job, so nothing can fail after it passed.
    const both = { ...passing, error: assertion, checks: { ...passing.checks, failed: null } };
    expect(parseSnippetResult({ ...both, error: null })).not.toBeNull();
    expect(parseSnippetResult(both)).toBeNull();
  });

  it("a value of many megabytes is refused by its length, without being taken apart", () => {
    const huge = "x".repeat(100_000_000);
    const started = performance.now();
    expect(parseSnippetResult(failure({ left: huge }))).toBeNull();
    expect(parseSnippetResult(failure({ right: huge }))).toBeNull();
    expect(performance.now() - started).toBeLessThan(1000);
    expect(parseSnippetResult(failure({ left: "😀".repeat(501) }))).toBeNull();
    expect(parseSnippetResult(failure({ left: "x".repeat(1001) }))).toBeNull();
  });

  it("values are at most 500 characters, counted as Python counts them", () => {
    expect(parseSnippetResult(failure({ left: "x".repeat(500) }))).not.toBeNull();
    expect(parseSnippetResult(failure({ left: "x".repeat(501) }))).toBeNull();
    expect(parseSnippetResult(failure({ right: "x".repeat(501) }))).toBeNull();
    // One character in Python, two units in a JavaScript string.
    expect(parseSnippetResult(failure({ left: "😀".repeat(500) }))).not.toBeNull();
    expect(parseSnippetResult(failure({ left: "😀".repeat(501) }))).toBeNull();
  });
});
