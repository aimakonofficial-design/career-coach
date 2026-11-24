/**
 * The harness mode "checks" on the real exercises of Course 1 (phase 2, item R2):
 * the same verdict as running the tests whole; what a learner who presses Run on
 * the untouched starter is told; and what some wrong answers are told. The
 * expected values were written from the content first and then confirmed by
 * running it: they are what the lesson console (plan 7.2) will be built on.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PyodidePool } from "../scripts/content/pyodide-pool";
import { startSession, type Session } from "./py-harness-session";
import type { ChecksReport, SnippetJob, SnippetResult } from "@/content/py-harness";

const file = path.resolve(
  import.meta.dirname,
  "../content/courses/w01-python-that-runs-unattended/screens.en.json",
);
type Exercise = { starter: string; solution: string; tests: string };
const screens = JSON.parse(readFileSync(file, "utf8")) as { exercise: Exercise | null }[];
/** Lesson number (1-based, as the learner sees it) to its exercise. */
const exercises = new Map<number, Exercise>();
screens.forEach((screen, index) => {
  if (screen.exercise) exercises.set(index + 1, screen.exercise);
});
const lessons = [...exercises.keys()];
const exercise = (lesson: number) => exercises.get(lesson)!;

// One interpreter for the file (tests/py-harness-session.ts); every job has a fresh
// __main__. The validator runs the same exercises through the pool, one interpreter
// per job, on every `pnpm content:validate`; one test below does so too.
const pool = new PyodidePool({ size: 2, timeoutMs: 20_000 });
let session: Session;
beforeAll(async () => {
  session = await startSession();
});
afterAll(() => pool.close());

const parts = (code: string, tests: string, mode: "run" | "checks"): SnippetJob => ({
  parts: [
    { name: "code", code, mode: "run" },
    { name: "tests", code: tests, mode },
  ],
});
async function judge(code: string, tests: string, mode: "run" | "checks" = "checks") {
  return session(parts(code, tests, mode));
}
const withoutReport = ({ stdout, stderr, error }: SnippetResult) => ({ stdout, stderr, error });
type Failed = NonNullable<ChecksReport["failed"]>;
const assertion = { type: "AssertionError", message: "", learnerLine: null };
const notIterable = { type: "TypeError", message: "'NoneType' object is not iterable" };

it("Course 1 has the nine exercises this file is written for", () => {
  expect(lessons).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

describe("checks and run give the same verdict", () => {
  it.concurrent.each(lessons)("lesson %i: the solution passes in both", async (lesson) => {
    const { solution, tests } = exercise(lesson);
    const [whole, stepped] = await Promise.all([
      judge(solution, tests, "run"),
      judge(solution, tests),
    ]);
    expect(whole.error).toBeNull();
    expect(withoutReport(stepped)).toEqual(whole);
    expect(stepped.checks?.failed).toBeNull();
    expect(stepped.checks?.passed).toBe(stepped.checks?.total);
  });

  it.concurrent.each(lessons)(
    "lesson %i: the starter fails in both, with the same error",
    async (lesson) => {
      const { starter, tests } = exercise(lesson);
      const [whole, stepped] = await Promise.all([
        judge(starter, tests, "run"),
        judge(starter, tests),
      ]);
      expect(whole.error).toMatchObject({ part: "tests" });
      expect(withoutReport(stepped)).toEqual(whole);
      expect(stepped.checks?.failed).toMatchObject({
        type: whole.error?.type,
        message: whole.error?.message,
      });
    },
  );
});

describe("in an interpreter of its own, through the pool", () => {
  it("lesson 8 gives the same results as in the shared interpreter", async () => {
    const { starter, solution, tests } = exercise(8);
    for (const code of [starter, solution]) {
      const outcome = await pool.run(parts(code, tests, "checks"));
      expect(outcome).toEqual({ kind: "result", result: await judge(code, tests) });
    }
  });
});

describe("the number of checks in each lesson", () => {
  it("is fixed here: changing the tests of a lesson changes what the console counts", async () => {
    const totals: Record<number, number | undefined> = {};
    await Promise.all(
      lessons.map(async (lesson) => {
        const { solution, tests } = exercise(lesson);
        totals[lesson] = (await judge(solution, tests)).checks?.total;
      }),
    );
    expect(totals).toEqual({ 2: 5, 3: 5, 4: 4, 5: 5, 6: 5, 7: 6, 8: 3, 9: 7, 10: 4 });
  });
});

describe("the first failure of every untouched starter (snapshot)", () => {
  const expected: Record<number, ChecksReport> = {
    2: {
      total: 5,
      passed: 0,
      failed: {
        check: 1,
        line: 1,
        source: "assert list(countdown(5)) == [5, 4, 3, 2, 1]",
        ...notIterable,
        learnerLine: null,
      },
    },
    3: {
      total: 5,
      passed: 0,
      failed: {
        check: 1,
        line: 1,
        source: "assert list(evens(countdown(10))) == [10, 8, 6, 4, 2]",
        ...notIterable,
        learnerLine: null,
      },
    },
    4: {
      total: 4,
      passed: 0,
      failed: {
        check: 1,
        line: 1,
        source: "assert list(nonempty(['  a ', '', '  ', 'b\\n'])) == ['a', 'b']",
        ...notIterable,
        learnerLine: null,
      },
    },
    5: {
      total: 5,
      passed: 0,
      failed: {
        check: 1,
        line: 1,
        source: "assert first_k_evens(3) == [2, 4, 6]",
        ...assertion,
        operator: "==",
        left: "None",
        right: "[2, 4, 6]",
        rightIsLiteral: true,
      },
    },
    6: {
      total: 5,
      passed: 0,
      failed: {
        check: 1,
        line: 3,
        source:
          "assert 'token_lists' in hints and 'min_len' in hints and 'return' in hints, 'annotate both parameters and the return type'",
        ...assertion,
        message: "annotate both parameters and the return type",
      },
    },
    7: {
      total: 6,
      passed: 1,
      failed: {
        check: 2,
        line: 4,
        source: "assert 'assert' in src1 and 'assert' in src2, 'each test needs an assert'",
        ...assertion,
        message: "each test needs an assert",
      },
    },
    8: {
      total: 3,
      passed: 0,
      failed: {
        check: null,
        line: 1,
        source: "a = build_parser().parse_args(['--db', 'x.db'])",
        type: "SystemExit",
        message: "2",
        learnerLine: null,
      },
    },
    9: {
      total: 7,
      passed: 0,
      failed: {
        check: 1,
        line: 9,
        source: "assert with_retries(lambda: 7) == 7",
        ...assertion,
        operator: "==",
        left: "None",
        right: "7",
        rightIsLiteral: true,
      },
    },
    10: {
      total: 4,
      passed: 0,
      failed: {
        check: 1,
        line: 1,
        source: "assert todo_items([(1,'a'),(2,'b'),(4,'d')], {1,2}) == [(4,'d')]",
        ...assertion,
        operator: "==",
        left: "None",
        right: "[(4, 'd')]",
        rightIsLiteral: true,
      },
    },
  };

  it.concurrent.each(lessons)("lesson %i", async (lesson) => {
    const { starter, tests } = exercise(lesson);
    const result = await judge(starter, tests);
    expect(result.checks).toEqual(expected[lesson]);
    expect(result.stdout).toBe("");
  });

  it("lesson 8's starter: argparse writes its usage to stderr before it exits", async () => {
    const { starter, tests } = exercise(8);
    const { stderr } = await judge(starter, tests);
    expect(stderr).toMatch(/^usage: .*\n.*error: unrecognized arguments: --db x\.db\n$/);
  });
});

/**
 * Wrong answers a learner could plausibly write. `checks` is what the report must
 * say: which check, of how many, and what is shown.
 */
type Wrong = { lesson: number; what: string; code: string; failed: Failed; passed: number };
const def = (...body: string[]) => body.join("\n");
const countdown = def("def countdown(n):", "    while n > 0:", "        yield n", "        n -= 1");
const evens = def(
  "def evens(numbers):",
  "    for x in numbers:",
  "        if x % 2 == 0:",
  "            yield x",
);
const evensForever = def(
  "from itertools import islice",
  "",
  "def evens_forever():",
  "    n = 2",
  "    while True:",
  "        yield n",
  "        n += 2",
  "",
);
const parser = (...args: string[]) =>
  def(
    "import argparse",
    "",
    "def build_parser():",
    "    p = argparse.ArgumentParser()",
    ...args.map((arg) => `    p.add_argument(${arg})`),
    "    return p",
  );
const generatorMessage = (name: string) => `${name} must be a generator (use yield)`;

const wrong: Wrong[] = [
  {
    lesson: 2,
    what: "counts down to 0 instead of 1 (the case plan 7.2 quotes)",
    code: def("def countdown(n):", "    while n >= 0:", "        yield n", "        n -= 1"),
    passed: 0,
    failed: {
      check: 1,
      line: 1,
      source: "assert list(countdown(5)) == [5, 4, 3, 2, 1]",
      ...assertion,
      operator: "==",
      left: "[5, 4, 3, 2, 1, 0]",
      right: "[5, 4, 3, 2, 1]",
      rightIsLiteral: true,
    },
  },
  {
    lesson: 2,
    what: "returns a list instead of yielding",
    code: "def countdown(n):\n    return list(range(n, 0, -1))",
    passed: 3,
    failed: {
      check: 4,
      line: 5,
      source: `assert isinstance(countdown(3), types.GeneratorType), '${generatorMessage("countdown")}'`,
      ...assertion,
      message: generatorMessage("countdown"),
    },
  },
  {
    lesson: 3,
    what: "keeps the odd numbers",
    code: def(
      countdown,
      "",
      "def evens(numbers):",
      "    for x in numbers:",
      "        if x % 2 == 1:",
      "            yield x",
    ),
    passed: 0,
    failed: {
      check: 1,
      line: 1,
      source: "assert list(evens(countdown(10))) == [10, 8, 6, 4, 2]",
      ...assertion,
      operator: "==",
      left: "[9, 7, 5, 3, 1]",
      right: "[10, 8, 6, 4, 2]",
      rightIsLiteral: true,
    },
  },
  {
    lesson: 3,
    what: "returns a list comprehension",
    code: def(
      countdown,
      "",
      "def evens(numbers):",
      "    return [x for x in numbers if x % 2 == 0]",
    ),
    passed: 4,
    failed: {
      check: 5,
      line: 6,
      source: `assert isinstance(evens([2]), types.GeneratorType), '${generatorMessage("evens")}'`,
      ...assertion,
      message: generatorMessage("evens"),
    },
  },
  {
    lesson: 4,
    what: "drops empty lines but does not strip",
    code: def(
      "def nonempty(lines):",
      "    for line in lines:",
      "        if line.strip():",
      "            yield line",
    ),
    passed: 0,
    failed: {
      check: 1,
      line: 1,
      source: "assert list(nonempty(['  a ', '', '  ', 'b\\n'])) == ['a', 'b']",
      ...assertion,
      operator: "==",
      left: "['  a ', 'b\\n']",
      right: "['a', 'b']",
      rightIsLiteral: true,
    },
  },
  {
    lesson: 4,
    what: "returns a list",
    code: "def nonempty(lines):\n    return [s.strip() for s in lines if s.strip()]",
    passed: 3,
    failed: {
      check: 4,
      line: 5,
      source: `assert isinstance(nonempty(['a']), types.GeneratorType), '${generatorMessage("nonempty")}'`,
      ...assertion,
      message: generatorMessage("nonempty"),
    },
  },
  {
    lesson: 5,
    what: "takes one item too many",
    code: def(
      evensForever,
      "def first_k_evens(k):",
      "    return list(islice(evens_forever(), k + 1))",
    ),
    passed: 0,
    failed: {
      check: 1,
      line: 1,
      source: "assert first_k_evens(3) == [2, 4, 6]",
      ...assertion,
      operator: "==",
      left: "[2, 4, 6, 8]",
      right: "[2, 4, 6]",
      rightIsLiteral: true,
    },
  },
  {
    lesson: 5,
    what: "right values, but a loop of its own and no islice",
    code: def(
      evensForever,
      "def first_k_evens(k):",
      "    out = []",
      "    for n in evens_forever():",
      "        if len(out) == k:",
      "            break",
      "        out.append(n)",
      "    return out",
    ),
    passed: 3,
    failed: {
      check: 4,
      line: 6,
      source: "assert 'islice' in src, 'use itertools.islice to stop the infinite generator'",
      ...assertion,
      message: "use itertools.islice to stop the infinite generator",
      // A single "in": the learner is shown the text that was searched, their own function.
      operator: "in",
      left: "'islice'",
      right:
        "'def first_k_evens(k):\\n    out = []\\n    for n in evens_forever():\\n        if len(out) == k:\\n            break\\n        out.append(n)\\n    return out'",
      rightIsLiteral: false,
    },
  },
  {
    lesson: 5,
    what: "islice inside a loop",
    code: def(
      evensForever,
      "def first_k_evens(k):",
      "    return [n for n in islice(evens_forever(), k)]",
    ),
    passed: 4,
    failed: {
      check: 5,
      line: 7,
      source:
        "assert not re.search(r'\\b(while|for)\\b', src), 'let islice do the stopping; no loop inside first_k_evens'",
      ...assertion,
      message: "let islice do the stopping; no loop inside first_k_evens",
    },
  },
  {
    lesson: 6,
    what: "annotates the parameters but not the return type",
    code: def(
      "from typing import Iterable, Iterator",
      "",
      "def drop_short(token_lists: Iterable[list[str]], min_len: int = 5):",
      "    for toks in token_lists:",
      "        if len(toks) >= min_len:",
      "            yield toks",
    ),
    passed: 0,
    failed: {
      check: 1,
      line: 3,
      source:
        "assert 'token_lists' in hints and 'min_len' in hints and 'return' in hints, 'annotate both parameters and the return type'",
      ...assertion,
      message: "annotate both parameters and the return type",
    },
  },
  {
    lesson: 6,
    what: "min_len annotated as float: an assert with no message; is, with both values",
    code: def(
      "from typing import Iterable, Iterator",
      "",
      "def drop_short(token_lists: Iterable[list[str]], min_len: float = 5) -> Iterator[list[str]]:",
      "    for toks in token_lists:",
      "        if len(toks) >= min_len:",
      "            yield toks",
    ),
    passed: 1,
    failed: {
      check: 2,
      line: 4,
      source: "assert hints['min_len'] is int",
      ...assertion,
      operator: "is",
      left: "<class 'float'>",
      right: "<class 'int'>",
      rightIsLiteral: false,
    },
  },
  {
    lesson: 6,
    what: "annotated, but > instead of >=: the right side is not a literal",
    code: def(
      "from typing import Iterable, Iterator",
      "",
      "def drop_short(token_lists: Iterable[list[str]], min_len: int = 5) -> Iterator[list[str]]:",
      "    for toks in token_lists:",
      "        if len(toks) > min_len:",
      "            yield toks",
    ),
    passed: 4,
    failed: {
      check: 5,
      line: 7,
      source: "assert list(drop_short([['a']*4, ['b']*5])) == [['b']*5]",
      ...assertion,
      operator: "==",
      left: "[]",
      right: "[['b', 'b', 'b', 'b', 'b']]",
      rightIsLiteral: false,
    },
  },
  {
    lesson: 7,
    what: "the learner's own test asserts the wrong thing (the case plan 7.2 quotes)",
    code: def(
      evens,
      "",
      "def test_evens_keeps_even_drops_odd():",
      "    assert list(evens([2, 3])) == [3]",
      "",
      "def test_evens_empty():",
      "    assert list(evens([])) == []",
    ),
    passed: 3,
    failed: {
      check: 4,
      line: 6,
      source: "test_evens_keeps_even_drops_odd()",
      ...assertion,
      learnerLine: 7,
    },
  },
  {
    lesson: 7,
    what: "a test that never calls evens",
    code: def(
      evens,
      "",
      "def test_evens_keeps_even_drops_odd():",
      "    assert list(evens([2, 3])) == [2]",
      "",
      "def test_evens_empty():",
      "    assert [] == []",
    ),
    passed: 2,
    failed: {
      check: 3,
      line: 5,
      source: "assert 'evens(' in src1 and 'evens(' in src2",
      ...assertion,
    },
  },
  {
    lesson: 7,
    what: "tests that pass but use even numbers only",
    code: def(
      evens,
      "",
      "def test_evens_keeps_even_drops_odd():",
      "    assert list(evens([2, 4])) == [2, 4]",
      "",
      "def test_evens_empty():",
      "    assert list(evens([])) == []",
    ),
    passed: 5,
    failed: {
      check: 6,
      line: 9,
      source:
        "assert any(n % 2 == 0 for n in nums) and any(n % 2 == 1 for n in nums), 'include at least one even and one odd number'",
      ...assertion,
      message: "include at least one even and one odd number",
    },
  },
  {
    lesson: 8,
    what: "--limit without type=int",
    code: parser(
      '"--db", required=True',
      '"--limit", default=10_000',
      '"--resume", action="store_true"',
    ),
    passed: 1,
    failed: {
      check: 2,
      line: 4,
      source: "assert b.limit == 5 and b.resume is True and isinstance(b.limit, int)",
      ...assertion,
    },
  },
  {
    lesson: 8,
    what: "--resume missing: the first check stops with an error",
    code: parser('"--db", required=True', '"--limit", type=int, default=10_000'),
    passed: 0,
    failed: {
      check: 1,
      line: 2,
      source: "assert a.db == 'x.db' and a.limit == 10000 and a.resume is False",
      type: "AttributeError",
      message: "'Namespace' object has no attribute 'resume'",
      learnerLine: null,
    },
  },
  {
    lesson: 8,
    what: "--resume takes a value instead of being a flag: a setup step of the tests exits",
    code: parser(
      '"--db", required=True',
      '"--limit", type=int, default=10_000',
      '"--resume", default=False',
    ),
    passed: 1,
    failed: {
      check: null,
      line: 3,
      source: "b = build_parser().parse_args(['--db', 'y', '--limit', '5', '--resume'])",
      type: "SystemExit",
      message: "2",
      learnerLine: null,
    },
  },
  {
    lesson: 8,
    what: "--db not required: the try statement is the failing check",
    code: parser(
      '"--db"',
      '"--limit", type=int, default=10_000',
      '"--resume", action="store_true"',
    ),
    passed: 2,
    failed: {
      check: 3,
      line: 5,
      source: def(
        "try:",
        "    build_parser().parse_args([])",
        "    raise AssertionError('--db must be required')",
        "except SystemExit:",
        "    pass",
      ),
      ...assertion,
      message: "--db must be required",
    },
  },
  {
    lesson: 9,
    what: "calls fn once and never retries",
    code: "def with_retries(fn, attempts=5, base=0.5):\n    return fn()",
    passed: 1,
    failed: {
      check: 2,
      line: 16,
      source: "assert with_retries(flaky) == 'ok'",
      type: "TimeoutError",
      message: "slow",
      learnerLine: 2,
    },
  },
  {
    lesson: 9,
    what: "gives up quietly after the last attempt",
    code: def(
      "def with_retries(fn, attempts=5, base=0.5):",
      "    for i in range(attempts):",
      "        try:",
      "            return fn()",
      "        except TimeoutError:",
      "            pass",
    ),
    passed: 3,
    failed: {
      check: 4,
      line: 28,
      source:
        "assert outcome(always, attempts=4) == 'TimeoutError', 'the last TimeoutError must be re-raised'",
      ...assertion,
      message: "the last TimeoutError must be re-raised",
      operator: "==",
      left: "'no error'",
      right: "'TimeoutError'",
      rightIsLiteral: true,
    },
  },
  {
    lesson: 9,
    what: "retries every exception, not only TimeoutError",
    code: def(
      "def with_retries(fn, attempts=5, base=0.5):",
      "    for i in range(attempts):",
      "        try:",
      "            return fn()",
      "        except Exception:",
      "            if i == attempts - 1:",
      "                raise",
    ),
    passed: 6,
    failed: {
      check: 7,
      line: 35,
      source: "assert len(m) == 1, 'other exceptions are not retried'",
      ...assertion,
      message: "other exceptions are not retried",
      // ValueError is re-raised after the fifth call, so check 6 passes; the count shows why.
      operator: "==",
      left: "5",
      right: "1",
      rightIsLiteral: true,
    },
  },
  {
    lesson: 9,
    what: "one try too many",
    code: def(
      "def with_retries(fn, attempts=5, base=0.5):",
      "    for i in range(attempts + 1):",
      "        try:",
      "            return fn()",
      "        except TimeoutError:",
      "            if i == attempts:",
      "                raise",
    ),
    passed: 4,
    failed: {
      check: 5,
      line: 29,
      source: "assert len(n) == 4, 'exactly attempts calls'",
      ...assertion,
      message: "exactly attempts calls",
      operator: "==",
      left: "5",
      right: "4",
      rightIsLiteral: true,
    },
  },
  {
    lesson: 9,
    what: "swallows a ValueError instead of letting it propagate",
    code: def(
      "def with_retries(fn, attempts=5, base=0.5):",
      "    for i in range(attempts):",
      "        try:",
      "            return fn()",
      "        except TimeoutError:",
      "            if i == attempts - 1:",
      "                raise",
      "        except ValueError:",
      "            return None",
    ),
    passed: 5,
    failed: {
      check: 6,
      line: 34,
      source: "assert outcome(bad) == 'ValueError', 'ValueError must propagate'",
      ...assertion,
      message: "ValueError must propagate",
      operator: "==",
      left: "'no error'",
      right: "'ValueError'",
      rightIsLiteral: true,
    },
  },
  {
    lesson: 10,
    what: "keeps the done items instead of the others",
    code: "def todo_items(items, done):\n    return [(i, t) for i, t in items if i in done]",
    passed: 0,
    failed: {
      check: 1,
      line: 1,
      source: "assert todo_items([(1,'a'),(2,'b'),(4,'d')], {1,2}) == [(4,'d')]",
      ...assertion,
      operator: "==",
      left: "[(1, 'a'), (2, 'b')]",
      right: "[(4, 'd')]",
      rightIsLiteral: true,
    },
  },
  {
    lesson: 10,
    what: "sorts the result, losing the input order",
    code: "def todo_items(items, done):\n    return sorted((i, t) for i, t in items if i not in done)",
    passed: 2,
    failed: {
      check: 3,
      line: 3,
      source: "assert todo_items([(3,'c'),(1,'a')], set()) == [(3,'c'),(1,'a')]",
      ...assertion,
      operator: "==",
      left: "[(1, 'a'), (3, 'c')]",
      right: "[(3, 'c'), (1, 'a')]",
      rightIsLiteral: true,
    },
  },
];

describe("wrong answers and the check that catches them", () => {
  it("there are at least two for every lesson", () => {
    for (const lesson of lessons) {
      expect(wrong.filter((answer) => answer.lesson === lesson).length).toBeGreaterThanOrEqual(2);
    }
  });

  it.concurrent.each(wrong)("lesson $lesson: $what", async ({ lesson, code, failed, passed }) => {
    const { tests, solution } = exercise(lesson);
    expect(code).not.toBe(solution);
    const [whole, stepped] = await Promise.all([judge(code, tests, "run"), judge(code, tests)]);
    expect(withoutReport(stepped)).toEqual(whole);
    const total = (await judge(solution, tests)).checks?.total;
    expect(stepped.checks).toEqual({ total, passed, failed });
  });

  it("a wrong answer with a syntax error, and one that raises when loaded: no check runs", async () => {
    const { tests } = exercise(2);
    const syntax = await judge("def countdown(n):\n    while n > 0\n        yield n", tests);
    expect(syntax.error).toMatchObject({ part: "code", type: "SyntaxError", line: 2 });
    expect(syntax.checks).toBeNull();
    const raises = await judge(`${exercise(2).solution}\nprint(next(countdown(0)))`, tests);
    expect(raises.error).toMatchObject({ part: "code", type: "StopIteration", line: 6 });
    expect(raises.checks).toBeNull();
  });
});

/**
 * Lesson 9 tells the learner that the checks switch off `time.sleep`, so a correct
 * solution may keep its waiting. These solutions wait between tries (5 seconds in all
 * if the waits were real). Before them, the job replaces the real `time.sleep` with one
 * that raises: if the tests' switch let any wait through, a check stops with that error
 * instead of passing. This does not depend on the speed of the machine. Each job runs
 * in an interpreter of its own (the pool), because the replacement changes the `time`
 * module itself.
 */
describe("lesson 9: the checks switch off the learner's waiting", () => {
  const tripwire = def(
    "import time as _real_time",
    "def _really_slept(seconds):",
    "    raise RuntimeError('time.sleep really ran')",
    "_real_time.sleep = _really_slept",
    "del _real_time, _really_slept",
  );
  const waiting = (imports: string, wait: string) =>
    def(
      tripwire,
      imports,
      "",
      "def with_retries(fn, attempts=5, base=0.5):",
      "    for i in range(attempts):",
      "        try:",
      "            return fn()",
      "        except TimeoutError:",
      "            if i == attempts - 1:",
      "                raise",
      `            ${wait}(base * 2 ** i)`,
    );
  const solutions = [
    { style: "import time; time.sleep(...)", code: waiting("import time", "time.sleep") },
    {
      style: "from time import sleep; sleep(...)",
      code: waiting("from time import sleep", "sleep"),
    },
  ];

  it("the tripwire works: without the tests' switch, the first wait is caught", async () => {
    const calledDirectly = def(
      "def always():",
      "    raise TimeoutError()",
      "with_retries(always, attempts=2)",
    );
    for (const { code } of solutions) {
      const outcome = await pool.run(parts(code, calledDirectly, "run"));
      expect(outcome).toMatchObject({
        kind: "result",
        result: {
          error: { part: "tests", type: "RuntimeError", message: "time.sleep really ran" },
        },
      });
    }
  });

  it.each(solutions)("$style passes all 7 checks without waiting", async ({ code }) => {
    const { tests } = exercise(9);
    const outcome = await pool.run(parts(code, tests, "checks"));
    expect(outcome).toMatchObject({
      kind: "result",
      result: { error: null, checks: { total: 7, passed: 7, failed: null } },
    });
  });
});
