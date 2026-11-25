import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { discover, loadSchemas } from "../scripts/content/discover";
import {
  executionRules,
  loadNotExecuted,
  sha256,
  type NotExecutedEntry,
} from "../scripts/content/execute";
import { PyodidePool } from "../scripts/content/pyodide-pool";
import { parseTestsWithPython } from "../scripts/content/python-parse";
import { run } from "../scripts/content/validate";
import type { Finding } from "@/content/findings";

const repo = path.resolve(import.meta.dirname, "..");
const schemas = loadSchemas(path.join(repo, "content"));
const course = "w01-fixture-course";
const quizFile = `courses/${course}/quiz.en.json`;
const pool = new PyodidePool({ size: 3, timeoutMs: 5000 });
const temps: string[] = [];
afterAll(() => pool.close());
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

type Screens = {
  example: Record<string, unknown> | null;
  exercise: Record<string, unknown> | null;
}[];
const screensFile = `courses/${course}/screens.en.json`;

/** A copy of the fixture tree whose screens a test can change. */
function treeWithScreens(change: (screens: Screens) => void): string {
  const root = tree();
  const file = path.join(root, screensFile);
  const screens = JSON.parse(readFileSync(file, "utf8")) as Screens;
  change(screens);
  writeFileSync(file, JSON.stringify(screens));
  return root;
}

type Quiz = (unknown[] | { t: "out"; code: string; answers: string[]; expl: string })[];

/** A copy of the fixture tree whose four output snippets (items 6 to 9) a test can replace. */
function tree(snippets: Record<number, { code: string; answer: string }> = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), "content-exec-"));
  temps.push(root);
  cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
  cpSync(path.join(repo, "content/schemas"), path.join(root, "schemas"), { recursive: true });
  rmSync(path.join(root, "schemas", "not-executed.json"));
  rmSync(path.join(root, "html-cases"), { recursive: true });
  // The counts below are the course's; the landing exercise has its own tests (withLanding).
  rmSync(path.join(root, "landing"), { recursive: true });
  const file = path.join(root, quizFile);
  const quiz = JSON.parse(readFileSync(file, "utf8")) as Quiz;
  for (const [index, { code, answer }] of Object.entries(snippets)) {
    quiz[Number(index)] = { t: "out", code, answers: [answer], expl: "test" };
  }
  writeFileSync(file, JSON.stringify(quiz));
  return root;
}

async function execute(root: string, list: NotExecutedEntry[] = [], complete = true) {
  const { tree: loaded } = discover(root, schemas);
  const { findings, summary } = await executionRules(loaded, list, pool, { complete });
  const brief = (f: Finding) =>
    `${f.level} ${f.rule} ${f.file}${f.at ? ` ${f.at}` : ""}: ${f.message}`;
  return { lines: findings.map(brief).sort(), summary };
}

describe("execution rules", () => {
  it("the fixture's four snippets print exactly their stored answers", async () => {
    expect(await execute(tree())).toEqual({
      lines: [],
      // 4 quiz snippets, 2 runnable examples, 2 exercises; 1 example marked not runnable.
      summary: { executed: 8, notExecuted: 1, failed: 0 },
    });
  });

  it("X1: wrong output, an exception and a syntax error are each reported with what happened", async () => {
    const { lines, summary } = await execute(
      tree({
        6: { code: "print(1 + 1)", answer: "3" },
        7: { code: "print('a')\nprint(1 / 0)", answer: "a" },
        8: { code: "print('x'", answer: "x" },
        9: { code: "print('two')\nprint('lines')", answer: "two\nlines" },
      }),
    );
    expect(lines).toEqual([
      `error X1 ${quizFile} /6/code: printed "2", but answers[0] is "3"`,
      `error X1 ${quizFile} /7/code: raised ZeroDivisionError: division by zero (line 2)`,
      expect.stringMatching(
        new RegExp(`^error X1 ${quizFile} /8/code: raised SyntaxError: .* \\(line 1\\)$`),
      ),
    ]);
    expect(summary).toEqual({ executed: 5, notExecuted: 1, failed: 3 });
  });

  it("X1: only one final line break is forgiven", async () => {
    const { lines } = await execute(
      tree({
        6: { code: "print('a', end='')", answer: "a" },
        7: { code: "print('a')\nprint()", answer: "a" },
        8: { code: "print(' a')", answer: "a" },
      }),
    );
    expect(lines).toEqual([
      `error X1 ${quizFile} /7/code: printed "a\\n", but answers[0] is "a"`,
      `error X1 ${quizFile} /8/code: printed " a", but answers[0] is "a"`,
    ]);
  });

  it("X7: a snippet that never ends is stopped and reported", async () => {
    const { lines, summary } = await execute(
      tree({ 6: { code: "while True:\n    pass", answer: "x" } }),
    );
    expect(lines).toEqual([
      `error X7 ${quizFile} /6/code: ran longer than 5 seconds and was stopped`,
    ]);
    expect(summary).toEqual({ executed: 7, notExecuted: 1, failed: 1 });
  });

  it("X8: a module Pyodide lacks is an error until the snippet is on the reviewed list", async () => {
    const code = "import torch\nprint(torch.zeros(2).shape)";
    const root = tree({ 6: { code, answer: "torch.Size([2])" } });
    const unlisted = await execute(root);
    expect(unlisted.lines).toEqual([
      `error X8 ${quizFile} /6/code: cannot import "torch". Check the name first. Only code that needs a package which cannot be installed in Pyodide (torch, jax) goes on the reviewed list content/schemas/not-executed.json, with the reason`,
    ]);

    const listed = await execute(root, [{ course, sha256: sha256(code), reason: "imports torch" }]);
    expect(listed).toEqual({ lines: [], summary: { executed: 7, notExecuted: 2, failed: 0 } });
  });

  it("X8: a listed snippet that runs here is an error, whatever its answer", async () => {
    const code = "print(1)";
    const list = [{ course, sha256: sha256(code), reason: "imports torch" }];
    for (const answer of ["1", "2"]) {
      const { lines, summary } = await execute(tree({ 6: { code, answer } }), list);
      expect(lines).toEqual([
        `error X8 ${quizFile} /6/code: is on the not-executed list (content/schemas/not-executed.json) but runs here. Delete the entry, so that its output is checked`,
      ]);
      expect(summary).toEqual({ executed: 7, notExecuted: 1, failed: 1 });
    }
  });

  it("a listed snippet that fails for another reason than a missing module stays not executed", async () => {
    const code = "import threading\nt = threading.Thread(target=print)\nt.start()";
    const { lines, summary } = await execute(tree({ 6: { code, answer: "x" } }), [
      { course, sha256: sha256(code), reason: "threads" },
    ]);
    expect({ lines, summary }).toEqual({
      lines: [],
      summary: { executed: 7, notExecuted: 2, failed: 0 },
    });
  });

  it("X9: a host module imported at run time is a host import, not a missing package", async () => {
    const { lines } = await execute(
      tree({ 6: { code: "m = __import__('js')\nprint(1)", answer: "1" } }),
    );
    expect(lines).toEqual([
      `error X9 ${quizFile} /6/code: imports "js", which reaches the host environment; content code must not`,
    ]);
  });

  it("X8: a misspelt module is told to check the name", async () => {
    const { lines } = await execute(tree({ 6: { code: "import nump\nprint(1)", answer: "1" } }));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^error X8 .* \/6\/code: cannot import "nump"\. Check the name first\./,
    );
  });

  it("a listed snippet with a syntax error is reported, and never counted as executed", async () => {
    const code = "import torch\nprint(torch.zeros(2).shape";
    const { lines, summary } = await execute(tree({ 6: { code, answer: "x" } }), [
      { course, sha256: sha256(code), reason: "imports torch" },
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^error X1 .* \/6\/code: raised SyntaxError: /);
    expect(summary).toEqual({ executed: 7, notExecuted: 1, failed: 1 });
  });

  it("X8: a list entry that matches no code is an error on a complete run only", async () => {
    const stale: NotExecutedEntry = { course, sha256: sha256("old code"), reason: "imports torch" };
    expect((await execute(tree(), [stale])).lines).toEqual([
      `error X8 schemas/not-executed.json: the entry for ${course} (${stale.sha256.slice(0, 12)}…) matches no code: the code changed or was removed. Run the new code, then update or delete the entry`,
    ]);
    expect((await execute(tree(), [stale], false)).lines).toEqual([]);
  });

  it("X9: code that imports the host environment is rejected without being run", async () => {
    const { lines, summary } = await execute(
      tree({
        6: { code: "import js\nprint(js.process.env)", answer: "x" },
        7: { code: "from pyodide import ffi\nprint(1)", answer: "1" },
        8: { code: "import json\nprint(json.dumps([1]))", answer: "[1]" },
      }),
    );
    expect(lines).toEqual([
      `error X9 ${quizFile} /6/code: imports "js", which reaches the host environment; content code must not`,
      `error X9 ${quizFile} /7/code: imports "pyodide", which reaches the host environment; content code must not`,
    ]);
    expect(summary).toEqual({ executed: 6, notExecuted: 1, failed: 2 });
  });
});

describe("screen execution", () => {
  const at = (path: string) => `${screensFile} ${path}`;

  it("X2: a runnable example must print its stored output, on the stated stream", async () => {
    const { lines } = await execute(
      treeWithScreens((screens) => {
        screens[1]!.example!.output = "9";
        screens[2]!.example!.output_stream = "stdout";
      }),
    );
    expect(lines).toEqual([
      `error X2 ${at("/1/example/code")}: stdout is "8", which is not the stored output "9"`,
      `error X2 ${at("/2/example/code")}: stdout is "", which does not end with the stored output "disk almost full"`,
    ]);
  });

  it("X2: endswith accepts a varying prefix; exact does not", async () => {
    const root = treeWithScreens((screens) => void delete screens[2]!.example!.output_match);
    const { lines } = await execute(root);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^error X2 .* \/2\/example\/code: stderr is ".* disk almost full", which is not the stored output "disk almost full"$/,
    );
  });

  it("X2 and X3: a runnable example that raises; a non-runnable one that does not compile", async () => {
    const { lines } = await execute(
      treeWithScreens((screens) => {
        screens[1]!.example!.code = "print(1 / 0)";
        screens[3]!.example!.code = "rows = db.query('select 1'";
      }),
    );
    expect(lines).toEqual([
      `error X2 ${at("/1/example/code")}: raised ZeroDivisionError: division by zero (line 1)`,
      expect.stringMatching(/^error X3 .* \/3\/example\/code: raised SyntaxError: .*\(line 1\)$/),
    ]);
  });

  it("an example marked not runnable is never executed, whatever it would do", async () => {
    const root = treeWithScreens(
      (screens) => void (screens[3]!.example!.code = "while True:\n    pass"),
    );
    expect(await execute(root)).toEqual({
      lines: [],
      summary: { executed: 8, notExecuted: 1, failed: 0 },
    });
  });

  it("X4: the tests must pass against the solution; the message names the part and the assertion", async () => {
    const { lines, summary } = await execute(
      treeWithScreens((screens) => {
        screens[1]!.exercise!.solution = "def triple(n):\n    return n * 2";
        screens[1]!.exercise!.tests =
          "assert triple(0) == 0\nassert triple(2) == 6, 'triple(2) must be 6'";
        screens[2]!.exercise!.solution = "result = undefined_name";
      }),
    );
    expect(lines).toEqual([
      `error X4 ${at("/1/exercise/solution")}: check 2 of 2 failed (tests line 2): "assert triple(2) == 6, 'triple(2) must be 6'" raised AssertionError: triple(2) must be 6; got 4, expected 6`,
      `error X4 ${at("/2/exercise/solution")}: solution raised NameError: name 'undefined_name' is not defined (line 1)`,
    ]);
    expect(summary).toEqual({ executed: 6, notExecuted: 1, failed: 2 });
  });

  it("X4: an assertion without a message is still reported clearly", async () => {
    const { lines } = await execute(
      treeWithScreens((screens) => void (screens[1]!.exercise!.tests = "assert triple(2) == 7")),
    );
    expect(lines).toEqual([
      `error X4 ${at("/1/exercise/solution")}: check 1 of 1 failed (tests line 1): "assert triple(2) == 7" raised AssertionError; got 6, expected 7`,
    ]);
  });

  it("X4 names the failing check: values, a setup step, a line in the solution, long texts", async () => {
    const double = "def triple(n):\n    return n * 2";
    // One tree and one run: each case is a copy of screen 1 with a wrong solution.
    const cases: [tests: string, message: string | RegExp][] = [
      [
        "want = 6\nassert triple(1) == 2\nassert triple(2) == want",
        'check 2 of 2 failed (tests line 3): "assert triple(2) == want" raised AssertionError; left 4, == right 6',
      ],
      [
        "assert triple(1) == 2\nx = triple(None)\nassert x",
        'the tests stopped in a setup step, after 1 of 2 checks (tests line 2): "x = triple(None)" raised ' +
          "TypeError: unsupported operand type(s) for *: 'NoneType' and 'int' (solution line 2)",
      ],
      [
        "try:\n    assert triple(2) > 5, 'too small'\nexcept KeyError:\n    pass",
        "check 1 of 1 failed (tests line 1): \"try:\\n    assert triple(2) > 5, 'too small'\\nexcept KeyError:\\n    pass\" " +
          "raised AssertionError: too small",
      ],
      [
        "assert triple(2) in [6, 9], 'six or nine'",
        "check 1 of 1 failed (tests line 1): \"assert triple(2) in [6, 9], 'six or nine'\" raised " +
          "AssertionError: six or nine; left 4, in right [6, 9]",
      ],
      [
        `assert triple(1) == ${JSON.stringify("x".repeat(300))}`,
        /^check 1 of 1 failed \(tests line 1\): "assert triple\(1\) == \\"x+\.\.\." raised AssertionError; got 2, expected 'x+\.\.\.$/,
      ],
      [
        // The exception's type and message are cut too.
        `Long = type('${"T".repeat(300)}', (Exception,), {})\ndef boom():\n    raise Long('${"m".repeat(300)}')\nboom()`,
        /^check 1 of 1 failed \(tests line 4\): "boom\(\)" raised T{117}\.\.\.: m{117}\.\.\.$/,
      ],
    ];
    const { lines, summary } = await execute(
      treeWithScreens((screens) => {
        for (const [tests] of cases) {
          const exercise = { ...screens[1]!.exercise, solution: double, tests };
          screens.push({ ...screens[1]!, exercise });
        }
      }),
    );
    // The fixture's 8, and for each copy its example (executed) and its exercise (failed).
    expect(summary).toEqual({ executed: 8 + cases.length, notExecuted: 1, failed: cases.length });
    expect(lines).toHaveLength(cases.length);
    cases.forEach(([, message], index) => {
      const prefix = `error X4 ${at(`/${4 + index}/exercise/solution`)}: `;
      const line = lines.find((found) => found.startsWith(prefix));
      const text = line?.slice(prefix.length);
      if (typeof message === "string") expect(text).toBe(message);
      else expect(text).toMatch(message);
      expect(text?.length).toBeLessThan(420);
    });
  });

  it("X5: a starter that does not compile; X6: tests that pass against the starter", async () => {
    const { lines } = await execute(
      treeWithScreens((screens) => {
        screens[1]!.exercise!.starter = "def triple(n):\n    return (";
        screens[2]!.exercise!.tests = "assert True";
      }),
    );
    expect(lines).toEqual([
      expect.stringMatching(
        /^error X5 .* \/1\/exercise\/starter: does not compile: .* \(line \d+\)$/,
      ),
      `warning X6 ${at("/2/exercise/tests")}: the tests pass against the starter code, so they do not check the exercise`,
    ]);
  });

  it("X5: an indentation or tab error in a starter is a compile error too, also when it is only compiled", async () => {
    const { lines } = await execute(
      treeWithScreens((screens) => {
        screens[1]!.exercise!.starter = "def triple(n):\nreturn n";
        screens[2]!.exercise!.starter = "def f():\n\tx = 1\n        return x";
        screens[2]!.exercise!.runtime = "torch";
      }),
    );
    expect(lines).toEqual([
      expect.stringMatching(
        /^error X5 .* \/1\/exercise\/starter: does not compile: .* \(line 2\)$/,
      ),
      expect.stringMatching(
        /^error X5 .* \/2\/exercise\/starter: does not compile: .* \(line 3\)$/,
      ),
    ]);
  });

  it("X8 and X7 for screen code: a missing module names the part; a solution that never ends is stopped", async () => {
    const { lines } = await execute(
      treeWithScreens((screens) => {
        screens[1]!.example!.code = "import torch\nprint(8)";
        screens[1]!.exercise!.tests = "import jax\n" + screens[1]!.exercise!.tests!;
        screens[2]!.exercise!.solution = "while True:\n    pass";
      }),
    );
    const marked =
      'Check the name first. Only code that needs a package which cannot be installed in Pyodide (torch, jax) is marked instead of run: an example with "runnable": false, an exercise with "runtime": "torch"';
    expect(lines).toEqual([
      `error X7 ${at("/2/exercise/solution")}: ran longer than 5 seconds and was stopped`,
      `error X8 ${at("/1/example/code")}: cannot import "torch". ${marked}`,
      `error X8 ${at("/1/exercise/solution")}: cannot import "jax". ${marked} (in tests)`,
    ]);
  });

  it("an exercise is counted once, whether its solution, its starter or both fail", async () => {
    const both = await execute(
      treeWithScreens((screens) => {
        screens[1]!.exercise!.solution = "result = undefined_name";
        screens[1]!.exercise!.starter = "def triple(n):\n    return (";
      }),
    );
    expect(both.lines).toHaveLength(2);
    expect(both.summary).toEqual({ executed: 7, notExecuted: 1, failed: 1 });
    const starterOnly = await execute(
      treeWithScreens(
        (screens) => void (screens[1]!.exercise!.starter = "def triple(n):\n    return ("),
      ),
    );
    expect(starterOnly.lines).toHaveLength(1);
    expect(starterOnly.summary).toEqual({ executed: 7, notExecuted: 1, failed: 1 });
  });

  it("a starter that never ends does not hang the run or count as a failure", async () => {
    const { lines } = await execute(
      treeWithScreens((screens) => void (screens[1]!.exercise!.starter = "while True:\n    pass")),
    );
    expect(lines).toEqual([]);
  });

  it("a torch exercise is syntax-checked and counted as not executed", async () => {
    const { lines, summary } = await execute(
      treeWithScreens((screens) => {
        screens[1]!.exercise!.runtime = "torch";
        screens[1]!.exercise!.solution =
          "import torch\ndef triple(n):\n    return torch.tensor(n) * 3";
      }),
    );
    expect(lines).toEqual([]);
    expect(summary).toEqual({ executed: 7, notExecuted: 2, failed: 0 });
  });

  it("an exercise without tests runs its solution only and is not counted as verified", async () => {
    const { lines, summary } = await execute(
      treeWithScreens((screens) => void delete screens[1]!.exercise!.tests),
    );
    expect(lines).toEqual([]);
    expect(summary).toEqual({ executed: 7, notExecuted: 2, failed: 0 });
  });

  it("X9 applies to examples, solutions, starters and tests", async () => {
    const { lines } = await execute(
      treeWithScreens((screens) => {
        screens[1]!.example!.code = "import js";
        screens[1]!.exercise!.tests = "import pyodide\nassert triple(2) == 6";
        screens[2]!.exercise!.starter = "from js import fetch";
      }),
    );
    expect(lines).toEqual([
      `error X9 ${at("/1/example/code")}: imports "js", which reaches the host environment; content code must not`,
      `error X9 ${at("/1/exercise/solution")}: imports "pyodide", which reaches the host environment; content code must not (in tests)`,
      `error X9 ${at("/2/exercise/starter")}: imports "js", which reaches the host environment; content code must not (in starter)`,
    ]);
  });
});

type Landing = { starter: string; solution: string; tests: string };

/** A copy of the fixture tree with its landing exercise, whose English file a test can change. */
function withLanding(change?: (landing: Landing) => void): string {
  const root = tree();
  cpSync(path.join(repo, "tests/fixtures/content/landing"), path.join(root, "landing"), {
    recursive: true,
  });
  const file = path.join(root, "landing", "exercise.en.json");
  const landing = JSON.parse(readFileSync(file, "utf8")) as Landing;
  change?.(landing);
  writeFileSync(file, JSON.stringify(landing));
  return root;
}

describe("the landing exercise (plan item LD1)", () => {
  const at = (field: string) => `landing/exercise.en.json /${field}`;
  /** Runs the landing exercise alone: the course is dropped from the tree, so each case is short. */
  async function executeLanding(change?: (landing: Landing) => void) {
    const { tree: loaded } = discover(withLanding(change), schemas);
    const findings = await executionRules({ ...loaded, courses: [] }, [], pool, {
      complete: true,
    });
    const brief = (f: Finding) =>
      `${f.level} ${f.rule} ${f.file}${f.at ? ` ${f.at}` : ""}: ${f.message}`;
    return {
      lines: findings.findings.map(brief).sort(),
      courses: findings.findings.map((f) => f.course),
      summary: findings.summary,
    };
  }

  it("runs like a lesson's exercise: its solution passes its tests, which fail against its starter", async () => {
    // Translations carry the same code (S2), so the exercise is run once.
    expect(await executeLanding()).toEqual({
      lines: [],
      courses: [],
      summary: { executed: 1, notExecuted: 0, failed: 0 },
    });
  });

  it("the command runs it with the course: 9 executed, 4 tests checked by X10", async () => {
    const result = await run(["--root", withLanding()]);
    expect(result.exitCode, result.output).toBe(0);
    expect(result.output).toContain("Top-level asserts (X10): 4 exercise tests checked.");
    expect(result.output).toContain("Code execution: 9 executed");
  });

  it("X4: a solution that fails the tests, reported against the landing file with no course", async () => {
    const wrong = await executeLanding((landing) => {
      landing.solution = "def evens(numbers):\n    return numbers";
    });
    expect(wrong.lines).toEqual([
      `error X4 ${at("solution")}: check 1 of 2 failed (tests line 1): "assert evens([1, 2, 3, 4]) == [2, 4], 'evens([1, 2, 3, 4]) should be [2, 4]'" raised AssertionError: evens([1, 2, 3, 4]) should be [2, 4]; got [1, 2, 3, 4], expected [2, 4]`,
    ]);
    expect(wrong.courses).toEqual([null]);
    expect(wrong.summary).toEqual({ executed: 0, notExecuted: 0, failed: 1 });
  });

  it("X5: a starter that does not compile", async () => {
    const { lines } = await executeLanding((landing) => {
      landing.starter = "def evens(numbers:\n    ...";
    });
    expect(lines).toEqual([
      `error X5 ${at("starter")}: does not compile: '(' was never closed (<starter>, line 1) (line 1)`,
    ]);
  });

  it("X6: tests that pass against the starter", async () => {
    const { lines } = await executeLanding((landing) => {
      landing.starter = landing.solution;
    });
    expect(lines).toEqual([
      `warning X6 ${at("tests")}: the tests pass against the starter code, so they do not check the exercise`,
    ]);
  });

  it("X9: tests that import the host environment", async () => {
    const { lines } = await executeLanding((landing) => {
      landing.tests = `import js\n${landing.tests}`;
    });
    expect(lines).toEqual([
      `error X9 ${at("solution")}: imports "js", which reaches the host environment; content code must not (in tests)`,
    ]);
  });

  it("X10 with Python: a nested assert in the landing tests fails the run", async () => {
    const root = withLanding((landing) => {
      landing.tests = "if True:\n    assert evens([]) == []";
    });
    const result = await run(["--root", root, "--no-exec"]);
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain(
      'ERROR   · X10 · landing/exercise.en.json · /tests · the landing exercise, tests line 2: an assert inside "if" at line 1.',
    );
  });
});

describe("pieces", () => {
  it("loadNotExecuted: a missing file is an empty list; a malformed one is a clear error", () => {
    const root = tree();
    expect(loadNotExecuted(root)).toEqual([]);
    const file = path.join(root, "schemas", "not-executed.json");
    writeFileSync(file, '{"snippets":[{"course":"w01-x","sha256":"abc","reason":"r"}]}');
    expect(() => loadNotExecuted(root)).toThrow(
      /must contain "snippets": entries with course, sha256 and a reason/,
    );
    writeFileSync(file, "{");
    expect(() => loadNotExecuted(root)).toThrow(/cannot load .*not-executed\.json/);
    writeFileSync(file, '{"snippets":[],"snippets":[]}');
    expect(() => loadNotExecuted(root)).toThrow(/repeats the key "\/snippets"/);
  });
});

describe("the command with execution on", () => {
  it("reports what was executed and exits 0 for the valid fixture", async () => {
    const result = await run(["--root", tree()]);
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain(
      "Code execution: 8 executed · 1 not executed (needs runner, or marked not runnable) · 0 failed",
    );
  });

  it("X10 runs under --no-exec: a nested assert fails the run; invalid tests are their own error", async () => {
    const root = treeWithScreens((screens) => {
      screens[1]!.exercise!.tests = "for n in (2, 0):\n    assert triple(n) == n * 3";
      screens[2]!.exercise!.tests = "assert result == (";
    });
    const result = await run(["--root", root, "--no-exec"]);
    expect(result.exitCode).toBe(1);
    const at = `ERROR   · X10 · ${screensFile}`;
    expect(result.output).toContain(
      `${at} · /1/exercise/tests · lesson 2, tests line 2: an assert inside "for" at line 1. Inside a block an assert is not a check of its own`,
    );
    expect(result.output).toContain(
      `${at} · /2/exercise/tests · lesson 3: the tests could not be parsed (SyntaxError: '(' was never closed, tests line 1)`,
    );
    expect(result.output).toContain("Top-level asserts (X10): 2 exercise tests checked.");
    expect(result.output).toContain("Code execution: skipped (--no-exec). No code was verified.");
  });

  it("X10: a text that kills Python names its lesson, and the other lessons are still checked", async () => {
    const root = treeWithScreens((screens) => {
      screens[1]!.exercise!.tests = "assert " + "1 + ".repeat(24_000) + "1";
      screens[2]!.exercise!.tests = "if result:\n    assert result == 'ok'";
    });
    const result = await run(["--root", root, "--no-exec"]);
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain(
      `ERROR   · X10 · ${screensFile} · /1/exercise/tests · lesson 2: the tests could not be parsed (Python stopped: Maximum call stack size exceeded), so no check can be counted`,
    );
    expect(result.output).toContain(
      `/2/exercise/tests · lesson 3, tests line 2: an assert inside "if"`,
    );
    expect(result.output).toContain("Top-level asserts (X10): 2 exercise tests checked.");
  });

  it.each([false, true])(
    "X10: Python that cannot load is an error and a full report, not a crash (execution %s)",
    async (exec) => {
      const parse = (texts: readonly string[]) =>
        parseTestsWithPython(texts, { indexURL: path.join(tmpdir(), "no-pyodide-here") + "/" });
      const result = await run(["--root", tree(), ...(exec ? [] : ["--no-exec"])], parse);
      expect(result.exitCode).toBe(1);
      expect(result.output).toMatch(
        /ERROR {3}· X10 · - · the tests could not be parsed with Python, so rule X10 \(top-level asserts\) did not run: Python could not start: \S/,
      );
      expect(result.output).toContain(
        "Top-level asserts (X10): not checked; Python could not start (see the X10 error).",
      );
      expect(result.output).toContain(
        exec ? "Code execution: 8 executed" : "Code execution: skipped",
      );
      expect(result.output).toMatch(/1 error · .*\nFAILED: fix the errors above\.$/);
    },
  );

  it("X10 runs with execution too: a nested assert fails the run though the tests pass", async () => {
    const root = treeWithScreens((screens) => {
      screens[1]!.exercise!.tests = "try:\n    assert triple(2) == 6\nexcept TypeError:\n    pass";
    });
    const result = await run(["--root", root]);
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain(
      `ERROR   · X10 · ${screensFile} · /1/exercise/tests · lesson 2, tests line 2: an assert inside "try" at line 1.`,
    );
    expect(result.output).toContain("Top-level asserts (X10): 2 exercise tests checked.");
    expect(result.output).toContain("Code execution: 8 executed");
  });

  it("exits 1 when a snippet prints something else, and --json carries the counts", async () => {
    const result = await run(["--root", tree({ 6: { code: "print(5)", answer: "6" } }), "--json"]);
    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.output)).toMatchObject({
      ok: false,
      execution: { status: "ran", executed: 7, notExecuted: 1, failed: 1 },
    });
  });
});
