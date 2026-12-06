import { describe, expect, it } from "vitest";
import type { Outcome } from "../src/runner/outcome";
import { runReport } from "../src/runner/report";

// What the lesson page reports of a Run (the architect's ruling of 2026-12-02 on
// `total: null`): every Run that Python took, and nothing of the code, output or errors.
const empty = { text: "", cut: false };
const result = (
  checks: Extract<Outcome, { kind: "result" }>["checks"],
  error: Extract<Outcome, { kind: "result" }>["error"] = null,
): Outcome => ({ kind: "result", stdout: empty, stderr: empty, error, checks });
const failed = (check: number | null) => ({
  check,
  line: 1,
  source: "assert f() == 1",
  type: "AssertionError",
  message: "secret message",
  learnerLine: null,
});
const NO_CHECKS = { passed: false, total: null, failedCheck: null };

describe("runReport: what a Run reports to the server", () => {
  it("a pass and a fail at a numbered check carry the checks' total", () => {
    expect(runReport(result({ total: 5, passed: 5, failed: null }))).toEqual({
      passed: true,
      total: 5,
      failedCheck: null,
    });
    expect(runReport(result({ total: 5, passed: 1, failed: failed(2) }))).toEqual({
      passed: false,
      total: 5,
      failedCheck: 2,
    });
    // A setup step that raised: counted, and no numbered check caused it.
    expect(runReport(result({ total: 3, passed: 0, failed: failed(null) }))).toEqual({
      passed: false,
      total: 3,
      failedCheck: null,
    });
  });

  it("a Run that did not reach the checks is a fail with no total: the code failed when loaded, the 10-second stop, too much output, a broken worker", () => {
    const syntax = { type: "SyntaxError", message: "bad", line: 3, module: null };
    expect(runReport(result(null, syntax))).toEqual(NO_CHECKS);
    for (const kind of ["timeout", "flood", "failed"] as const) {
      expect(runReport({ kind }), kind).toEqual(NO_CHECKS);
    }
  });

  it("nothing is reported for a Run Python never took, or checks the server cannot take", () => {
    expect(runReport({ kind: "unavailable" })).toBeNull();
    expect(runReport(result({ total: 0, passed: 0, failed: null }))).toBeNull();
    expect(runReport(result({ total: 201, passed: 201, failed: null }))).toBeNull();
  });

  it("carries only the three fields, never the code, what was printed or an error's text", () => {
    const loud = result(
      { total: 2, passed: 0, failed: failed(1) },
      { type: "AssertionError", message: "secret message", line: 1, module: null },
    );
    const sent = runReport({ ...loud, stdout: { text: "printed secret", cut: false } } as Outcome);
    expect(Object.keys(sent!).sort()).toEqual(["failedCheck", "passed", "total"]);
    expect(JSON.stringify(sent)).not.toMatch(/secret|assert/);
  });
});
