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

type Quiz = (unknown[] | { t: "out"; code: string; answers: string[]; expl: string })[];

/** A copy of the fixture tree whose four output snippets (items 6 to 9) a test can replace. */
function tree(snippets: Record<number, { code: string; answer: string }> = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), "content-exec-"));
  temps.push(root);
  cpSync(path.join(repo, "tests/fixtures/content"), root, { recursive: true });
  cpSync(path.join(repo, "content/schemas"), path.join(root, "schemas"), { recursive: true });
  rmSync(path.join(root, "schemas", "not-executed.json"));
  rmSync(path.join(root, "html-cases"), { recursive: true });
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
      summary: { executed: 4, notExecuted: 0, failed: 0 },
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
    expect(summary).toEqual({ executed: 1, notExecuted: 0, failed: 3 });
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
    expect(summary).toEqual({ executed: 3, notExecuted: 0, failed: 1 });
  });

  it("X8: a module Pyodide lacks is an error until the snippet is on the reviewed list", async () => {
    const code = "import torch\nprint(torch.zeros(2).shape)";
    const root = tree({ 6: { code, answer: "torch.Size([2])" } });
    const unlisted = await execute(root);
    expect(unlisted.lines).toEqual([
      `error X8 ${quizFile} /6/code: cannot import "torch". Check the name first. Only code that needs a package which cannot be installed in Pyodide (torch, jax) goes on the reviewed list content/schemas/not-executed.json, with the reason`,
    ]);

    const listed = await execute(root, [{ course, sha256: sha256(code), reason: "imports torch" }]);
    expect(listed).toEqual({ lines: [], summary: { executed: 3, notExecuted: 1, failed: 0 } });
  });

  it("X8: a listed snippet that runs here is an error, whatever its answer", async () => {
    const code = "print(1)";
    const list = [{ course, sha256: sha256(code), reason: "imports torch" }];
    for (const answer of ["1", "2"]) {
      const { lines, summary } = await execute(tree({ 6: { code, answer } }), list);
      expect(lines).toEqual([
        `error X8 ${quizFile} /6/code: is on the not-executed list (content/schemas/not-executed.json) but runs here. Delete the entry, so that its output is checked`,
      ]);
      expect(summary).toEqual({ executed: 3, notExecuted: 0, failed: 1 });
    }
  });

  it("a listed snippet that fails for another reason than a missing module stays not executed", async () => {
    const code = "import threading\nt = threading.Thread(target=print)\nt.start()";
    const { lines, summary } = await execute(tree({ 6: { code, answer: "x" } }), [
      { course, sha256: sha256(code), reason: "threads" },
    ]);
    expect({ lines, summary }).toEqual({
      lines: [],
      summary: { executed: 3, notExecuted: 1, failed: 0 },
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
    expect(summary).toEqual({ executed: 3, notExecuted: 0, failed: 1 });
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
    expect(summary).toEqual({ executed: 2, notExecuted: 0, failed: 2 });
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
      "Code execution: 4 executed · 0 not executed (needs runner) · 0 failed",
    );
  });

  it("exits 1 when a snippet prints something else, and --json carries the counts", async () => {
    const result = await run(["--root", tree({ 6: { code: "print(5)", answer: "6" } }), "--json"]);
    expect(result.exitCode).toBe(1);
    expect(JSON.parse(result.output)).toMatchObject({
      ok: false,
      execution: { status: "ran", executed: 3, notExecuted: 0, failed: 1 },
    });
  });
});
