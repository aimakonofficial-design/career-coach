import { afterAll, describe, expect, it } from "vitest";
import { PyodidePool, type PoolOutcome } from "../scripts/content/pyodide-pool";
import type { SnippetJob, SnippetResult } from "@/content/py-harness";

const pool = new PyodidePool({ size: 2, timeoutMs: 4000, recycleAfter: 3 });
afterAll(() => pool.close());

const run = (code: string) => pool.run({ parts: [{ name: "snippet", code, mode: "run" }] });
const result = async (job: SnippetJob | string): Promise<SnippetResult> => {
  const outcome: PoolOutcome = await (typeof job === "string" ? run(job) : pool.run(job));
  if (outcome.kind !== "result")
    throw new Error(`expected a result, got ${JSON.stringify(outcome)}`);
  return outcome.result;
};

describe("running Python in Pyodide", () => {
  it("captures stdout exactly, and stderr separately", async () => {
    expect(
      await result("import sys\nprint('a')\nprint('b', end='')\nprint('warn', file=sys.stderr)"),
    ).toEqual({
      stdout: "a\nb",
      stderr: "warn\n",
      error: null,
    });
  });

  it("captures what logging writes to stderr", async () => {
    const out = await result(
      "import logging\nlogging.basicConfig(format='%(message)s')\nlogging.warning('disk full')",
    );
    expect(out).toMatchObject({ stdout: "", stderr: "disk full\n", error: null });
  });

  it("reports an exception with its type, message and line, and keeps earlier output", async () => {
    expect(await result("print('before')\nx = 1\nraise ValueError('bad value')")).toEqual({
      stdout: "before\n",
      stderr: "",
      error: { part: "snippet", type: "ValueError", message: "bad value", line: 3, module: null },
    });
  });

  it("reports a syntax error without running anything", async () => {
    const out = await result("print('never')\ndef broken(:\n    pass");
    expect(out.stdout).toBe("");
    expect(out.error).toMatchObject({ type: "SyntaxError", line: 2 });
  });

  it("compile mode checks syntax and does not execute", async () => {
    const job = (code: string): SnippetJob => ({
      parts: [{ name: "starter", code, mode: "compile" }],
    });
    expect(await result(job("print('side effect')\nraise SystemExit(1)"))).toEqual({
      stdout: "",
      stderr: "",
      error: null,
    });
    expect((await result(job("x = = 1"))).error).toMatchObject({
      part: "starter",
      type: "SyntaxError",
    });
  });

  it("runs parts in one namespace and stops at the first failure, naming the part", async () => {
    const job: SnippetJob = {
      parts: [
        { name: "solution", code: "def triple(n):\n    return n * 2", mode: "run" },
        {
          name: "tests",
          code: "assert triple(1) == 2\nassert triple(2) == 6, 'triple(2) must be 6'",
          mode: "run",
        },
        { name: "later", code: "print('not reached')", mode: "run" },
      ],
    };
    expect(await result(job)).toEqual({
      stdout: "",
      stderr: "",
      error: {
        part: "tests",
        type: "AssertionError",
        message: "triple(2) must be 6",
        line: 2,
        module: null,
      },
    });
  });

  it("lets tests read the solution's source with inspect.getsource", async () => {
    const job: SnippetJob = {
      parts: [
        {
          name: "solution",
          code: "def countdown(n):\n    while n > 0:\n        yield n\n        n -= 1",
          mode: "run",
        },
        {
          name: "tests",
          code: "import inspect\nassert 'yield' in inspect.getsource(countdown)\nprint('ok')",
          mode: "run",
        },
      ],
    };
    expect(await result(job)).toMatchObject({ stdout: "ok\n", error: null });
  });

  it("names the module when an import is not available", async () => {
    expect((await result("import torch")).error).toMatchObject({
      type: "ModuleNotFoundError",
      module: "torch",
      line: 1,
    });
  });

  it("gives every job a fresh interpreter: nothing leaks from one snippet to the next", async () => {
    await result("import builtins, sys\nbuiltins.LEAK = 1\nsys.modules['fake_module'] = sys");
    const next = await result(
      "import builtins, sys\nprint(hasattr(builtins, 'LEAK'), 'fake_module' in sys.modules)",
    );
    expect(next.stdout).toBe("False False\n");
  });

  it("SystemExit is reported, not obeyed", async () => {
    expect((await result("import sys\nsys.exit(3)")).error).toMatchObject({
      type: "SystemExit",
      message: "3",
    });
  });

  it("stops a snippet that never ends, and keeps working afterwards", async () => {
    const [stuck, fine] = await Promise.all([run("while True:\n    pass"), run("print(1)")]);
    expect(stuck).toEqual({ kind: "timeout", seconds: 4 });
    expect(fine).toMatchObject({ kind: "result", result: { stdout: "1\n" } });
    expect((await result("print(2)")).stdout).toBe("2\n");
  });

  it("runs more jobs than workers, recycling workers, with every result matched to its job", async () => {
    const outputs = await Promise.all(
      Array.from({ length: 9 }, (_, i) => result(`print(${i} * ${i})`).then((r) => r.stdout)),
    );
    expect(outputs).toEqual(Array.from({ length: 9 }, (_, i) => `${i * i}\n`));
  });

  it("refuses work after close", async () => {
    const closed = new PyodidePool({ size: 1 });
    await closed.close();
    expect(() => closed.run({ parts: [] })).toThrow("the pool is closed");
  });
});
