import { describe, expect, it } from "vitest";
import { CONSOLE_CHARS, CONSOLE_LINES, consoleText, outcomeOf, shown } from "../src/runner/outcome";

const lines = (count: number) =>
  Array.from({ length: count }, (_, i) => `line ${i + 1}\n`).join("");

describe("consoleText: what a console shows of a stream", () => {
  it("leaves short output as it is", () => {
    expect(consoleText("")).toEqual({ text: "", cut: false });
    expect(consoleText("a\nb\n")).toEqual({ text: "a\nb\n", cut: false });
    expect(consoleText("no final newline")).toEqual({ text: "no final newline", cut: false });
  });

  it("keeps the first 500 lines and says that it cut", () => {
    const exact = consoleText(lines(CONSOLE_LINES));
    expect(exact.cut).toBe(false);
    expect(exact.text.split("\n")).toHaveLength(CONSOLE_LINES);
    const more = consoleText(lines(CONSOLE_LINES + 1));
    expect(more.cut).toBe(true);
    expect(more.text.split("\n")).toHaveLength(CONSOLE_LINES);
    expect(more.text.endsWith("line 500")).toBe(true);
    expect(consoleText(lines(200_000).slice(0, 100_000)).text.split("\n")).toHaveLength(500);
  });

  it("keeps at most 64,000 characters of one endless line", () => {
    expect(consoleText("x".repeat(CONSOLE_CHARS))).toEqual({
      text: "x".repeat(CONSOLE_CHARS),
      cut: false,
    });
    const long = consoleText("x".repeat(CONSOLE_CHARS + 1));
    expect(long.cut).toBe(true);
    expect(long.text).toHaveLength(CONSOLE_CHARS);
  });
});

describe("shown: text a program controls cannot rearrange the page", () => {
  it("replaces direction marks, hidden characters and control characters; keeps tabs and line breaks", () => {
    const marks = ["\u202e", "\u202a", "\u202d", "\u2066", "\u2069", "\u200e", "\u200f", "\u061c"];
    for (const mark of marks)
      expect(shown(`a${mark}b`), mark.codePointAt(0)?.toString(16)).toBe("a\ufffdb");
    for (const control of ["\u0000", "\u0007", "\u001b", "\u007f", "\u0085", "\u009b", "\u000c"]) {
      expect(shown(`a${control}b`), control.codePointAt(0)?.toString(16)).toBe("a\ufffdb");
    }
    expect(shown("a\tb\nc")).toBe("a\tb\nc");
    expect(shown("a\r\nb\rc")).toBe("a\nb\nc");
    expect(shown("\u043f\u0440\u0438\u0432\u0435\u0442 o\u02bbzbek \u4f60\u597d")).toBe(
      "\u043f\u0440\u0438\u0432\u0435\u0442 o\u02bbzbek \u4f60\u597d",
    );
    expect(consoleText("passed\u202e\n\u001b[2Jx").text).toBe("passed\ufffd\n\ufffd[2Jx");
  });

  it("cuts long text and marks the cut", () => {
    expect(shown("x".repeat(2000))).toHaveLength(2000);
    expect(shown("x".repeat(2001))).toBe(`${"x".repeat(2000)}\u2026`);
    expect(shown("abcdef", 3)).toBe("abc\u2026");
  });
});

describe("outcomeOf", () => {
  it("passes on how a run ended when there is no result, and nothing else", () => {
    for (const kind of ["timeout", "flood", "failed", "unavailable"] as const) {
      expect(outcomeOf({ kind })).toEqual({ kind });
    }
  });

  it("shows a result's output and error as cleaned, cut text", () => {
    const outcome = outcomeOf({
      kind: "result",
      result: {
        stdout: lines(600),
        stderr: "warn\u202e\n",
        error: {
          part: "program",
          type: "Value\u0000Error",
          message: "m".repeat(3000),
          line: 3,
          module: "j\u202es",
        },
      },
    });
    expect(outcome).toMatchObject({
      kind: "result",
      stdout: { cut: true },
      stderr: { text: "warn\ufffd\n", cut: false },
      error: { type: "Value\ufffdError", line: 3, module: "j\ufffds" },
      checks: null,
    });
    if (outcome.kind !== "result") throw new Error("not a result");
    expect(outcome.error?.message).toBe(`${"m".repeat(2000)}\u2026`);
    expect(Object.keys(outcome.error ?? {}).sort()).toEqual(["line", "message", "module", "type"]);
  });

  it("a stream the worker cut is shown as cut, even when what it kept fits the console", () => {
    const outcome = outcomeOf({
      kind: "result",
      result: { stdout: "a\n", stderr: "b\n", error: null, dropped: { stdout: 0, stderr: 2 } },
    });
    expect(outcome).toMatchObject({
      stdout: { text: "a\n", cut: false },
      stderr: { text: "b\n", cut: true },
    });
  });

  it("shows a checks report with its texts cleaned, and only its own fields", () => {
    const error = { part: "tests", type: "AssertionError", message: "", line: 2, module: null };
    const failed = {
      check: 2,
      line: 2,
      source: "assert f() == 1\u202e",
      type: "AssertionError",
      message: "",
      learnerLine: null,
    };
    const plain = outcomeOf({
      kind: "result",
      result: { stdout: "", stderr: "", error, checks: { total: 3, passed: 1, failed } },
    });
    expect(plain).toMatchObject({
      checks: { total: 3, passed: 1, failed: { ...failed, source: "assert f() == 1\ufffd" } },
    });
    const sides = { operator: "==" as const, left: "'\u202ea'", right: "1", rightIsLiteral: true };
    const compared = outcomeOf({
      kind: "result",
      result: {
        stdout: "",
        stderr: "",
        error,
        checks: { total: 3, passed: 1, failed: { ...failed, ...sides } },
      },
    });
    expect(compared).toMatchObject({ checks: { failed: { ...sides, left: "'\ufffda'" } } });
    const passed = outcomeOf({
      kind: "result",
      result: {
        stdout: "",
        stderr: "",
        error: null,
        checks: { total: 3, passed: 3, failed: null },
      },
    });
    expect(passed).toMatchObject({ error: null, checks: { total: 3, passed: 3, failed: null } });
    // The tests did not run (an earlier part failed): no report.
    expect(
      outcomeOf({ kind: "result", result: { stdout: "", stderr: "", error, checks: null } }),
    ).toMatchObject({ checks: null });
  });
});
