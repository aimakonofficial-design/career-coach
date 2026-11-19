/**
 * The Python side of running content code in Pyodide. One job is a list of
 * parts executed in order in ONE fresh `__main__` module (for example a
 * solution, then its tests); the job stops at the first part that fails. The
 * same source is used by the validator in Node and, from Phase 2, by the
 * lesson page in the browser, so both judge code identically.
 *
 * This is not a sandbox. Python in Pyodide can reach the JavaScript host; the
 * harness refuses code that imports the host modules and switches off the
 * obvious routes to them, which stops accidents, not a determined author.
 */
export type SnippetPart = {
  /** Shown in tracebacks as "<name>" and reported as the failing part. Unique within a job. */
  name: string;
  code: string;
  /** "compile" checks syntax only and never executes the code. */
  mode: "run" | "compile";
};

export type SnippetJob = {
  parts: SnippetPart[];
  /** Let code import js, pyodide and pyodide_js. Never set for course content. */
  allowHostImports?: boolean;
};

export type SnippetError = {
  part: string;
  /**
   * Python exception class, e.g. "AssertionError". Two values come from the harness
   * itself: "HostImport" (the code imports a host module) and "InvalidJob".
   */
  type: string;
  message: string;
  /** Line within the failing part, when known. */
  line: number | null;
  /** For an ImportError or a HostImport: the module concerned. */
  module: string | null;
};

export type SnippetResult = { stdout: string; stderr: string; error: SnippetError | null };

/** `SnippetError.type` when code imports a module that reaches the JavaScript host (rule X9). */
export const HOST_IMPORT = "HostImport";

/**
 * Defines `__run_job(job_json) -> result_json`. Everything the harness needs is
 * bound when this source runs, before any content code, so content cannot
 * change the verdict by replacing json.dumps, compile, exec or the redirects.
 */
export const PY_HARNESS = `
def __make_run_job():
    import ast, contextlib, io, json, linecache, sys, types

    dumps, loads = json.dumps, json.loads
    compile_, exec_, parse, walk = compile, exec, ast.parse, ast.walk
    Import, ImportFrom = ast.Import, ast.ImportFrom
    StringIO, getvalue = io.StringIO, io.StringIO.getvalue
    redirect_stdout, redirect_stderr = contextlib.redirect_stdout, contextlib.redirect_stderr
    ModuleType, cache, modules = types.ModuleType, linecache.cache, sys.modules
    isinstance_, str_, len_, type_ = isinstance, str, len, type
    host_modules = ("js", "pyodide", "pyodide_js", "_pyodide")

    def text(value):
        try:
            return str_(value)
        except BaseException:
            return "<message could not be shown>"

    def host_import(code):
        try:
            tree = parse(code)
        except BaseException:
            return None  # a syntax error is reported when the part is compiled
        for node in walk(tree):
            names = []
            if isinstance_(node, Import):
                names = [alias.name for alias in node.names]
            elif isinstance_(node, ImportFrom) and node.level == 0 and node.module:
                names = [node.module]
            for name in names:
                if name.split(".")[0] in host_modules:
                    return name.split(".")[0], node.lineno
        return None

    def close_host_routes():
        # Accident prevention, not a boundary: see the note at the top of py-harness.ts.
        sys.meta_path[:] = [f for f in sys.meta_path if "JsFinder" not in type_(f).__name__]
        for name in ("js", "pyodide_js"):
            modules[name] = None
        code_module = modules.get("pyodide.code")
        if code_module is not None:
            def run_js(*args, **kwargs):
                raise RuntimeError("run_js is not available to content code")
            code_module.run_js = run_js

    def run_job(job_json):
        job = loads(job_json)
        parts = job["parts"]
        out, err = StringIO(), StringIO()
        error = None

        def fail(part, kind, message, line=None, module=None):
            return {"part": part, "type": kind, "message": message, "line": line, "module": module}

        seen = set()
        for part in parts:
            if part["mode"] not in ("run", "compile"):
                error = fail(part["name"], "InvalidJob", "unknown mode: " + text(part["mode"]))
            elif part["name"] in seen:
                error = fail(part["name"], "InvalidJob", "two parts have the same name")
            seen.add(part["name"])
        if error is None and not job.get("allowHostImports"):
            for part in parts:
                found = host_import(part["code"])
                if found:
                    error = fail(part["name"], "HostImport", "imports " + found[0], found[1], found[0])
                    break
            close_host_routes()

        if error is None:
            main = ModuleType("__main__")
            modules["__main__"] = main
            namespace = main.__dict__
            for part in parts:
                filename = "<" + part["name"] + ">"
                code = part["code"]
                # Lets tracebacks and inspect.getsource() see the source of executed code.
                cache[filename] = (len_(code), None, code.splitlines(True), filename)
                try:
                    compiled = compile_(code, filename, "exec")
                    if part["mode"] == "run":
                        with redirect_stdout(out), redirect_stderr(err):
                            exec_(compiled, namespace)
                except BaseException as exc:  # includes SystemExit and KeyboardInterrupt
                    line = None
                    if isinstance_(exc, SyntaxError) and exc.filename == filename:
                        line = exc.lineno
                    tb = exc.__traceback__
                    while tb is not None:
                        if tb.tb_frame.f_code.co_filename == filename:
                            line = tb.tb_lineno
                        tb = tb.tb_next
                    module = getattr(exc, "name", None) if isinstance_(exc, ImportError) else None
                    if not isinstance_(module, str_):
                        module = None
                    error = fail(part["name"], type_(exc).__name__, text(exc), line, module)
                    break
        return dumps({"stdout": getvalue(out), "stderr": getvalue(err), "error": error})

    return run_job

__run_job = __make_run_job()
del __make_run_job
`;

/** How a stored output is compared with what Python printed: one final line break is not part of it. */
export const withoutFinalNewline = (text: string): string =>
  text.endsWith("\n") ? text.slice(0, -1) : text;
