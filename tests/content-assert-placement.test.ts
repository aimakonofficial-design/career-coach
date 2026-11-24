/**
 * Rule X10 (phase 2, item VA1) without Python: how the scan's answer becomes findings.
 * What Python's parser finds in tests is proved in assert-placement.pyodide.test.ts.
 */
import { describe, expect, it, vi } from "vitest";
import {
  PY_ASSERT_SCAN,
  TESTS_CHAR_LIMIT,
  assertPlacementRules,
  readScans,
  type TestsLevel,
  type TestsScan,
} from "@/content/assert-placement";
import type { ContentTree, CourseEntry } from "@/content/tree";
import type { ExerciseSource, ScreenSource } from "@/content/types";

const exercise = (tests: string | undefined, runtime?: "torch"): ExerciseSource => ({
  instructions: ["Do it."],
  starter: "",
  solution: "",
  ...(tests === undefined ? {} : { tests }),
  checks: "c",
  ...(runtime ? { runtime } : {}),
});
const screen = (ex: ExerciseSource | null): ScreenSource => ({
  title: "t",
  concept: "<p>c</p>",
  example: null,
  exercise: ex,
});

function course(id: string, screens: CourseEntry["screens"]): CourseEntry {
  return { id, course: null, quiz: {}, practice: {}, screens, lessonHtml: {} };
}
const tree = (...courses: CourseEntry[]): ContentTree => ({
  tracks: [],
  brokenTracks: 0,
  courses,
  courseIds: courses.map((entry) => entry.id),
});

const ok = (asserts = 1): TestsScan => ({ asserts, nested: [] });
/** A parser that answers from a table keyed by the tests' text. */
const parser = (answers: Record<string, unknown>) =>
  vi.fn(async (texts: readonly string[]) => texts.map((text) => answers[text]));

const nestedInExcept: TestsScan = {
  asserts: 1,
  nested: [
    {
      line: 14,
      within: [
        ["except", null, 12],
        ["def check", null, 3],
      ],
    },
  ],
};

describe("assertPlacementRules", () => {
  it("reports a nested assert once per locale, naming course, lesson, line and the enclosing blocks", async () => {
    const screens = [screen(null), screen(exercise("T"))];
    const parse = parser({ T: nestedInExcept });
    const result = await assertPlacementRules(
      tree(course("w01-a", { en: screens, ru: screens })),
      parse,
    );
    // The same text in two locales is parsed once and reported for each file.
    expect(parse).toHaveBeenCalledTimes(1);
    expect(parse.mock.calls[0]![0]).toEqual(["T"]);
    expect(result.checked).toBe(2);
    const message =
      'lesson 2, tests line 14: an assert inside "except" at line 12, inside "def check" at line 3. ' +
      "Inside a block an assert is not a check of its own: it gets no number in " +
      '"check n of m" and its two values are never shown; a failure is reported against the ' +
      "top-level statement that was running (the whole block, or the call to a helper). " +
      "Make every assert a top-level statement. To check that code raises, define a helper " +
      "that calls it and returns what happened, and assert on its result at the top level " +
      '(the "outcome" helper, docs/content-spec.md section 5)';
    expect(result.findings).toEqual(
      ["en", "ru"].map((locale) => ({
        level: "error",
        rule: "X10",
        course: "w01-a",
        file: `courses/w01-a/screens.${locale}.json`,
        at: "/1/exercise/tests",
        message,
      })),
    );
  });

  it('names a clause of a statement as "else of the try"', async () => {
    const scan: TestsScan = { asserts: 0, nested: [{ line: 5, within: [["else", "try", 1]] }] };
    const result = await assertPlacementRules(
      tree(course("w01-a", { en: [screen(exercise("T"))] })),
      parser({ T: scan }),
    );
    expect(result.findings[0]!.message).toMatch(
      /^lesson 1, tests line 5: an assert inside "else" of the "try" at line 1\. /,
    );
  });

  it("one error per nested assert; top-level asserts are not reported", async () => {
    const scan: TestsScan = {
      asserts: 3,
      nested: [
        { line: 2, within: [["for", null, 1]] },
        { line: 4, within: [["while", null, 3]] },
      ],
    };
    const result = await assertPlacementRules(
      tree(course("w01-a", { en: [screen(exercise("T"))] })),
      parser({ T: scan }),
    );
    expect(result.findings.map((f) => f.message.slice(0, 40))).toEqual([
      "lesson 1, tests line 2: an assert inside",
      "lesson 1, tests line 4: an assert inside",
    ]);
  });

  it("asserts in the same place (two on one line) are one finding with their number", async () => {
    const inIf: TestsLevel[] = [["if", null, 3]];
    const scan: TestsScan = {
      asserts: 0,
      nested: [
        { line: 3, within: inIf },
        { line: 3, within: inIf },
        { line: 4, within: inIf },
      ],
    };
    const result = await assertPlacementRules(
      tree(course("w01-a", { en: [screen(exercise("T"))] })),
      parser({ T: scan }),
    );
    expect(result.findings.map((f) => f.message.slice(0, 48))).toEqual([
      'lesson 1, tests line 3: 2 asserts inside "if" at',
      'lesson 1, tests line 4: an assert inside "if" at',
    ]);
  });

  it("tests over the size limit are an error naming the lesson and are not parsed; the others are", async () => {
    const long = "#".repeat(TESTS_CHAR_LIMIT + 1);
    const limit = "#".repeat(TESTS_CHAR_LIMIT);
    const parse = parser({ [limit]: ok(0), A: ok() });
    const result = await assertPlacementRules(
      tree(
        course("w01-a", {
          en: [screen(exercise(long)), screen(exercise(limit)), screen(exercise("A"))],
        }),
      ),
      parse,
    );
    expect(parse.mock.calls[0]![0]).toEqual([limit, "A"]);
    expect(result.checked).toBe(3);
    expect(result.findings.map((f) => [f.at, f.message])).toEqual([
      [
        "/0/exercise/tests",
        "lesson 1: the tests are 100,001 characters long; the limit is 100,000. They were not parsed. Shorten them",
      ],
    ]);
  });

  it("does not start Python when every text is over the limit", async () => {
    const parse = parser({});
    const long = "#".repeat(TESTS_CHAR_LIMIT + 1);
    const result = await assertPlacementRules(
      tree(course("w01-a", { en: [screen(exercise(long))] })),
      parse,
    );
    expect(parse).not.toHaveBeenCalled();
    expect(result.findings).toHaveLength(1);
  });

  it("tests that cannot be parsed are an error of their own, with the error and its line", async () => {
    const screens = [screen(exercise("bad")), screen(exercise("worse"))];
    const result = await assertPlacementRules(
      tree(course("w01-a", { en: screens })),
      parser({
        bad: { error: { type: "SyntaxError", message: "invalid syntax", line: 3 } },
        worse: { error: { type: "ValueError", message: "odd", line: null } },
      }),
    );
    expect(result.findings.map((f) => [f.at, f.message])).toEqual([
      [
        "/0/exercise/tests",
        "lesson 1: the tests could not be parsed (SyntaxError: invalid syntax, tests line 3), " +
          "so no check can be counted. Fix the tests",
      ],
      [
        "/1/exercise/tests",
        "lesson 2: the tests could not be parsed (ValueError: odd), so no check can be counted. " +
          "Fix the tests",
      ],
    ]);
  });

  it("covers torch exercises (parsed, never run) and every course; skips exercises without tests", async () => {
    const parse = parser({ A: ok(), B: ok(2) });
    const result = await assertPlacementRules(
      tree(
        course("w01-a", { en: [screen(exercise("A", "torch")), screen(exercise(undefined))] }),
        course("w02-b", { en: [screen(exercise("B"))], ru: [screen(exercise("B"))] }),
        course("w03-c", {}),
      ),
      parse,
    );
    expect(parse.mock.calls[0]![0]).toEqual(["A", "B"]);
    expect(result).toEqual({ findings: [], checked: 3 });
  });

  it("does not start Python when there are no tests", async () => {
    const parse = parser({});
    expect(await assertPlacementRules(tree(course("w01-a", {})), parse)).toEqual({
      findings: [],
      checked: 0,
    });
    expect(parse).not.toHaveBeenCalled();
  });

  it("a Python traceback is reported by its last line, the exception", async () => {
    const entry = course("w01-a", { en: [screen(exercise("A"))] });
    const parse = vi.fn(async () => {
      throw new Error(
        'Traceback (most recent call last):\n  File "<exec>", line 1\nRuntimeError: x\n',
      );
    });
    const result = await assertPlacementRules(tree(entry), parse);
    expect(result.findings[0]!.message).toMatch(/did not run: RuntimeError: x$/);
  });

  it("a parser that fails is one error saying the rule did not run, never silence", async () => {
    const entry = course("w01-a", { en: [screen(exercise("A"))] });
    for (const parse of [
      vi.fn(async () => {
        throw new Error("Pyodide did not load\nstack");
      }),
      vi.fn(async () => [{ asserts: -1, nested: [] }]),
    ]) {
      const result = await assertPlacementRules(tree(entry), parse);
      expect(result.checked).toBeNull();
      expect(result.findings).toEqual([
        {
          level: "error",
          rule: "X10",
          course: null,
          file: null,
          message: expect.stringMatching(
            /^the tests could not be parsed with Python, so rule X10 \(top-level asserts\) did not run: \S/,
          ),
        },
      ]);
      expect(result.findings[0]!.message).not.toContain("\n");
    }
  });
});

describe("readScans accepts only the exact shape, one answer per text", () => {
  it.each([
    ["not a list", {}],
    ["a wrong count", [ok(), ok()]],
    ["a negative count", [{ asserts: -1, nested: [] }]],
    ["a nested entry without a level", [{ asserts: 0, nested: [{ line: 2, within: [] }] }]],
    ["a line 0", [{ asserts: 0, nested: [{ line: 0, within: [["for", null, 1]] }] }]],
    ["a level of the wrong shape", [{ asserts: 0, nested: [{ line: 2, within: [["for", 1]] }] }]],
    [
      "an owner that is not text",
      [{ asserts: 0, nested: [{ line: 2, within: [["else", 3, 1]] }] }],
    ],
    ["an error without a type", [{ error: { message: "m", line: 1 } }]],
    ["an error with line 0", [{ error: { type: "SyntaxError", message: "m", line: 0 } }]],
    ["null", [null]],
  ])("refuses %s", (_name, value) => {
    expect(() => readScans(value, 1)).toThrow(/not the shape of a scan/);
  });

  it("accepts the three forms", () => {
    const value = [
      ok(0),
      { asserts: 1, nested: [{ line: 3, within: [["else", "for", 1]] }] },
      { error: { type: "SyntaxError", message: "m", line: null } },
    ];
    expect(readScans(value, 3)).toEqual(value);
  });
});

it("the embedded scan only parses and compiles: no exec or eval, and exactly two compile calls", () => {
  expect(PY_ASSERT_SCAN).not.toMatch(/\bexec\s*\(/);
  expect(PY_ASSERT_SCAN).not.toMatch(/\beval\s*\(/);
  expect(PY_ASSERT_SCAN.match(/\bcompile\s*\(/g)).toHaveLength(2);
});
