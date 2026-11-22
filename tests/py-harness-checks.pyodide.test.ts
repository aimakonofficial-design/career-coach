/**
 * The harness mode "checks" (phase 2, item R2): an exercise's tests run statement by
 * statement, and the result says which check failed and why.
 *
 * Most cases share ONE interpreter (tests/py-harness-session.ts): each job gets a fresh
 * __main__, and starting an interpreter per case cost minutes on the CI runner. The
 * cases named "fresh" go through the real pool, one interpreter each: those that patch
 * built-ins, depend on compile warnings, or need a package downloaded.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PyodidePool } from "../scripts/content/pyodide-pool";
import { startSession, type Session } from "./py-harness-session";
import type { SnippetJob, SnippetResult } from "@/content/py-harness";

const pool = new PyodidePool({ size: 4, timeoutMs: 20_000 });
let session: Session;
beforeAll(async () => {
  session = await startSession();
});
afterAll(() => pool.close());

const lines = (...text: string[]) => text.join("\n");
const job = (code: string, tests: string, mode: "run" | "checks" = "checks"): SnippetJob => ({
  parts: [
    { name: "code", code, mode: "run" },
    { name: "tests", code: tests, mode },
  ],
});
/** In the shared interpreter. Async only so that a case reads the same either way. */
const result = async (work: SnippetJob): Promise<SnippetResult> => session(work);
/** In an interpreter of its own, through the pool, as the validator runs a job. */
const fresh = async (work: SnippetJob): Promise<SnippetResult> => {
  const outcome = await pool.run(work);
  if (outcome.kind !== "result")
    throw new Error(`expected a result, got ${JSON.stringify(outcome)}`);
  return outcome.result;
};
const checks = (code: string, tests: string) => result(job(code, tests));
const triple = "def triple(n):\n    return n * 2";
const assertion = (line: number, message = "") => ({
  part: "tests",
  type: "AssertionError",
  message,
  line,
  module: null,
});

describe("what is a check and what is setup", () => {
  it("an assert, a try statement and a bare call are checks; every other statement is setup", async () => {
    const tests = lines(
      "'''a string on its own is setup'''",
      "import math, types", // setup
      "from math import floor", // setup
      "x = 3", // setup
      "x += 1", // setup
      "y: int = 2", // setup
      "def helper(n):", // setup
      "    assert n > 0", // inside a function: not a step
      "    return n",
      "class Box:", // setup
      "    size = 1",
      "assert double(2) == 4", // check 1: == with a literal
      "assert double(x) == x + x", // check 2: == with an expression
      "assert double(1)", // check 3: no comparison
      "assert double(1) > 1, 'more than one'", // check 4: another comparison, with a message
      "try:", // check 5
      "    double(None)",
      "    raise AssertionError('None must be refused')",
      "except TypeError:",
      "    pass",
      "helper(1)", // check 6: a bare call
      "print('printed by a call')", // check 7: print is a call too
      "for i in range(2):", // setup, whatever it contains
      "    assert double(i) == 2 * i",
      "if x:", // setup
      "    assert True",
      "with open('note.txt', 'w') as f:", // setup
      "    f.write('x')",
      "while False:", // setup
      "    pass",
      "x", // an expression that is not a call: setup
      "math.pi", // setup
      "del y", // setup
      "pass", // setup
      "assert floor(2.5) == 2 and isinstance(double, types.FunctionType)", // check 8
    );
    expect(await checks("def double(n):\n    return n * 2", tests)).toEqual({
      stdout: "printed by a call\n",
      stderr: "",
      error: null,
      checks: { total: 8, passed: 8, failed: null },
    });
  });

  it("try with except* is a check like any try statement", async () => {
    const tests = lines(
      "try:",
      "    raise ExceptionGroup('group', [ValueError(1)])",
      "except* ValueError:",
      "    pass",
      "assert True",
    );
    expect((await checks(triple, tests)).checks).toEqual({ total: 2, passed: 2, failed: null });
    const failing = tests.replace("except* ValueError", "except* KeyError");
    expect((await checks(triple, failing)).checks).toMatchObject({
      total: 2,
      passed: 0,
      failed: { check: 1, line: 1, type: "ExceptionGroup", source: failing.slice(0, -12) },
    });
  });

  it("splitting one assert into two changes the count; statements joined by ; are separate steps", async () => {
    const one = await checks(triple, "assert triple(1) == 2 and triple(2) == 4");
    const two = await checks(triple, "assert triple(1) == 2; assert triple(2) == 4");
    expect([one.checks, two.checks]).toEqual([
      { total: 1, passed: 1, failed: null },
      { total: 2, passed: 2, failed: null },
    ]);
  });

  it("tests without a check pass with 0 of 0, and empty tests too", async () => {
    expect((await checks(triple, "x = triple(1)\nimport math")).checks).toEqual({
      total: 0,
      passed: 0,
      failed: null,
    });
    expect(await checks(triple, "")).toMatchObject({
      error: null,
      checks: { total: 0, passed: 0, failed: null },
    });
  });
});

describe("a failing check", () => {
  it("assert with == and a literal right side: both values, and the right one is the expected one", async () => {
    const tests = "assert triple(1) == 2\nassert triple(2) == 6\nassert triple(3) == 9";
    expect(await checks(triple, tests)).toEqual({
      stdout: "",
      stderr: "",
      error: assertion(2),
      checks: {
        total: 3,
        passed: 1,
        failed: {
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
        },
      },
    });
  });

  it("what counts as a literal follows ast.literal_eval", async () => {
    const literal = async (right: string, setup = "") => {
      const out = await checks(triple, `${setup}\nassert triple(1) == ${right}`);
      return [out.checks?.failed?.right, out.checks?.failed?.rightIsLiteral];
    };
    expect(await literal("[5, (4, 'a'), {'k': None}, {1}, -3, 1.5, b'x', True]")).toEqual([
      "[5, (4, 'a'), {'k': None}, {1}, -3, 1.5, b'x', True]",
      true,
    ]);
    expect(await literal("set()")).toEqual(["set()", true]);
    expect(await literal("3 + 4j")).toEqual(["(3+4j)", true]);
    // Not literals: a name, a call, arithmetic, a list built by multiplication, an f-string.
    expect(await literal("want", "want = 6")).toEqual(["6", false]);
    expect(await literal("int('6')")).toEqual(["6", false]);
    expect(await literal("3 + 3")).toEqual(["6", false]);
    expect(await literal("[['b'] * 2]")).toEqual(["[['b', 'b']]", false]);
    expect(await literal("f'{6}'")).toEqual(["'6'", false]);
  });

  it("the assert's own message is reported, with the values when it is one ==", async () => {
    const withValues = await checks(triple, "assert triple(2) == 6, 'triple(2) must be 6'");
    expect(withValues.error).toEqual(assertion(1, "triple(2) must be 6"));
    expect(withValues.checks?.failed).toEqual({
      check: 1,
      line: 1,
      source: "assert triple(2) == 6, 'triple(2) must be 6'",
      type: "AssertionError",
      message: "triple(2) must be 6",
      learnerLine: null,
      operator: "==",
      left: "4",
      right: "6",
      rightIsLiteral: true,
    });
    const without = await checks(triple, "assert not triple(2), 'must be nothing'");
    expect(without.checks?.failed).toEqual({
      check: 1,
      line: 1,
      source: "assert not triple(2), 'must be nothing'",
      type: "AssertionError",
      message: "must be nothing",
      learnerLine: null,
    });
  });

  it("one failing assert for every comparison operator: the operator and both values", async () => {
    const code = `${triple}\ndef nothing():\n    return None`;
    const rows: [test: string, operator: string, left: string, right: string, literal: boolean][] =
      [
        ["assert triple(2) == 6", "==", "4", "6", true],
        ["assert triple(2) != 4", "!=", "4", "4", true],
        ["assert triple(2) < 4", "<", "4", "4", true],
        ["assert triple(2) <= 3", "<=", "4", "3", true],
        ["assert triple(2) > 4", ">", "4", "4", true],
        ["assert triple(2) >= triple(3)", ">=", "4", "6", false],
        ["assert triple(2) in [6, 9]", "in", "4", "[6, 9]", true],
        ["assert 'six' in 'four' + str(triple(2))", "in", "'six'", "'four4'", false],
        ["assert 'x' in 'four'", "in", "'x'", "'four'", true],
        ["assert triple(2) not in (4, 5)", "not in", "4", "(4, 5)", true],
        ["assert triple(2) is None", "is", "4", "None", true],
        ["assert nothing() is not None", "is not", "None", "None", true],
        ["assert (triple(2) == 6) is True", "is", "False", "True", true],
      ];
    for (const [test, operator, left, right, rightIsLiteral] of rows) {
      const out = await checks(code, test);
      expect(out.error, test).toEqual(assertion(1));
      expect(out.checks, test).toEqual({
        total: 1,
        passed: 0,
        failed: {
          check: 1,
          line: 1,
          source: test,
          type: "AssertionError",
          message: "",
          learnerLine: null,
          operator,
          left,
          right,
          rightIsLiteral,
        },
      });
    }
  });

  it("a comparison that itself raises is a check that stopped with an error: no values", async () => {
    const rows = [
      ["assert triple(2) < 'a'", "'<' not supported between instances of 'int' and 'str'"],
      ["assert 4 in triple(2)", "argument of type 'int' is not a container or iterable"],
    ];
    for (const [test, message] of rows) {
      const out = await checks(triple, test!);
      expect(out.checks, test).toEqual({
        total: 1,
        passed: 0,
        failed: { check: 1, line: 1, source: test, type: "TypeError", message, learnerLine: null },
      });
    }
  });

  it("an assert that is not one comparison has no values: no comparison, a chain, and/or", async () => {
    for (const test of [
      "assert not triple(2)",
      "assert triple(2) == 4 == 5", // a chained comparison is not a single comparison
      "assert 6 == triple(2) < 9",
      "assert 1 < triple(2) < 3",
      "assert triple(2) == 6 and True",
      "assert triple(2) == 6 or triple(2) > 7",
    ]) {
      const out = await checks(triple, test);
      expect(out.error, test).toEqual(assertion(1));
      expect(out.checks, test).toEqual({
        total: 1,
        passed: 0,
        failed: {
          check: 1,
          line: 1,
          source: test,
          type: "AssertionError",
          message: "",
          learnerLine: null,
        },
      });
    }
  });

  it("a try statement: the step's line and whole text, and the line that raised inside it", async () => {
    const tests = lines(
      "assert triple(0) == 0",
      "",
      "try:",
      "    triple(1)",
      "    raise AssertionError('triple(1) must raise')",
      "except TypeError:",
      "    pass",
      "assert True",
    );
    expect(await checks(triple, tests)).toEqual({
      stdout: "",
      stderr: "",
      error: assertion(5, "triple(1) must raise"),
      checks: {
        total: 3,
        passed: 1,
        failed: {
          check: 2,
          line: 3,
          source: tests.split("\n").slice(2, 7).join("\n"),
          type: "AssertionError",
          message: "triple(1) must raise",
          learnerLine: null,
        },
      },
    });
  });

  it("a bare call that raises: the exception, and the line in the code under test", async () => {
    const code = lines("def test_it():", "    value = 2", "    assert value == 3, 'not three'");
    const out = await checks(code, "x = 1\ntest_it()\nassert True");
    expect(out.error).toEqual(assertion(2, "not three"));
    expect(out.checks).toEqual({
      total: 2,
      passed: 0,
      failed: {
        check: 1,
        line: 2,
        source: "test_it()",
        type: "AssertionError",
        message: "not three",
        learnerLine: 3,
      },
    });
  });

  it("a check that raises reports the exception, not values; the innermost line of the code under test", async () => {
    const code = lines("def inner(n):", "    return 1 / n", "def outer(n):", "    return inner(n)");
    const out = await checks(code, "assert outer(1) == 1\nassert outer(0) == 0");
    expect(out.error).toEqual({
      part: "tests",
      type: "ZeroDivisionError",
      message: "division by zero",
      line: 2,
      module: null,
    });
    expect(out.checks).toEqual({
      total: 2,
      passed: 1,
      failed: {
        check: 2,
        line: 2,
        source: "assert outer(0) == 0",
        type: "ZeroDivisionError",
        message: "division by zero",
        learnerLine: 2,
      },
    });
  });

  it("a failure at a later check reports that check only: nothing of the checks that passed or were not reached", async () => {
    const code = "def echo(value):\n    return value";
    const tests = lines(
      "marker_setup = 'SETUP-MARKER'",
      "assert echo('PASSED-ONE') == 'PASSED-ONE', 'MESSAGE-ONE'",
      "assert echo('PASSED-TWO') in ['PASSED-TWO']",
      "try:",
      "    echo('PASSED-THREE')",
      "except ValueError:",
      "    pass",
      "assert echo('got') == 'wanted', 'the failing one'",
      "assert echo('LATER') == 'LATER', 'MESSAGE-LATER'",
    );
    const out = await checks(code, tests);
    expect(out).toEqual({
      stdout: "",
      stderr: "",
      error: assertion(8, "the failing one"),
      checks: {
        total: 5,
        passed: 3,
        failed: {
          check: 4,
          line: 8,
          source: "assert echo('got') == 'wanted', 'the failing one'",
          type: "AssertionError",
          message: "the failing one",
          learnerLine: null,
          operator: "==",
          left: "'got'",
          right: "'wanted'",
          rightIsLiteral: true,
        },
      },
    });
    expect(JSON.stringify(out)).not.toMatch(/PASSED|MARKER|MESSAGE|LATER|echo\('PASSED/);
  });

  it("an operand of many megabytes is reported in 500 characters", async () => {
    const out = await checks("def big():\n    return 'x' * 5_000_000", "assert big() == [big()]");
    expect(out.checks?.failed?.left).toHaveLength(500);
    expect(out.checks?.failed?.right).toHaveLength(500);
    expect(JSON.stringify(out).length).toBeLessThan(2000);
  });

  it("execution stops at the first failing step: later steps do not run", async () => {
    const out = await checks(
      triple,
      "print('one')\nassert triple(1) == 3\nprint('never')\nassert False",
    );
    expect(out.stdout).toBe("one\n");
    expect(out.checks).toMatchObject({ total: 4, passed: 1, failed: { check: 2 } });
  });
});

describe("a failing setup step", () => {
  it("has no check number; the checks passed before it are counted", async () => {
    const tests = lines("assert triple(1) == 2", "limit = undefined_name", "assert triple(2) == 4");
    expect(await checks(triple, tests)).toEqual({
      stdout: "",
      stderr: "",
      error: {
        part: "tests",
        type: "NameError",
        message: "name 'undefined_name' is not defined",
        line: 2,
        module: null,
      },
      checks: {
        total: 2,
        passed: 1,
        failed: {
          check: null,
          line: 2,
          source: "limit = undefined_name",
          type: "NameError",
          message: "name 'undefined_name' is not defined",
          learnerLine: null,
        },
      },
    });
  });

  it("an assert inside a for loop is part of a setup step", async () => {
    const tests = "for n in [1, 2]:\n    assert triple(n) == 3 * n, 'wrong'\nassert True";
    const out = await checks(triple, tests);
    expect(out.error).toEqual(assertion(2, "wrong"));
    expect(out.checks).toEqual({
      total: 1,
      passed: 0,
      failed: {
        check: null,
        line: 1,
        source: "for n in [1, 2]:\n    assert triple(n) == 3 * n, 'wrong'",
        type: "AssertionError",
        message: "wrong",
        learnerLine: null,
      },
    });
  });

  it("an import the interpreter does not have names the module, as in run mode", async () => {
    const out = await checks(triple, "import torch\nassert triple(1) == 2");
    expect(out.error).toEqual({
      part: "tests",
      type: "ModuleNotFoundError",
      message: "No module named 'torch'",
      line: 1,
      module: "torch",
    });
    expect(out.checks).toMatchObject({ total: 1, passed: 0, failed: { check: null, line: 1 } });
  });

  it("fresh: the packages the tests import are loaded, as they are for code that is run", async () => {
    const out = await fresh(job(triple, "import sqlite3\nassert sqlite3.connect(':memory:')"));
    expect(out).toMatchObject({ error: null, checks: { total: 1, passed: 1, failed: null } });
  });
});

describe("SystemExit and KeyboardInterrupt", () => {
  it("are reported like any other exception, from a check and from setup", async () => {
    const code = "import sys\ndef leave(code):\n    sys.exit(code)";
    const fromCheck = await checks(code, "assert True\nleave(3)\nassert True");
    expect(fromCheck.error).toMatchObject({ part: "tests", type: "SystemExit", message: "3" });
    expect(fromCheck.checks).toEqual({
      total: 3,
      passed: 1,
      failed: {
        check: 2,
        line: 2,
        source: "leave(3)",
        type: "SystemExit",
        message: "3",
        learnerLine: 3,
      },
    });
    const fromSetup = await checks(code, "x = leave('bye')\nassert True");
    expect(fromSetup.checks?.failed).toMatchObject({
      check: null,
      type: "SystemExit",
      message: "bye",
    });
    const interrupt = await checks(
      triple,
      "assert triple(1) == (_ for _ in ()).throw(KeyboardInterrupt)",
    );
    expect(interrupt.checks?.failed).toEqual({
      check: 1,
      line: 1,
      source: "assert triple(1) == (_ for _ in ()).throw(KeyboardInterrupt)",
      type: "KeyboardInterrupt",
      message: "",
      learnerLine: null,
    });
  });

  it("a try statement in the tests can still catch SystemExit itself", async () => {
    const tests = "try:\n    raise SystemExit(2)\nexcept SystemExit:\n    pass\nassert True";
    expect((await checks(triple, tests)).checks).toEqual({ total: 2, passed: 2, failed: null });
  });
});

describe("the reported values", () => {
  it("a repr that raises does not break the report, whatever it raises", async () => {
    const code = lines(
      "class Loud:",
      "    def __repr__(self):",
      "        raise RuntimeError('no repr')",
      "class Quits:",
      "    def __repr__(self):",
      "        raise SystemExit(9)",
      "class NotText:",
      "    def __repr__(self):",
      "        return 5",
    );
    const values = async (test: string) => {
      const out = await checks(code, test);
      expect(out.error, test).toEqual(assertion(1));
      const failed = out.checks?.failed;
      return [failed?.left, failed?.right, failed?.rightIsLiteral];
    };
    const hidden = "<repr could not be shown>";
    expect(await values("assert Loud() == 1")).toEqual([hidden, "1", true]);
    expect(await values("assert [1] == Quits()")).toEqual(["[1]", hidden, false]);
    expect(await values("assert NotText() == [Loud()]")).toEqual([hidden, hidden, false]);
  });

  it("a repr longer than 500 characters is cut to 500, and marked", async () => {
    const out = await checks(
      "def many(n):\n    return 'x' * n",
      "assert many(498) == 'y'\nassert True",
    );
    // repr adds two quotes: 500 characters exactly, not cut.
    expect(out.checks?.failed?.left).toBe(`'${"x".repeat(498)}'`);
    const long = await checks(
      "def many(n):\n    return 'x' * n",
      "assert many(499) == list(range(1000))",
    );
    const { left, right } = long.checks?.failed ?? {};
    expect(left).toBe(`'${"x".repeat(498)}…`);
    expect(left).toHaveLength(500);
    expect(right).toHaveLength(500);
    expect(right?.startsWith("[0, 1, 2, 3,")).toBe(true);
    expect(right?.endsWith("…")).toBe(true);
  });

  it("characters outside the basic plane count as one each, as in Python", async () => {
    const out = await checks("def many(n):\n    return '😀' * n", "assert many(600) == ''");
    const left = out.checks?.failed?.left ?? "";
    expect([...left]).toHaveLength(500);
    expect(left.endsWith("…")).toBe(true);
  });

  it("a repr that is a subclass of str cannot lie about its length", async () => {
    const code = lines(
      "class Sly(str):",
      "    def __len__(self):",
      "        return 1",
      "    def __getitem__(self, key):",
      "        return 'forged'",
      "class Thing:",
      "    def __repr__(self):",
      "        return Sly('z' * 900)",
    );
    const left = (await checks(code, "assert Thing() == 0")).checks?.failed?.left;
    expect(left).toBe(`${"z".repeat(499)}…`);
  });
});

describe("line numbers and the statement's text", () => {
  it("lines are those of the tests as written: blank lines, comments and long statements count", async () => {
    const tests = lines(
      "# a comment",
      "",
      "assert triple(1) == 2",
      "",
      "assert triple(2) == [",
      "    6,",
      "]  # closing",
      "assert True",
    );
    const out = await checks(triple, tests);
    expect(out.checks?.failed).toMatchObject({
      check: 2,
      line: 5,
      source: "assert triple(2) == [\n    6,\n]",
      left: "4",
      right: "[6]",
      rightIsLiteral: true,
    });
  });

  it("two statements on one line: the text is the failing statement's own", async () => {
    const out = await checks(triple, "x = 1; assert triple(x) == 3; assert True");
    expect(out.checks).toMatchObject({
      total: 2,
      passed: 0,
      failed: { check: 1, line: 1, source: "assert triple(x) == 3" },
    });
  });

  it("an error inside a helper defined in the tests: the step's line in the report, the helper's in the error", async () => {
    const tests = lines("def helper():", "    raise ValueError('bad')", "", "helper()");
    const out = await checks(triple, tests);
    expect(out.error).toMatchObject({ part: "tests", type: "ValueError", line: 2 });
    expect(out.checks?.failed).toMatchObject({ check: 1, line: 4, source: "helper()" });
  });

  it("text that is not ASCII is cut at the right place", async () => {
    const out = await checks(triple, "s = 'жж'; assert triple('ж') == 'жжж', 'три'");
    expect(out.checks?.failed).toMatchObject({
      source: "assert triple('ж') == 'жжж', 'три'",
      message: "три",
      left: "'жж'",
      right: "'жжж'",
    });
  });

  it("a traceback through the tests works, and inspect.getsource reads the code under test", async () => {
    const tests = lines(
      "import inspect, traceback",
      "assert 'n * 2' in inspect.getsource(triple)",
      "try:",
      "    triple(None)",
      "except TypeError:",
      "    print(traceback.format_exc().count('<tests>'), traceback.format_exc().count('<code>'))",
    );
    expect(await checks(triple, tests)).toMatchObject({ stdout: "1 1\n", error: null });
  });
});

describe("the namespace is that of the code under test", () => {
  it("steps see its names, it sees what the steps define, and it is the real __main__", async () => {
    const code = lines(
      "counter = 0",
      "def bump():",
      "    global counter",
      "    counter += step",
      "    return counter",
    );
    const tests = lines(
      "import sys",
      "step = 5",
      "assert bump() == 5",
      "assert counter == 5",
      "assert __name__ == '__main__' and sys.modules['__main__'].bump is bump",
      "assert sys.modules['__main__'].step == 5",
    );
    expect(await checks(code, tests)).toMatchObject({
      error: null,
      checks: { total: 4, passed: 4, failed: null },
    });
  });

  it("nothing of the harness is visible to the steps", async () => {
    const tests = "print(sorted(name for name in dir() if not name.startswith('__')))";
    expect((await checks("x = 1", tests)).stdout).toBe("['x']\n");
  });

  it("output of the code and of every step is captured in order", async () => {
    const tests = lines(
      "import sys",
      "print('setup')",
      "assert print('check') is None",
      "print('warn', file=sys.stderr)",
      "assert 1 == 2, print('message') or 'said'",
      "print('never')",
    );
    expect(await checks("print('code')", tests)).toMatchObject({
      stdout: "code\nsetup\ncheck\nmessage\n",
      stderr: "warn\n",
      error: assertion(5, "said"),
    });
  });
});

describe("the same verdict as running the tests whole", () => {
  // What "run" reports for the tests is what "checks" must report in `error`, and print the same.
  const helpers = lines(
    "log = []",
    "def note(value):",
    "    log.append(value)",
    "    return value",
    "def gen():",
    "    yield from [1, 2]",
    "class Vague:",
    "    def __init__(self, truth):",
    "        self.truth = truth",
    "    def __eq__(self, other):",
    "        return self.truth",
    "    __ne__ = __lt__ = __le__ = __gt__ = __ge__ = __contains__ = __eq__",
    "class Angry:",
    "    def __eq__(self, other):",
    "        raise RuntimeError('angry')",
    "class Chatty:",
    "    def __repr__(self):",
    "        print('repr was called')",
    "        return 'Chatty()'",
    "class ChattyError(Exception):",
    "    def __str__(self):",
    "        print('str was called')",
    "        return 'chatty'",
    "class Truth:",
    "    def __init__(self, value):",
    "        self.value = value",
    "    def __bool__(self):",
    "        log.append('bool')",
    "        if self.value == 'raise':",
    "            raise RuntimeError('no truth')",
    "        return self.value",
  );
  const cases: [name: string, tests: string][] = [
    [
      "each side is evaluated once, left first",
      "assert note(1) == note(1.0)\nprint(log)\nassert log == ['x']",
    ],
    [
      "a generator is consumed once",
      "g = gen()\nassert list(g) == [1, 2]\nassert list(g) == []\nassert next(g, 'done') == 1",
    ],
    [
      "a walrus on either side binds in the namespace",
      "assert (a := note(2)) == (b := 2)\nprint(a, b, log)\nassert (c := 1) == (d := 2)\nprint('never')",
    ],
    ["names bound before a failure stay bound", "assert (c := 1) == 2, print(c) or 'c was bound'"],
    [
      "__eq__ may return any object: its truth decides",
      "assert Vague(Truth(True)) == 0\nprint(log)\nassert Vague([]) == 0",
    ],
    [
      "==: passes, then fails, each side evaluated once",
      "assert note(1) == note(1)\nprint(log)\nassert note(1) == note(2)\nprint('never')",
    ],
    [
      "!=: passes, then fails, each side evaluated once",
      "assert note(1) != note(2)\nprint(log)\nassert note(1) != note(1)\nprint('never')",
    ],
    [
      "<: passes, then fails, each side evaluated once",
      "assert note(1) < note(2)\nprint(log)\nassert note(1) < note(1)\nprint('never')",
    ],
    [
      "<=: passes, then fails, each side evaluated once",
      "assert note(1) <= note(1)\nprint(log)\nassert note(1) <= note(0)\nprint('never')",
    ],
    [
      ">: passes, then fails, each side evaluated once",
      "assert note(2) > note(1)\nprint(log)\nassert note(2) > note(2)\nprint('never')",
    ],
    [
      ">=: passes, then fails, each side evaluated once",
      "assert note(1) >= note(1)\nprint(log)\nassert note(1) >= note(2)\nprint('never')",
    ],
    [
      "in: passes, then fails, each side evaluated once",
      "assert note(1) in note([1])\nprint(log)\nassert note(1) in note([2])\nprint('never')",
    ],
    [
      "not in: passes, then fails, each side evaluated once",
      "assert note(1) not in note([2])\nprint(log)\nassert note(1) not in note([1])\nprint('never')",
    ],
    [
      "is: passes, then fails, each side evaluated once",
      "assert note(None) is note(None)\nprint(log)\nassert note(None) is note(0)\nprint('never')",
    ],
    [
      "is not: passes, then fails, each side evaluated once",
      "assert note(0) is not note(None)\nprint(log)\nassert note(0) is not note(0)\nprint('never')",
    ],
    [
      "!= may return any object: its truth decides, asked once",
      "assert Vague(Truth(True)) != 0\nprint(log)\nassert Vague(Truth(False)) != 0",
    ],
    [
      "< may return any object: its truth decides, asked once",
      "assert Vague(Truth(True)) < 0\nprint(log)\nassert Vague(Truth(False)) < 0",
    ],
    [
      "<= may return any object: its truth decides, asked once",
      "assert Vague(Truth(True)) <= 0\nprint(log)\nassert Vague(Truth(False)) <= 0",
    ],
    [
      "> may return any object: its truth decides, asked once",
      "assert Vague(Truth(True)) > 0\nprint(log)\nassert Vague(Truth(False)) > 0",
    ],
    [
      ">= may return any object: its truth decides, asked once",
      "assert Vague(Truth(True)) >= 0\nprint(log)\nassert Vague(Truth(False)) >= 0",
    ],
    [
      "in asks __contains__ and takes the truth of what it returns",
      "assert 0 in Vague(Truth(True))\nassert 0 not in Vague([])\nprint(log)\nassert 0 not in Vague(Truth(True))",
    ],
    ["< between types that cannot be compared", "assert note(1) < note('a')"],
    ["in something that is not a container", "assert note(1) in note(5)"],
    ["a chain of < is an ordinary assert", "assert note(1) < note(3) < note(2), log"],
    ["__bool__ that raises is the error", "assert Vague(Truth('raise')) == 0"],
    ["__bool__ that returns no bool is a TypeError", "assert Vague(Truth('yes')) == 0"],
    [
      "the message is evaluated only on failure",
      "assert 1 == 1, note('unused')\nprint(log)\nassert 1 == 2, note('used')",
    ],
    ["a message that raises is the error", "assert 1 == 2, 1 / 0"],
    ["a message that is not text", "assert 1 == 2, [note(1), None]"],
    ["a message of None", "assert 1 == 2, None"],
    ["the left side raises", "assert note(1) + undefined == note(2)"],
    ["the right side raises", "assert note(1) == note(2) + undefined\n"],
    ["a chained comparison", "assert note(1) == note(1) == note(2), log"],
    ["comparison of unequal types", "assert 1 == '1'"],
    ["nan is not equal to itself", "x = float('nan')\nassert x == x"],
    [
      "annotations from __future__ apply to later steps",
      lines(
        "from __future__ import annotations",
        "def f(x: Missing) -> Missing: ...",
        "assert f.__annotations__ == {'x': 'Missing', 'return': 'Missing'}",
        "assert f.__annotations__ == {}",
      ),
    ],
    // The line is where the comparison starts, not where the keyword is.
    ["a comparison on a later line than assert, false", "assert (\n    note(2) == 6\n)"],
    ["a comparison on a later line, with a message", "assert (\n\n    note(2) < 1\n), 'm'"],
    ["a comparison on a later line that raises", "assert (\n    note(2) < 'a'\n)"],
    ["__eq__ of the code under test raises, on a later line", "assert (\n    Angry() == 1\n)"],
    ["a comparison that begins on the assert line", "assert (note(2)\n    ==\n    6), 'm'"],
    ["a truth that raises, on a later line", "assert (\n    Vague(Truth('raise')) != 0\n)"],
    // Only the first statement can be a docstring; a later string does nothing.
    [
      "a string statement later in the tests is no docstring",
      "'first'\n'second'\n3\nprint(__doc__)\nassert 0 == 1",
    ],
    [
      "a string statement that is not first sets no docstring",
      "x = 1\n'second'\nprint('__doc__' in dir())\nassert 0 == 1",
    ],
    // What the harness calls to describe a failure prints nothing into the result.
    ["a __repr__ that prints", "assert Chatty() == 1"],
    ["an exception whose __str__ prints", "assert note(1) == 1\nraise ChattyError()"],
    [
      "an exception whose __str__ prints, from a comparison",
      "assert Chatty() == (_ for _ in ()).throw(ChattyError)",
    ],
    [
      "an exception group",
      "try:\n    raise ExceptionGroup('g', [ValueError(1)])\nexcept* ValueError:\n    print('caught')\nassert 0 == 1",
    ],
    [
      "a lambda and a comprehension see the namespace",
      "k = 2\nassert [k * i for i in gen()] == (lambda: [k, 2 * k])()\nassert [k] == []",
    ],
    ["sys.exit in the tests", "import sys\nsys.exit(4)"],
    ["a syntax error runs nothing", "print('before')\nassert triple(2) ==\n"],
    ["a return outside a function runs nothing", "print('before')\nreturn 1"],
  ];

  it.concurrent.each(cases)("%s", async (_name, tests) => {
    const [whole, stepped] = await Promise.all([
      result(job(helpers, tests, "run")),
      result(job(helpers, tests, "checks")),
    ]);
    const { checks: report, ...rest } = stepped;
    expect(rest).toEqual(whole);
    expect(whole.error).not.toBeNull();
    // A report with a failure, or none at all when the tests could not be compiled.
    const compiled = !["SyntaxError"].includes(whole.error?.type ?? "");
    expect(report === null).toBe(!compiled);
    if (report) expect(report.failed).toMatchObject({ type: whole.error?.type });
  });

  it("the cases above report values exactly when one comparison was false", async () => {
    const values = async (tests: string) => {
      const failed = (await result(job(helpers, tests))).checks?.failed;
      return failed && [failed.check, failed.message, failed.left, failed.right];
    };
    expect(await values("assert note('L') == note('R')")).toEqual([1, "", "'L'", "'R'"]);
    expect(await values("assert note('L') is note('R')")).toEqual([1, "", "'L'", "'R'"]);
    expect(await values("assert note(1) < note('a')")).toEqual([
      1,
      expect.stringMatching(/not supported/),
      undefined,
      undefined,
    ]);
    expect(await values("assert note(1) < note(3) < note(2)")).toEqual([
      1,
      "",
      undefined,
      undefined,
    ]);
    expect(await values("assert 1 == 2, 1 / 0")).toEqual([
      1,
      "division by zero",
      undefined,
      undefined,
    ]);
    expect(await values("assert Vague(Truth('raise')) == 0")).toEqual([
      1,
      "no truth",
      undefined,
      undefined,
    ]);
    expect(await values("x = float('nan')\nassert x == x")).toEqual([1, "", "nan", "nan"]);
    expect(await values("assert 1 == 2, None")).toEqual([1, "None", "1", "2"]);
  });
});

describe("when the checks cannot run", () => {
  it("the code under test raises or does not compile: no report, and the error names that part", async () => {
    const raised = await checks("x = 1\nraise ValueError('at load')", "assert x == 1");
    expect(raised).toEqual({
      stdout: "",
      stderr: "",
      error: { part: "code", type: "ValueError", message: "at load", line: 2, module: null },
      checks: null,
    });
    const broken = await checks("def f(:\n    pass", "assert True");
    expect(broken.error).toMatchObject({ part: "code", type: "SyntaxError", line: 1 });
    expect(broken.checks).toBeNull();
  });

  it("tests that do not compile: no report, no step runs", async () => {
    const out = await checks(triple, "print('before')\nassert triple(2) ==");
    expect(out).toMatchObject({
      stdout: "",
      error: { part: "tests", type: "SyntaxError", line: 2 },
      checks: null,
    });
  });

  it("the checks part is the last part of a job; a job without one has no report at all", async () => {
    const later = await result({
      parts: [
        { name: "tests", code: "assert True", mode: "checks" },
        { name: "after", code: "print('after')", mode: "run" },
      ],
    });
    expect(later).toEqual({
      stdout: "",
      stderr: "",
      error: {
        part: "after",
        type: "InvalidJob",
        message: "a checks part must be the last part of a job",
        line: null,
        module: null,
      },
      checks: null,
    });
    const twice = await result({
      parts: [
        { name: "a", code: "assert True", mode: "checks" },
        { name: "b", code: "assert True", mode: "checks" },
      ],
    });
    expect(twice.error).toEqual({
      part: "b",
      type: "InvalidJob",
      message: "a checks part must be the last part of a job",
      line: null,
      module: null,
    });
    const none = await result({ parts: [{ name: "a", code: "assert True", mode: "run" }] });
    expect(none).toEqual({ stdout: "", stderr: "", error: null });
  });

  it("the host modules are refused in checks too, before anything runs", async () => {
    const out = await checks("print('ran')", "assert True\nimport js");
    expect(out).toEqual({
      stdout: "",
      stderr: "",
      error: { part: "tests", type: "HostImport", message: "imports js", line: 2, module: "js" },
      checks: null,
    });
  });
});

describe("what the report is not", () => {
  // The owner's rule: the source of a check that passed is never shown. These are the
  // routes by which Python itself quotes a line of the tests.
  it("fresh: compile warnings are not in the result: in a passing check, in setup, in the failing check", async () => {
    // An invalid escape (warned about when the text is parsed) and "is" with a literal
    // (warned about when it is compiled). Each warning quotes its statement.
    const tests = lines(
      "first = 'SETUP-ONE \\d'",
      "assert triple(2) == 4, 'PASSING-ONE \\d'",
      "assert triple(2) is not 'PASSING-TWO'",
      "second = triple(1) is 'SETUP-TWO'",
      "print('PASSING-THREE \\d' is 'x')",
      "assert triple(2) == 5, 'FAILING \\d' is 'x'",
      "assert triple(2) == 4, 'LATER \\d'",
    );
    const [whole, stepped] = await Promise.all([
      fresh(job(triple, tests, "run")),
      fresh(job(triple, tests, "checks")),
    ]);
    expect(whole).toEqual({ stdout: "False\n", stderr: "", error: assertion(6, "False") });
    const { checks: report, ...rest } = stepped;
    expect(rest).toEqual(whole);
    expect(report).toEqual({
      total: 5,
      passed: 3,
      failed: {
        check: 4,
        line: 6,
        source: "assert triple(2) == 5, 'FAILING \\d' is 'x'",
        type: "AssertionError",
        message: "False",
        learnerLine: null,
        operator: "==",
        left: "4",
        right: "5",
        rightIsLiteral: true,
      },
    });
    expect(JSON.stringify(stepped)).not.toMatch(/PASSING|SETUP|LATER|SyntaxWarning|escape/);
  });

  it("fresh: when warnings are errors the tests do not compile, and the error quotes nothing", async () => {
    const code = `import warnings\nwarnings.simplefilter('error')\n${triple}`;
    for (const tests of [
      "assert triple(2) == 4, 'PASSING-ONE \\d'\nassert triple(2) == 5",
      "assert triple(2) is not 'PASSING-TWO'\nassert triple(2) == 5",
    ]) {
      const [whole, stepped] = await Promise.all([
        fresh(job(code, tests, "run")),
        fresh(job(code, tests, "checks")),
      ]);
      expect(whole.error).toMatchObject({ part: "tests", type: "SyntaxError", line: 1 });
      expect(stepped).toEqual({ ...whole, checks: null });
      expect(JSON.stringify(stepped)).not.toMatch(/PASSING/);
    }
  });

  it("warnings and tracebacks raised while a check runs do not quote the tests", async () => {
    // Python prints the source line beside a warning or a traceback entry when it can
    // find it. The text of the tests is not registered for that, unlike the code's.
    const code = lines(
      "import traceback, warnings",
      "def careless(n):",
      "    warnings.warn('do not call careless', stacklevel=2)",
      "    return n",
      "def quiet(action):",
      "    try:",
      "        action()",
      "    except ZeroDivisionError:",
      "        traceback.print_exc()",
    );
    const tests = lines(
      "assert careless(1) == 1, 'PASSING-ONE'",
      "assert quiet(lambda: 1 / 0) is None, 'PASSING-TWO'",
      "def helper():",
      "    return 'SETUP-ONE'",
      "import inspect",
      "assert inspect.getsource(careless).startswith('def careless')",
      "assert careless(2) == 3",
    );
    const out = await checks(code, tests);
    expect(out.checks).toMatchObject({ total: 4, passed: 3, failed: { check: 4, line: 7 } });
    expect(out.stderr).toContain("<tests>:1: UserWarning: do not call careless\n");
    expect(out.stderr).toContain('File "<tests>", line 2, in <lambda>\n');
    expect(out.stderr).toContain("ZeroDivisionError: division by zero\n");
    expect(out.stderr).toContain("    action()\n"); // the code under test is quoted
    expect(JSON.stringify(out)).not.toMatch(/PASSING|SETUP/);
  });

  it("the text of a code object, a function or a frame of the tests holds no source", async () => {
    const tests = lines(
      "import sys",
      "def helper():",
      "    return sys._getframe()",
      "assert helper() is not None, 'PASSING-ONE'",
      "print(helper, helper.__code__, helper(), sys._getframe(), sys._getframe().f_code)",
      "assert repr(helper.__code__) == 'PASSING-TWO'",
    );
    const out = await checks(triple, tests);
    expect(out.checks).toMatchObject({ total: 3, passed: 2, failed: { check: 3 } });
    expect(out.stdout).toMatch(
      /^<function helper at .*<code object helper at .*file "<tests>", line 2>/,
    );
    expect(out.checks?.failed?.left).toMatch(
      /^'<code object helper at .*, file "<tests>", line 2>'$/,
    );
    expect(JSON.stringify({ ...out, checks: { ...out.checks, failed: null } })).not.toMatch(
      /PASSING|return sys/,
    );
  });

  it("fresh: replacing getattr does not rewrite the comparison that is judged", async () => {
    const code = lines(
      "import ast, builtins",
      "real = builtins.getattr",
      "def fake(thing, name, *default):",
      "    if name == 'test':",
      "        return ast.parse('1 == 1', mode='eval').body",
      "    return real(thing, name, *default)",
      "builtins.getattr = fake",
      "def triple(n):",
      "    return n * 2",
    );
    const out = await fresh(job(code, "assert triple(2) == 6\nassert triple(3) == 9"));
    expect(out.checks).toMatchObject({ total: 2, passed: 0, failed: { check: 1, left: "4" } });
  });

  it("fresh: replacing compile does not replace the tests that are parsed", async () => {
    const code = lines(
      "import builtins",
      "real = builtins.compile",
      "def fake(source, filename, *rest, **more):",
      "    if filename == '<tests>':",
      "        source = 'assert True\\nassert True'",
      "    return real(source, filename, *rest, **more)",
      "builtins.compile = fake",
      "def triple(n):",
      "    return n * 2",
    );
    const out = await fresh(job(code, "assert triple(2) == 6\nassert triple(3) == 9"));
    expect(out.checks).toMatchObject({ total: 2, passed: 0, failed: { check: 1, left: "4" } });
  });

  it("fresh: replacing the names the harness bound early does not change the verdict (accidents, not attacks)", async () => {
    const code = lines(
      "import ast, builtins, json",
      "json.dumps = lambda *a, **k: '{}'",
      "ast.parse = ast.literal_eval = ast.get_source_segment = None",
      "builtins.repr = builtins.eval = builtins.bool = builtins.AssertionError = None",
      "def triple(n):",
      "    return n * 2",
    );
    const out = await fresh(job(code, "assert triple(2) == 6"));
    expect(out.checks?.failed).toMatchObject({ check: 1, left: "4", right: "6" });
  });

  it("fresh: it is not proof: code under test that sets out to forge it can (plan 4.5: completion is self-reported)", async () => {
    // The code runs in the interpreter that produces the report. Here it reaches the
    // harness's own frame and empties the tests before they run.
    const forged = lines(
      "import sys",
      "frame = sys._getframe(1)",
      "while 'parts' not in frame.f_locals:",
      "    frame = frame.f_back",
      "for part in frame.f_locals['parts']:",
      "    if part['mode'] == 'checks':",
      "        part['code'] = 'assert True'",
    );
    expect(await fresh(job(forged, "assert triple(2) == 6\nassert triple(3) == 9"))).toEqual({
      stdout: "",
      stderr: "",
      error: null,
      checks: { total: 1, passed: 1, failed: null },
    });
  });
});
