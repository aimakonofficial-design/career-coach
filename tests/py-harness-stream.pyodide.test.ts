/**
 * The harness's stream mode (phase 2, item R3; plan 4.2 "Output"): what a program writes is
 * sent on while it runs, in pieces, and kept up to a cap. The browser's worker sets `stream`
 * and hands `__run_job` a function; the validator does neither and is unchanged.
 *
 * One interpreter for the file, as in tests/py-harness-session.ts: each job has a fresh
 * __main__. The code run here is this repository's own test code and Course 1's reviewed
 * content (decision 0006), never learner code.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { loadPyodide, type PyodideAPI } from "pyodide";
import { beforeAll, describe, expect, it } from "vitest";
import {
  NO_INPUT,
  PY_HARNESS,
  parseSnippetResult,
  STREAM_CAP,
  STREAM_CHUNK,
  type SnippetJob,
  type SnippetResult,
} from "@/content/py-harness";

type Piece = { stream: string; text: string; cut: boolean };
let pyodide: PyodideAPI;
let run: (job: string, emit?: (stream: string, text: string, cut: boolean) => void) => string;
beforeAll(async () => {
  const quiet = () => {};
  pyodide = await loadPyodide({ stdout: quiet, stderr: quiet });
  // As in the browser's worker, which has no keyboard: reading stdin fails at once. Under
  // Node it would read this process's stdin, and could wait for it forever.
  pyodide.setStdin({ error: true });
  pyodide.runPython(PY_HARNESS);
  run = pyodide.globals.get("__run_job") as typeof run;
});

function judge(job: SnippetJob, emitting = true): { result: SnippetResult; pieces: Piece[] } {
  const pieces: Piece[] = [];
  const emit = (stream: string, text: string, cut: boolean) => {
    pieces.push({ stream, text, cut });
  };
  const result = parseSnippetResult(
    JSON.parse(run(JSON.stringify(job), emitting ? emit : undefined)),
  );
  if (!result) throw new Error("the harness returned something that is not a result");
  return { result, pieces };
}
const program = (code: string, stream = true): SnippetJob => ({
  parts: [{ name: "program", code, mode: "run" }],
  stream,
});
const joined = (pieces: Piece[], stream: string) =>
  pieces
    .filter((piece) => piece.stream === stream)
    .map((piece) => piece.text)
    .join("");
const lines = (...text: string[]) => text.join("\n");
/** Python that waits without sleeping: time.sleep is not what is being tested. */
const wait = (seconds: number) =>
  `__end = time.monotonic() + ${seconds}\nwhile time.monotonic() < __end:\n    pass`;

describe("without stream mode the harness is as it was (the validator)", () => {
  it("no function, or no `stream`: nothing is sent and the result has no counts", () => {
    const code = lines(
      "import sys",
      "for i in range(3000):",
      "    print(i)",
      "print('e', file=sys.stderr)",
    );
    const plain = judge({ parts: program(code).parts }, false);
    const noFlag = judge({ parts: program(code).parts });
    const flagOnly = judge(program(code), false);
    for (const { result, pieces } of [plain, noFlag, flagOnly]) {
      expect(pieces).toEqual([]);
      expect("dropped" in result).toBe(false);
      expect(result.stdout.split("\n")).toHaveLength(3001);
    }
  });

  it("nothing is cut without stream mode, however much is printed", () => {
    const { result } = judge(program("print('y' * 200_000)", false), false);
    expect(result.stdout).toHaveLength(200_001);
  });
});

describe("what is sent, and in what order", () => {
  it("the first write goes at once; then pieces come no closer than 50 ms unless 4 KB gathered", () => {
    const { result, pieces } = judge(
      program(
        lines("import time", "print('a')", wait(0.12), "print('b')", wait(0.12), "print('c')"),
      ),
    );
    // "a" at once; its line break waits; 120 ms later "b" takes it along; and so on. The last
    // line break is never sent: a timer cannot fire while Python runs, and the result has it.
    expect(pieces).toEqual([
      { stream: "stdout", text: "a", cut: false },
      { stream: "stdout", text: "\nb", cut: false },
      { stream: "stdout", text: "\nc", cut: false },
    ]);
    expect(result.stdout).toBe("a\nb\nc\n");
    expect(result.dropped).toEqual({ stdout: 0, stderr: 0 });
  });

  it("a fast loop is sent in pieces of about 4 KB, in order, and the result holds all of it", () => {
    const { result, pieces } = judge(program(lines("for i in range(5000):", "    print(i)")));
    const sent = joined(pieces, "stdout");
    expect(result.stdout.startsWith(sent)).toBe(true);
    expect(result.stdout.length - sent.length).toBeLessThan(STREAM_CHUNK);
    expect(result.stdout.split("\n").slice(0, 3)).toEqual(["0", "1", "2"]);
    // Few pieces, none far past the chunk size (print writes a number, then a line break).
    expect(pieces.length).toBeLessThan(result.stdout.length / 1000);
    for (const piece of pieces) expect(piece.text.length).toBeLessThanOrEqual(STREAM_CHUNK + 4);
  });

  it("stdout and stderr are sent apart, each in its own order", () => {
    const { result, pieces } = judge(
      program(
        lines(
          "import sys, time",
          "for i in range(3):",
          "    print('out', i)",
          "    print('err', i, file=sys.stderr)",
          "    " + wait(0.06).split("\n").join("\n    "),
        ),
      ),
    );
    expect(result.stdout.startsWith(joined(pieces, "stdout"))).toBe(true);
    expect(result.stderr.startsWith(joined(pieces, "stderr"))).toBe(true);
    // print writes "out", " ", "2" and "\n" apart: the first write after a wait goes at once.
    expect(joined(pieces, "stdout")).toBe("out 0\nout 1\nout");
    expect(joined(pieces, "stderr")).toBe("err 0\nerr 1\nerr");
  });

  it("output of the checks part is streamed too; what a failure's repr prints is kept nowhere", () => {
    const { result, pieces } = judge({
      parts: [
        {
          name: "code",
          code: lines(
            "import builtins, sys",
            "class Loud:",
            "    def __repr__(self):",
            "        print('R' * 100_000)",
            "        builtins.held_by_repr = len(sys.stdout.getvalue())",
            "        return 'Loud()'",
          ),
          mode: "run",
        },
        { name: "tests", code: lines("print('in a check')", "assert Loud() == 1"), mode: "checks" },
      ],
      stream: true,
    });
    expect(joined(pieces, "stdout")).toBe("in a check");
    expect(result.stdout).toBe("in a check\n");
    expect(result.checks?.failed).toMatchObject({ left: "Loud()", right: "1" });
    // Not even for a moment: what it printed was not held while the failure was described.
    expect(pyodide.runPython("import builtins\nbuiltins.__dict__.pop('held_by_repr')")).toBe(0);
  });
});

describe("the cap: 64 KB of each stream, then nothing more", () => {
  it("keeps exactly the cap, says so once, sends nothing after, and counts the writes dropped", () => {
    const { result, pieces } = judge(program(lines("for i in range(40_000):", "    print('xy')")));
    expect(STREAM_CAP).toBe(65_536);
    expect(result.stdout).toHaveLength(STREAM_CAP);
    expect(joined(pieces, "stdout")).toBe(result.stdout);
    expect(pieces.filter((piece) => piece.cut)).toHaveLength(1);
    expect(pieces.at(-1)?.cut).toBe(true);
    // 40,000 prints are 80,000 writes; 65,536 characters hold 21,845 prints and one "x" of
    // the next ("xy" is cut there), so 80,000 - 43,690 writes were dropped whole or in part.
    expect(result.dropped).toEqual({ stdout: 80_000 - 43_690, stderr: 0 });
  });

  it("one long write is cut at the cap; the other stream keeps its own", () => {
    const { result, pieces } = judge(
      program(lines("import sys", "print('z' * 100_000)", "print('fine', file=sys.stderr)")),
    );
    expect(result.stdout).toBe("z".repeat(STREAM_CAP));
    expect(result.stderr).toBe("fine\n");
    expect(result.dropped).toEqual({ stdout: 2, stderr: 0 });
    expect(pieces.filter((piece) => piece.stream === "stdout")).toEqual([
      { stream: "stdout", text: "z".repeat(STREAM_CAP), cut: true },
    ]);
  });

  it("printing forever is no longer a growing buffer: it runs on, holding the cap, until stopped", () => {
    // Stands in for `while True`: a long loop that would have printed 4 MB.
    const { result, pieces } = judge(
      program(lines("for i in range(1_000_000):", "    print('x' * 3)")),
    );
    expect(result.stdout).toHaveLength(STREAM_CAP);
    expect(result.dropped?.stdout).toBeGreaterThan(1_900_000);
    expect(pieces.at(-1)?.cut).toBe(true);
    expect(pieces.length).toBeLessThan(60);
  });

  it("a write that is not text fails as it does on a plain buffer", () => {
    const code = lines("import sys", "sys.stdout.write(5)");
    const streamed = judge(program(code)).result.error;
    const plain = judge(program(code, false), false).result.error;
    expect(streamed).toEqual(plain);
    expect(streamed?.type).toBe("TypeError");
  });

  it("nothing is sent after the job: a stream kept by the program is closed", () => {
    // The job's own function would receive anything sent late.
    const { pieces } = judge(
      program(lines("import builtins, sys", "builtins.__kept = sys.stdout")),
    );
    expect(pieces).toEqual([]);
    pyodide.runPython(
      "import builtins, time\ntime.sleep(0.06)\nbuiltins.__kept.write('late')\nbuiltins.__kept.flush()\ndel builtins.__kept",
    );
    expect(pieces).toEqual([]);
  });
});

describe("keyboard input: stream mode only (issue #106)", () => {
  // The browser's worker has no keyboard: reading sys.stdin failed with a bare
  // "OSError: [Errno 29] I/O error". In stream mode it raises NO_INPUT, an OSError with the
  // same errno and text, so the page can say what to do instead.
  const readers = [
    "input()",
    "input('Your name: ')",
    "sys.stdin.read()",
    "sys.stdin.readline()",
    "sys.stdin.readlines()",
    "next(iter(sys.stdin))",
    "[line for line in sys.stdin]",
    "sys.stdin.read(1)",
    "sys.stdin.buffer.read()",
    "sys.stdin.buffer.read1()",
    "sys.stdin.buffer.readline()",
    "sys.stdin.buffer.readlines()",
    "sys.stdin.buffer.readinto(bytearray(1))",
    "next(iter(sys.stdin.buffer))",
    "list(fileinput.input())",
    "list(fileinput.FileInput(mode='rb'))",
  ];

  it.each(readers)("%s stops the program with NoInput at its line", (reader) => {
    const { result } = judge(
      program(lines("import fileinput, sys", "print('before')", `x = ${reader}`)),
    );
    expect(result.error).toEqual({
      part: "program",
      type: NO_INPUT,
      message: "[Errno 29] I/O error",
      line: 3,
      module: null,
    });
    expect(result.stdout).toBe(reader.includes("Your name") ? "before\nYour name: " : "before\n");
  });

  it("is still an OSError with errno EIO: a program that catches it behaves as before", () => {
    const code = lines(
      "import errno, sys",
      "try:",
      "    input()",
      "except OSError as e:",
      "    print(type(e).__name__, isinstance(e, OSError), e.errno == errno.EIO, e)",
    );
    const { result } = judge(program(code));
    expect(result.error).toBeNull();
    expect(result.stdout).toBe("NoInput True True [Errno 29] I/O error\n");
  });

  it("a program that gives sys.stdin its own text reads that", () => {
    const code = lines(
      "import io, sys",
      "sys.stdin = io.StringIO('5\\n')",
      "print(int(input()) * 2)",
    );
    const { result } = judge(program(code));
    expect(result).toMatchObject({ error: null, stdout: "10\n" });
  });

  it("sys.stdin is given back after the job, whatever the program did with it", () => {
    judge(program(lines("import io, sys", "sys.stdin = io.StringIO('')", "raise SystemExit")));
    judge(program("input()"));
    const probe = "import sys\nprint(type(sys.stdin).__name__)";
    expect(judge(program(probe, false), false).result.stdout).toBe("TextIOWrapper\n");
  });

  it("without stream mode (the validator) sys.stdin is not replaced", () => {
    expect(judge(program("x = 1\ninput()", false), false).result.error).toEqual({
      part: "program",
      type: "OSError",
      message: "[Errno 29] I/O error",
      line: 2,
      module: null,
    });
    const probe = "import sys\nprint(type(sys.stdin).__name__)";
    expect(judge(program(probe, false), false).result.stdout).toBe("TextIOWrapper\n");
    expect(judge({ parts: program(probe).parts }).result.stdout).toBe("TextIOWrapper\n");
    expect(judge(program(probe)).result.stdout).not.toBe("TextIOWrapper\n");
  });

  it("not covered: sys.__stdin__ and file descriptor 0 still fail with the bare OSError", () => {
    for (const reader of [
      "sys.__stdin__.read()",
      "os.read(0, 1)",
      "open(0, closefd=False).read()",
    ]) {
      const { result } = judge(program(lines("import os, sys", `x = ${reader}`)));
      expect(result.error, reader).toEqual({
        part: "program",
        type: "OSError",
        message: "[Errno 29] I/O error",
        line: 2,
        module: null,
      });
    }
  });

  it("the stand-in: utf-8, not a terminal, no file number, and plain names in a traceback", () => {
    const code = lines(
      "import io, sys, traceback",
      "s = sys.stdin",
      "print(s.encoding, s.isatty(), s.readable(), type(s).__name__, type(s.buffer).__name__)",
      "try:",
      "    s.fileno()",
      "except io.UnsupportedOperation:",
      "    print('no fileno')",
      "try:",
      "    input()",
      "except OSError:",
      "    print(traceback.format_exc())",
    );
    const { result } = judge(program(code));
    expect(result.error).toBeNull();
    const [first, second, ...rest] = result.stdout.split("\n");
    expect(first).toBe("utf-8 False False NoKeyboard NoKeyboardBuffer");
    expect(second).toBe("no fileno");
    const traceback = rest.join("\n");
    expect(traceback).toContain("\nNoInput: [Errno 29] I/O error\n");
    expect(traceback).not.toMatch(/__make_run_job|<locals>|builtins\./);
  });

  it("getpass.getpass() is not covered: it does not read sys.stdin", () => {
    // In a browser it ends with EOFError (qa, #117); here, with stdin set to fail, OSError.
    const { result } = judge(program("import getpass\ngetpass.getpass()"));
    expect(result.error?.line).toBe(2);
    expect(result.error?.type).not.toBe(NO_INPUT);
  });

  describe("a program that stops sys from taking attributes", () => {
    // Restores this test interpreter: the harness cannot, which is the point.
    const repair = () =>
      pyodide.runPython(
        "import sys, types\nobject.__setattr__(sys, '__class__', types.ModuleType)\nsys.stdin = sys.__stdin__",
      );
    // Refuses one name, or every name (then even the harness's redirects fail, on main too).
    const locked = (refused: string) =>
      lines(
        "import sys, types",
        "class Locked(types.ModuleType):",
        "    def __setattr__(self, name, value):",
        `        if ${refused}:`,
        "            raise AttributeError('locked')",
        "        types.ModuleType.__setattr__(self, name, value)",
        "sys.__class__ = Locked",
        "print('ok')",
      );
    const stdinType = () =>
      String(pyodide.runPython("import sys\ntype(sys.stdin).__name__") as unknown);

    it("refusing sys.stdin: the normal result in both modes, though it cannot be put back", () => {
      const streamed = judge(program(locked("name == 'stdin'"))).result;
      expect(stdinType()).toBe("NoKeyboard");
      repair();
      const plain = judge(program(locked("name == 'stdin'"), false), false).result;
      repair();
      expect(streamed).toMatchObject({ error: null, stdout: "ok\n" });
      expect(plain).toMatchObject({ error: null, stdout: "ok\n" });
      expect(stdinType()).toBe("TextIOWrapper");
    });

    it("refusing everything: stream mode reports what the plain run reports, and returns", () => {
      const { dropped, ...streamed } = judge(program(locked("True"))).result;
      repair();
      const plain = judge(program(locked("True"), false), false).result;
      repair();
      expect(dropped).toEqual({ stdout: 0, stderr: 0 });
      expect(streamed).toEqual(plain);
      expect(plain.error).toMatchObject({ type: "AttributeError", message: "locked" });
    });

    it("without stream mode the harness neither reads nor writes sys.stdin", () => {
      pyodide.runPython(
        lines(
          "import sys, types",
          "class Guarded(types.ModuleType):",
          "    def __getattribute__(self, name):",
          "        if name == 'stdin':",
          "            raise RuntimeError('read')",
          "        return types.ModuleType.__getattribute__(self, name)",
          "    def __setattr__(self, name, value):",
          "        if name == 'stdin':",
          "            raise RuntimeError('written')",
          "        types.ModuleType.__setattr__(self, name, value)",
          "sys.__class__ = Guarded",
        ),
      );
      try {
        const { result } = judge(program("print('ran')", false), false);
        expect(result).toMatchObject({ error: null, stdout: "ran\n" });
      } finally {
        repair();
      }
      expect(stdinType()).toBe("TextIOWrapper");
    });
  });

  it("a checks part that reads input fails as it did, with the new type", () => {
    const parts: SnippetJob["parts"] = [
      { name: "code", code: "def ask():\n    return input('n? ')", mode: "run" },
      { name: "tests", code: "assert ask() == '1'", mode: "checks" },
    ];
    const { result } = judge({ parts, stream: true });
    expect(result.checks).toMatchObject({
      total: 1,
      passed: 0,
      failed: { check: 1, type: NO_INPUT, message: "[Errno 29] I/O error", learnerLine: 2 },
    });
  });
});

describe("Course 1: stream mode gives the same result", () => {
  const file = path.resolve(
    import.meta.dirname,
    "../content/courses/w01-python-that-runs-unattended/screens.en.json",
  );
  type Exercise = { starter: string; solution: string; tests: string };
  const screens = JSON.parse(readFileSync(file, "utf8")) as { exercise: Exercise | null }[];
  const exercises = screens.flatMap((screen) => (screen.exercise ? [screen.exercise] : []));

  it.each(exercises.map((exercise, index) => [index, exercise] as const))(
    "exercise %i: the solution and the starter, with and without streaming",
    (_, exercise) => {
      for (const code of [exercise.solution, exercise.starter]) {
        const parts: SnippetJob["parts"] = [
          { name: "code", code, mode: "run" },
          { name: "tests", code: exercise.tests, mode: "checks" },
        ];
        const plain = judge({ parts }, false).result;
        const { result, pieces } = judge({ parts, stream: true });
        const { dropped, ...rest } = result;
        expect(rest).toEqual(plain);
        expect(dropped).toEqual({ stdout: 0, stderr: 0 });
        expect(result.stdout.startsWith(joined(pieces, "stdout"))).toBe(true);
        expect(result.stderr.startsWith(joined(pieces, "stderr"))).toBe(true);
      }
    },
  );
});
