/**
 * Rule X10 (phase 2, item VA1) with Python's own parser: which asserts of an exercise's
 * tests are top-level, and that this agrees with the checks the harness counts.
 * Nothing in the tests below is executed by the scan; the harness runs some samples
 * only to count its checks.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseTestsWithPython } from "../scripts/content/python-parse";
import { startSession, type Session } from "./py-harness-session";
import { readScans, type TestsLevel, type TestsScan } from "@/content/assert-placement";

async function scan(...texts: string[]): Promise<TestsScan[]> {
  return readScans(await parseTestsWithPython(texts), texts.length);
}
const one = async (text: string) => (await scan(text))[0]!;
/** The nested asserts as [line, levels, innermost first]. */
const nested = async (text: string) => {
  const result = await one(text);
  if ("error" in result) throw new Error(`does not parse: ${result.error.message}`);
  return result.nested.map(({ line, within }): [number, TestsLevel[]] => [line, within]);
};
const lines = (...rows: string[]) => rows.join("\n");

describe("each form of nesting is found, with what encloses the assert", () => {
  it.each<[string, string, [number, TestsLevel[]][]]>([
    [
      "try",
      lines("try:", "    assert f() == 1", "except ValueError:", "    pass"),
      [[2, [["try", null, 1]]]],
    ],
    [
      "except",
      lines("try:", "    f()", "except ValueError:", "    assert True"),
      [[4, [["except", null, 3]]]],
    ],
    [
      "else and finally of a try",
      lines(
        "try:",
        "    f()",
        "except ValueError:",
        "    pass",
        "else:",
        "    assert x",
        "finally:",
        "    assert y",
      ),
      [
        [6, [["else", "try", 1]]],
        [8, [["finally", "try", 1]]],
      ],
    ],
    [
      "except*",
      lines("try:", "    f()", "except* ValueError:", "    assert x"),
      [[4, [["except*", null, 3]]]],
    ],
    [
      "for and its else",
      lines("for i in range(3):", "    assert i < 3", "else:", "    assert True"),
      [
        [2, [["for", null, 1]]],
        [4, [["else", "for", 1]]],
      ],
    ],
    [
      "while and its else",
      lines("while x:", "    assert x", "else:", "    assert y"),
      [
        [2, [["while", null, 1]]],
        [4, [["else", "while", 1]]],
      ],
    ],
    [
      "if, elif and else",
      lines(
        "if a:",
        "    assert a",
        "elif b:",
        "    assert b",
        "elif c:",
        "    pass",
        "else:",
        "    assert c",
      ),
      [
        [2, [["if", null, 1]]],
        [4, [["elif", null, 3]]],
        [8, [["else", "elif", 5]]],
      ],
    ],
    [
      "an if inside an else (not an elif)",
      lines("if a:", "    pass", "else:", "    if b:", "        assert b"),
      [
        [
          5,
          [
            ["if", null, 4],
            ["else", "if", 1],
          ],
        ],
      ],
    ],
    // Lines are counted as Python counts them: \r\n and \r end a line, and a form feed,
    // vertical tab or line separator inside a string does not.
    [
      "elif, lines ending in \\r\\n",
      "if a:\r\n    pass\r\nelif b:\r\n    assert b",
      [[4, [["elif", null, 3]]]],
    ],
    [
      "elif, lines ending in \\r",
      "if a:\r    pass\relif b:\r    assert b",
      [[4, [["elif", null, 3]]]],
    ],
    [
      "elif, after a string holding a form feed, a vertical tab and a line separator",
      lines('s = "\f\v\u2028"', "if a:", "    pass", "elif b:", "    assert b"),
      [[5, [["elif", null, 4]]]],
    ],
    ["with", lines('with open("f") as h:', "    assert h"), [[2, [["with", null, 1]]]]],
    ["def", lines("def helper():", "    assert 1"), [[2, [["def helper", null, 1]]]]],
    [
      "a decorated def",
      lines("@decorator", "def f():", "    assert 1"),
      [[3, [["def f", null, 2]]]],
    ],
    [
      "async def, async for, async with",
      lines(
        "async def g():",
        "    async for x in y:",
        "        assert x",
        "    async with z:",
        "        assert z",
      ),
      [
        [
          3,
          [
            ["async for", null, 2],
            ["async def g", null, 1],
          ],
        ],
        [
          5,
          [
            ["async with", null, 4],
            ["async def g", null, 1],
          ],
        ],
      ],
    ],
    ["class", lines("class T:", "    assert 1"), [[2, [["class T", null, 1]]]]],
    [
      "match and case",
      lines("match v:", "    case 1:", "        assert v", "    case _:", "        pass"),
      [[3, [["case", null, 2]]]],
    ],
    ["a one-line if", "if x: assert y", [[1, [["if", null, 1]]]]],
    [
      "a one-line for after a semicolon",
      "x = 1; assert x\nfor i in x: assert i",
      [[2, [["for", null, 2]]]],
    ],
    ["a tab for indentation", "if x:\n\tassert y", [[2, [["if", null, 1]]]]],
    [
      "two deep and more",
      lines(
        "def check():",
        "    for i in range(2):",
        "        try:",
        "            assert i",
        "        except Exception:",
        "            pass",
      ),
      [
        [
          4,
          [
            ["try", null, 3],
            ["for", null, 2],
            ["def check", null, 1],
          ],
        ],
      ],
    ],
  ])("%s", async (_name, text, expected) => {
    expect(await nested(text)).toEqual(expected);
  });
});

describe("what is not a nested assert", () => {
  it.each<[string, string, number]>([
    [
      "top-level asserts, with and without a message",
      lines("assert a == 1", "assert b, 'b must be set'"),
      2,
    ],
    ["asserts after a semicolon at the top level", "x = 1; assert x == 1; assert x", 2],
    ["an assert across lines", lines("assert (", "    x == 1", "), 'x'"), 1],
    ["a line continuation", "x = 1 + \\\n    2\nassert x == 3", 1],
    [
      "assert in a comment, a string and a docstring",
      lines("# assert x", 's = "assert y"', '"""', "assert z", '"""'),
      0,
    ],
    [
      "a helper with no assert inside, asserted on at the top level",
      lines(
        "def outcome(f):",
        "    try:",
        "        f()",
        "    except Exception as e:",
        "        return type(e).__name__",
        "    return 'no error'",
        "assert outcome(g) == 'ValueError'",
      ),
      1,
    ],
    [
      "AssertionError raised by hand inside a try (decision 0014 item 5: not this rule)",
      lines(
        "try:",
        "    f()",
        "    raise AssertionError('f must raise')",
        "except ValueError:",
        "    pass",
      ),
      0,
    ],
    ["empty tests", "", 0],
    ["only comments", "# nothing yet\n", 0],
  ])("%s", async (_name, text, asserts) => {
    expect(await one(text)).toEqual({ asserts, nested: [] });
  });
});

describe("tests that are not valid Python", () => {
  it.each<[string, string, string, string, number]>([
    ["a lambda cannot hold an assert", "f = lambda: assert x", "SyntaxError", "invalid syntax", 1],
    ["an unclosed bracket", "assert f(\n", "SyntaxError", "'(' was never closed", 1],
    [
      "a block with no body",
      "if x:\nassert y",
      "IndentationError",
      "expected an indented block after 'if' statement on line 1",
      2,
    ],
    // Found only when the tree is compiled, as the harness compiles it.
    [
      "return outside a function",
      "assert x\nreturn 1",
      "SyntaxError",
      "'return' outside function",
      2,
    ],
  ])("%s: the error and its line, not a crash", async (_name, text, type, message, line) => {
    expect(await one(text)).toEqual({ error: { type, message, line } });
  });

  it("one bad text does not stop the others", async () => {
    const [bad, good] = await scan("assert (", "assert x");
    expect(bad).toMatchObject({ error: { type: "SyntaxError" } });
    expect(good).toEqual({ asserts: 1, nested: [] });
  });
});

describe("agreement with the harness", () => {
  let session: Session;
  beforeAll(async () => {
    session = await startSession();
  });

  // Tests whose only checks are asserts: the harness's count of checks must be the
  // number of top-level asserts the scan sees, and every other assert is nested.
  const samples: [string, number][] = [
    ["assert 1 == 1", 0],
    ["x = 1; assert x == 1; assert x", 0],
    [lines("import math", "assert math.pi > 3", "y = [1, 2]", "assert len(y) == 2, 'two'"), 0],
    [lines("def helper():", "    assert 1", "assert helper() is None"), 1],
    [lines("for i in range(2):", "    assert i < 2", "assert True"), 1],
    [lines("if True: assert 1", "assert 2"), 1],
    [lines("class T:", "    assert 1", "    assert 2", "assert T"), 2],
    [lines("with open('/dev/null') as h:", "    assert h", "assert 1 < 2 < 3"), 1],
    [
      lines(
        "match 1:",
        "    case 1:",
        "        assert True",
        "assert False, 'stops here'",
        "assert 1",
      ),
      1,
    ],
    [lines("# assert 0", "s = 'assert 0'", '"""', "assert 0", '"""', "assert s"), 0],
    ["", 0],
  ];

  it.each(samples.map(([text, nested], i) => [i, text, nested] as const))(
    "sample %i",
    async (_i, text, nestedCount) => {
      const result = session({
        parts: [
          { name: "code", code: "", mode: "run" },
          { name: "tests", code: text, mode: "checks" },
        ],
      });
      const found = await one(text);
      if ("error" in found) throw new Error(found.error.message);
      expect(result.checks?.total).toBe(found.asserts);
      expect(found.nested).toHaveLength(nestedCount);
    },
  );
});

describe("hostile tests: each is an answer for its own text, and the texts after it are still scanned", () => {
  const elifs = (n: number) =>
    "if x == 0:\n    pass\n" +
    Array.from({ length: n }, (_, i) => `elif x == ${i + 1}:\n    pass\n`).join("");

  it("brackets nested too deep, a long elif chain, a NUL character, a text that kills Python", async () => {
    const texts = [
      "(".repeat(5000) + ")".repeat(5000),
      elifs(2000),
      "assert 1\0",
      "assert " + "1 + ".repeat(24_000) + "1",
      "if a: assert b",
    ];
    const answers = await scan(...texts);
    expect(answers).toEqual([
      { error: { type: "SyntaxError", message: "too many nested parentheses", line: 1 } },
      {
        error: { type: "RecursionError", message: "maximum recursion depth exceeded", line: null },
      },
      {
        error: {
          type: "SyntaxError",
          message: "source code string cannot contain null bytes",
          line: null,
        },
      },
      {
        error: { type: "Python stopped", message: "Maximum call stack size exceeded", line: null },
      },
      { asserts: 0, nested: [{ line: 1, within: [["if", null, 1]] }] },
    ]);
  });

  it("a text slower than the per-text limit is an error for it, and a fresh worker scans the next", async () => {
    // Slow by its size alone (2 MB): 300,000 such lines took about 7 seconds to parse here
    // at a load average of 20 on 10 cores; the small text, milliseconds.
    const slow = "x = 0\n" + "if x:0\n".repeat(300_000);
    const answers = await parseTestsWithPython([slow, "if a: assert b"], { textMs: 1000 });
    expect(answers).toEqual([
      { error: { type: "Python stopped", message: "no answer within 1 seconds", line: null } },
      { asserts: 0, nested: [{ line: 1, within: [["if", null, 1]] }] },
    ]);
  });

  it("a 2000-term expression is valid Python, and Python in the worker parses it", async () => {
    expect(await one("assert " + "1 + ".repeat(2000) + "1")).toEqual({ asserts: 1, nested: [] });
  });
});

describe("Python that cannot load: the parser throws, so the rule reports it did not run", () => {
  const temps: string[] = [];
  afterAll(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  it("a folder with no Pyodide", async () => {
    const nowhere = path.join(tmpdir(), "no-pyodide-here") + "/";
    await expect(parseTestsWithPython(["assert 1"], { indexURL: nowhere })).rejects.toThrow(
      /^Python could not start: /,
    );
  });

  it("Pyodide without its standard library (python_stdlib.zip)", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pyodide-broken-"));
    temps.push(dir);
    const pyodide = path.dirname(createRequire(import.meta.url).resolve("pyodide/package.json"));
    cpSync(pyodide, dir, { recursive: true });
    rmSync(path.join(dir, "python_stdlib.zip"));
    await expect(parseTestsWithPython(["assert 1"], { indexURL: dir + "/" })).rejects.toThrow(
      /^Python could not start: .*python_stdlib\.zip/,
    );
  });

  it("an interpreter that gives no answer in time", async () => {
    await expect(parseTestsWithPython(["assert 1"], { startupMs: 1 })).rejects.toThrow(
      "Python could not start: no answer within 0.001 seconds",
    );
  });
});

describe("course 1 today", () => {
  const dir = path.resolve(
    import.meta.dirname,
    "../content/courses/w01-python-that-runs-unattended",
  );
  type Screens = { exercise: { tests: string } | null }[];
  const tests = (locale: string, lesson: number) =>
    (JSON.parse(readFileSync(path.join(dir, `screens.${locale}.json`), "utf8")) as Screens)[
      lesson - 1
    ]!.exercise!.tests;

  it.each(["en", "ru"])(
    "%s: lesson 9's seven asserts are top-level; its helper holds none",
    async (locale) => {
      expect(await one(tests(locale, 9))).toEqual({ asserts: 7, nested: [] });
    },
  );

  it.each(["en", "ru"])(
    "%s: lesson 8's hand-raised AssertionError inside a try is not reported",
    async (locale) => {
      const text = tests(locale, 8);
      expect(text).toContain("raise AssertionError");
      const found = await one(text);
      expect(found).toMatchObject({ nested: [] });
    },
  );
});
