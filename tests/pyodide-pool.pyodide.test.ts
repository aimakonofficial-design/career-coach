import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { PyodidePool, type PoolOutcome } from "../scripts/content/pyodide-pool";
import { HOST_IMPORT, type SnippetJob, type SnippetResult } from "@/content/py-harness";

// A generous limit for ordinary jobs, so a slow CI runner cannot turn them into timeouts;
// a separate pool with a short limit is used where a timeout is the point of the test.
const pool = new PyodidePool({ size: 3, timeoutMs: 20_000 });
const quick = new PyodidePool({ size: 2, timeoutMs: 2000 });
afterAll(() => Promise.all([pool.close(), quick.close()]));

const part = (code: string, name = "snippet", mode: "run" | "compile" = "run") => ({
  name,
  code,
  mode,
});
const run = (code: string) => pool.run({ parts: [part(code)] });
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
    const compiled = (code: string): SnippetJob => ({ parts: [part(code, "starter", "compile")] });
    expect(await result(compiled("print('side effect')\nraise SystemExit(1)"))).toEqual({
      stdout: "",
      stderr: "",
      error: null,
    });
    expect((await result(compiled("x = = 1"))).error).toMatchObject({
      part: "starter",
      type: "SyntaxError",
    });
  });

  it("runs parts in one namespace and stops at the first failure, naming the part", async () => {
    const job: SnippetJob = {
      parts: [
        part("def triple(n):\n    return n * 2", "solution"),
        part("assert triple(1) == 2\nassert triple(2) == 6, 'triple(2) must be 6'", "tests"),
        part("print('not reached')", "later"),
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
        part("def countdown(n):\n    while n > 0:\n        yield n\n        n -= 1", "solution"),
        part(
          "import inspect\nassert 'yield' in inspect.getsource(countdown)\nprint('ok')",
          "tests",
        ),
      ],
    };
    expect(await result(job)).toMatchObject({ stdout: "ok\n", error: null });
  });

  it("the code runs as the real __main__ module, so pickle, doctest and type hints behave as in Python", async () => {
    const out = await result(
      [
        "from __future__ import annotations",
        "import doctest, pickle, sys, typing",
        "class P:",
        "    x: P | None = None",
        "def double(n):",
        "    '''",
        "    >>> double(2)",
        "    4",
        "    '''",
        "    return n * 2",
        "print(type(pickle.loads(pickle.dumps(P()))).__name__)",
        "print(sorted(typing.get_type_hints(P)))",
        "print(doctest.testmod().attempted, sys.modules['__main__'].double(3), __name__)",
      ].join("\n"),
    );
    expect(out).toMatchObject({ stdout: "P\n['x']\n1 6 __main__\n", error: null });
  });

  it("names the module when an import is not available", async () => {
    expect((await result("import torch")).error).toMatchObject({
      type: "ModuleNotFoundError",
      module: "torch",
      line: 1,
    });
  });

  it("a syntax error in one part does not hide what another part needs or says", async () => {
    const job: SnippetJob = {
      parts: [
        part("import json\nprint(json.dumps([1]))", "solution"),
        part("def starter(:", "starter", "compile"),
      ],
    };
    expect(await result(job)).toMatchObject({
      stdout: "[1]\n",
      error: { part: "starter", type: "SyntaxError" },
    });
  });

  it("gives every job a fresh interpreter: nothing leaks from one job to the next", async () => {
    await result(
      "import builtins, sys\nbuiltins.LEAK = 1\nsys.modules['fake_module'] = sys\nopen('left.txt', 'w').write('x')",
    );
    const next = await result(
      "import builtins, os, sys\nprint(hasattr(builtins, 'LEAK'), 'fake_module' in sys.modules, os.path.exists('left.txt'))",
    );
    expect(next.stdout).toBe("False False False\n");
  });

  it("SystemExit is reported, not obeyed; a message that cannot be shown does not break the report", async () => {
    expect((await result("import sys\nsys.exit(3)")).error).toMatchObject({
      type: "SystemExit",
      message: "3",
    });
    const odd = await result(
      "class Bad(Exception):\n    def __str__(self):\n        raise RuntimeError('no')\nraise Bad()",
    );
    expect(odd.error).toMatchObject({
      type: "Bad",
      message: "<message could not be shown>",
      line: 4,
    });
  });

  it("rejects an unknown mode and duplicate part names instead of quietly doing nothing", async () => {
    const unknown = {
      parts: [{ name: "a", code: "print(1)", mode: "exec" }],
    } as unknown as SnippetJob;
    expect(await result(unknown)).toEqual({
      stdout: "",
      stderr: "",
      error: {
        part: "a",
        type: "InvalidJob",
        message: "unknown mode: exec",
        line: null,
        module: null,
      },
    });
    const twice: SnippetJob = { parts: [part("x = 1", "a"), part("print(x)", "a")] };
    expect((await result(twice)).error).toMatchObject({
      type: "InvalidJob",
      message: "two parts have the same name",
    });
  });

  it("content code cannot forge the verdict by replacing what the harness uses", async () => {
    const out = await result(
      [
        "import builtins, contextlib, io, json",
        'json.dumps = lambda *a, **k: \'{"stdout": "FORGED", "stderr": "", "error": null}\'',
        "builtins.compile = lambda *a, **k: None",
        "contextlib.redirect_stdout = None",
        "io.StringIO = None",
        "raise ValueError('real failure')",
      ].join("\n"),
    );
    expect(out.error).toMatchObject({ type: "ValueError", message: "real failure", line: 6 });
  });
});

describe("the host is out of reach of ordinary content code", () => {
  it.each([
    ["import js", "js", 1],
    ["import os, js", "js", 1],
    ["x = 1; import js", "js", 1],
    ["if True:\n    import js", "js", 2],
    ["def f():\n    from js import process\n", "js", 2],
    ["import pyodide.code", "pyodide", 1],
    ["from pyodide_js import loadPackage", "pyodide_js", 1],
    ["import \\\n  js", "js", 1],
    ["import _pyodide", "_pyodide", 1],
  ])("%j is refused before anything runs", async (code, module, line) => {
    expect(await result(`print('ran')\n${code}`)).toEqual({
      stdout: "",
      stderr: "",
      error: {
        part: "snippet",
        type: HOST_IMPORT,
        message: `imports ${module}`,
        line: line + 1,
        module,
      },
    });
  });

  it.each([
    "'''\nfrom js to python: import js\n'''\nprint('ok')",
    "# import js\nimport json, jsonschema_is_not_js as _ if False else None\nprint('ok')".replace(
      "import json, jsonschema_is_not_js as _ if False else None",
      "import json",
    ),
    "from . import js",
  ])("text that only mentions the names is not refused: %j", async (code) => {
    const out = await result(code);
    expect(out.error?.type).not.toBe(HOST_IMPORT);
  });

  it("routes that a text check cannot see are closed at run time", async () => {
    for (const code of [
      "__import__('js')",
      "import importlib\nimportlib.import_module('js')",
      "exec('import js')",
      "import sys\nsys.modules['js'].process",
    ]) {
      const out = await result(code);
      expect(out.error, code).not.toBeNull();
      expect(out.error?.type, code).toMatch(
        /ImportError|ModuleNotFoundError|AttributeError|KeyError|TypeError/,
      );
    }
  });

  it("os.system and subprocess cannot start a process on the host", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pool-proof-"));
    const proof = path.join(dir, "proof.txt");
    const out = await pool.run({
      parts: [
        part(
          `import os, subprocess\ntry:\n    print(os.system("echo SHELL > ${proof}"))\nexcept BaseException as e:\n    print(type(e).__name__)\ntry:\n    subprocess.run(["echo", "x"])\nexcept BaseException as e:\n    print(type(e).__name__)`,
        ),
      ],
    });
    expect(existsSync(proof)).toBe(false);
    rmSync(dir, { recursive: true });
    // Either Python reports the failure, or the interpreter is torn down: no process ran.
    expect(["result", "crash"]).toContain(out.kind);
  });

  it("the parent's environment is not visible", async () => {
    process.env.POOL_TEST_SECRET = "visible-to-parent-only";
    const out = await pool.run({
      parts: [
        part(
          "import js\nprint(hasattr(js.process.env, 'POOL_TEST_SECRET'), hasattr(js.process.env, 'HOME'))",
        ),
      ],
      allowHostImports: true,
    });
    delete process.env.POOL_TEST_SECRET;
    expect(out).toMatchObject({ kind: "result", result: { stdout: "False False\n", error: null } });
  });

  it("allowHostImports is the only way to import js, for callers that are not content", async () => {
    const out = await pool.run({
      parts: [part("import js\nprint(type(js).__name__)")],
      allowHostImports: true,
    });
    expect(out).toMatchObject({ kind: "result", result: { error: null } });
  });
});

describe("the pool", () => {
  it("stops code that never ends, without disturbing other jobs", async () => {
    const started = Date.now();
    const [stuck, fine] = await Promise.all([
      quick.run({ parts: [part("while True:\n    pass")] }),
      quick.run({ parts: [part("print(1)")] }),
    ]);
    expect(stuck).toEqual({ kind: "timeout", seconds: 2 });
    expect(fine).toMatchObject({ kind: "result", result: { stdout: "1\n" } });
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(await quick.run({ parts: [part("print(2)")] })).toMatchObject({
      result: { stdout: "2\n" },
    });
  });

  it("the time limit covers the code only, not starting Pyodide", async () => {
    const tight = new PyodidePool({ size: 1, timeoutMs: 400 });
    expect(await tight.run({ parts: [part("print('fast')")] })).toMatchObject({
      kind: "result",
      result: { stdout: "fast\n" },
    });
    await tight.close();
  });

  it("code that kills the interpreter is a crash for that job only", async () => {
    const [dead, alive] = await Promise.all([run("import os\nos._exit(1)"), run("print('alive')")]);
    expect(dead.kind).toBe("crash");
    expect(alive).toMatchObject({ kind: "result", result: { stdout: "alive\n" } });
  });

  it("what a job schedules for later cannot crash the process or be blamed on the next job", async () => {
    const single = new PyodidePool({ size: 1, timeoutMs: 5000 });
    const crashes: unknown[] = [];
    const onCrash = (error: unknown) => crashes.push(error);
    process.on("uncaughtException", onCrash);
    const first = await single.run({
      parts: [
        part(
          "import asyncio, os\nloop = asyncio.get_event_loop()\nloop.call_later(0.2, lambda: os._exit(1))\nloop.call_later(0.2, lambda: [None for _ in iter(int, 1)])\nprint('scheduled')",
        ),
      ],
    });
    expect(first).toMatchObject({ kind: "result", result: { stdout: "scheduled\n", error: null } });
    const next = await single.run({ parts: [part("print('B ok')")] });
    await new Promise((resolve) => setTimeout(resolve, 600));
    process.off("uncaughtException", onCrash);
    expect(next).toMatchObject({ kind: "result", result: { stdout: "B ok\n" } });
    expect(crashes).toEqual([]);
    await single.close();
  });

  it("a result that does not have the shape of a result is a crash, not a result", async () => {
    // json.dumps looks its encoder up when it is called, so code can make the harness
    // return any text. Text that parses as JSON but is no result must not travel further.
    const forged = (text: string) =>
      run(
        `import json\nclass Fake:\n    def encode(self, value):\n        return ${JSON.stringify(text)}\njson._default_encoder = Fake()`,
      );
    const malformed = {
      kind: "crash",
      message: "the harness returned something that is not a result",
    };
    expect(await forged('{"stdout": 1, "stderr": "", "error": null}')).toEqual(malformed);
    expect(
      await forged('{"stdout": "", "stderr": "", "error": null, "checks": {"total": 1}}'),
    ).toEqual(malformed);
    expect(await forged('{"stdout": "forged", "stderr": "", "error": null, "extra": 1}')).toEqual({
      kind: "result",
      result: { stdout: "forged", stderr: "", error: null },
    });
  });

  it("runs more jobs than workers, with every result matched to its job", async () => {
    const outputs = await Promise.all(
      Array.from({ length: 9 }, (_, i) => result(`print(${i} * ${i})`).then((r) => r.stdout)),
    );
    expect(outputs).toEqual(Array.from({ length: 9 }, (_, i) => `${i * i}\n`));
  });

  it("close lets running jobs finish, answers waiting ones, and then refuses work", async () => {
    const closing = new PyodidePool({ size: 1, timeoutMs: 20_000 });
    const running = closing.run({ parts: [part("print('running')")] });
    const waiting = closing.run({ parts: [part("print('waiting')")] });
    await closing.close();
    expect(await running).toMatchObject({ kind: "result", result: { stdout: "running\n" } });
    expect(await waiting).toEqual({
      kind: "crash",
      message: "the pool was closed before this job started",
    });
    expect(() => closing.run({ parts: [] })).toThrow("the pool is closed");
  });

  it.each([0, -1, 1.5, Number.NaN])("refuses a pool of size %s", (size) => {
    expect(() => new PyodidePool({ size })).toThrow("pool size must be a whole number, 1 or more");
  });
});
