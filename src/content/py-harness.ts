/**
 * The Python side of running content code in Pyodide. One job is a list of
 * parts executed in order in ONE fresh namespace (for example a solution, then
 * its tests); the job stops at the first part that fails. The same source is
 * used by the validator in Node and, from Phase 2, by the lesson page in the
 * browser, so both judge code identically.
 */
export type SnippetPart = {
  /** Shown in tracebacks as "<name>", and reported as the failing part. */
  name: string;
  code: string;
  /** "compile" checks syntax only and never executes the code. */
  mode: "run" | "compile";
};

export type SnippetJob = { parts: SnippetPart[] };

export type SnippetError = {
  part: string;
  /** Python exception class, e.g. "AssertionError". */
  type: string;
  message: string;
  /** Line within the failing part, when known. */
  line: number | null;
  /** For ImportError: the module that could not be imported. */
  module: string | null;
};

export type SnippetResult = { stdout: string; stderr: string; error: SnippetError | null };

/** Defines `__run_job(job_json) -> result_json` in the interpreter's globals. */
export const PY_HARNESS = `
def __run_job(job_json):
    import contextlib, io, json, linecache

    job = json.loads(job_json)
    namespace = {"__name__": "__main__"}
    out, err = io.StringIO(), io.StringIO()
    error = None
    for part in job["parts"]:
        filename = "<" + part["name"] + ">"
        code = part["code"]
        # Lets tracebacks and inspect.getsource() see the source of exec'd code.
        linecache.cache[filename] = (len(code), None, code.splitlines(True), filename)
        try:
            compiled = compile(code, filename, "exec")
            if part["mode"] == "run":
                with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                    exec(compiled, namespace)
        except BaseException as exc:  # includes SystemExit and KeyboardInterrupt
            line = None
            if isinstance(exc, SyntaxError) and exc.filename == filename:
                line = exc.lineno
            tb = exc.__traceback__
            while tb is not None:
                if tb.tb_frame.f_code.co_filename == filename:
                    line = tb.tb_lineno
                tb = tb.tb_next
            error = {
                "part": part["name"],
                "type": type(exc).__name__,
                "message": str(exc),
                "line": line,
                "module": getattr(exc, "name", None) if isinstance(exc, ImportError) else None,
            }
            break
    return json.dumps({"stdout": out.getvalue(), "stderr": err.getvalue(), "error": error})
`;

/** Modules that reach the host JavaScript environment; content code must not import them. */
const hostModules = /^[ \t]*(?:import|from)[ \t]+(js|pyodide|pyodide_js)\b/m;

/** X9: the host module a snippet imports, or null. A static check on the source text. */
export function importsHostModule(code: string): string | null {
  return hostModules.exec(code)?.[1] ?? null;
}

/** How a quiz answer is compared with what Python printed: one final line break is not part of it. */
export const withoutFinalNewline = (text: string): string =>
  text.endsWith("\n") ? text.slice(0, -1) : text;
