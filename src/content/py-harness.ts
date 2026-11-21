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
  /**
   * "compile" checks syntax only and never executes the code. "checks" runs an
   * exercise's tests one top-level statement at a time, in the namespace the parts
   * before it left, and adds a `ChecksReport` to the result; a job has at most one.
   */
  mode: "run" | "compile" | "checks";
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

/** The operators of a single comparison, as `ChecksReport` names them. */
export const COMPARISON_OPS = [
  "==",
  "!=",
  "<",
  "<=",
  ">",
  ">=",
  "in",
  "not in",
  "is",
  "is not",
] as const;
export type ComparisonOp = (typeof COMPARISON_OPS)[number];

/**
 * What a "checks" part found. A top-level statement of the tests that is an
 * `assert`, a `try` statement or a bare call is a check, numbered from 1; every
 * other statement is setup. Execution stops at the first statement that raises.
 *
 * Not proof of anything: the code under test runs in the interpreter that writes
 * this report and can make it say what it likes (plan section 4.5).
 */
export type ChecksReport = {
  /** Checks in the tests. */
  total: number;
  passed: number;
  failed: null | {
    /** 1-based; null when a setup step raised. */
    check: number | null;
    /** Where the failing statement starts in the tests. */
    line: number;
    /** The statement's own text. */
    source: string;
    /** "AssertionError", "TypeError", "SystemExit", ... */
    type: string;
    message: string;
    /** Innermost line in the code under test (the job's other parts), when the traceback has one. */
    learnerLine: number | null;
    /**
     * The next four come together, and only for an `assert` whose test is one
     * comparison (`assert L op R`, not a chain) that was false: the operator as
     * written in Python; `repr` of both sides, each at most 500 characters ("…"
     * ends a cut one); and whether R is a literal by `ast.literal_eval`'s rules.
     * R is "the expected value" only when `op` is "==" and `rightIsLiteral`.
     */
    op?: ComparisonOp;
    left?: string;
    right?: string;
    rightIsLiteral?: boolean;
  };
};

export type SnippetResult = {
  stdout: string;
  stderr: string;
  error: SnippetError | null;
  /**
   * Present when the job has a "checks" part. Null when that part did not run:
   * an earlier part failed, or the tests do not compile. A failed step is also
   * the job's `error`, with the same type and message as "run" would give.
   */
  checks?: ChecksReport | null;
};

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
    import __future__
    eval_, repr_, bool_, sum_, zip_, slice_, cut = eval, repr, bool, sum, zip, slice, str.__getitem__
    AssertionError_, literal_eval, segment = AssertionError, ast.literal_eval, ast.get_source_segment
    Module, Expression, Assert, Compare = ast.Module, ast.Expression, ast.Assert, ast.Compare
    # A single comparison, applied as Python applies it; bool() of the result is taken by the caller.
    comparisons = {
        ast.Eq: ("==", lambda a, b: a == b), ast.NotEq: ("!=", lambda a, b: a != b),
        ast.Lt: ("<", lambda a, b: a < b), ast.LtE: ("<=", lambda a, b: a <= b),
        ast.Gt: (">", lambda a, b: a > b), ast.GtE: (">=", lambda a, b: a >= b),
        ast.In: ("in", lambda a, b: a in b), ast.NotIn: ("not in", lambda a, b: a not in b),
        ast.Is: ("is", lambda a, b: a is b), ast.IsNot: ("is not", lambda a, b: a is not b),
    }
    check_nodes, Expr, Call = (Assert, ast.Try, ast.TryStar), ast.Expr, ast.Call
    future_flags = sum_(getattr(__future__, name).compiler_flag for name in __future__.all_feature_names)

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

    def last_line(exc, filenames, line=None):
        tb = exc.__traceback__
        while tb is not None:
            if tb.tb_frame.f_code.co_filename in filenames:
                line = tb.tb_lineno
            tb = tb.tb_next
        return line

    def fail(part, kind, message, line=None, module=None):
        return {"part": part, "type": kind, "message": message, "line": line, "module": module}

    def error_of(name, exc, filename, line=None):
        if isinstance_(exc, SyntaxError) and exc.filename == filename:
            line = exc.lineno
        module = getattr(exc, "name", None) if isinstance_(exc, ImportError) else None
        if not isinstance_(module, str_):
            module = None
        return fail(name, type_(exc).__name__, text(exc), last_line(exc, (filename,), line), module)

    def show(value):
        try:
            shown = cut(repr_(value), slice_(None))  # a plain str, whatever __repr__ returned
        except BaseException:
            return "<repr could not be shown>"
        return shown if len_(shown) <= 500 else cut(shown, slice_(499)) + "\u2026"

    def is_literal(node):
        try:
            literal_eval(node)
            return True
        except BaseException:
            return False

    def run_step(step, filename, flags, namespace, values):
        test = getattr(step, "test", None)
        if not (isinstance_(step, Assert) and isinstance_(test, Compare) and len_(test.ops) == 1):
            exec_(compile_(Module([step], []), filename, "exec", flags, True), namespace)
            return

        def value(node):
            return eval_(compile_(Expression(node), filename, "eval", flags, True), namespace)

        # assert L op R, as Python runs it: L, then R, then the truth of L op R, and the
        # message only when that is false. Done by hand so that both values can be shown.
        op, compare = comparisons[type_(test.ops[0])]
        left = value(test.left)
        right = value(test.comparators[0])
        if not bool_(compare(left, right)):
            message = () if step.msg is None else (value(step.msg),)
            values[:] = [op, left, right, is_literal(test.comparators[0])]
            raise AssertionError_(*message)

    def run_checks(name, code, filename, namespace, others):
        # Compiling the whole text first finds every syntax error before any step runs.
        flags = compile_(code, filename, "exec").co_flags & future_flags
        steps = parse(code, filename).body
        numbered = [isinstance_(step, check_nodes)
                    or (isinstance_(step, Expr) and isinstance_(step.value, Call)) for step in steps]
        report = {"total": sum_(numbered), "passed": 0, "failed": None}
        for step, is_check in zip_(steps, numbered):
            values = []
            try:
                run_step(step, filename, flags, namespace, values)
            except BaseException as exc:  # includes SystemExit and KeyboardInterrupt
                error = error_of(name, exc, filename, step.lineno)
                failed = {
                    "check": report["passed"] + 1 if is_check else None,
                    "line": step.lineno,
                    "source": segment(code, step) or "",
                    "type": error["type"],
                    "message": error["message"],
                    "learnerLine": last_line(exc, others),
                }
                if values:
                    failed["op"], failed["rightIsLiteral"] = values[0], values[3]
                    failed["left"], failed["right"] = show(values[1]), show(values[2])
                report["failed"] = failed
                return report, error
            report["passed"] += is_check
        return report, None

    def run_job(job_json):
        job = loads(job_json)
        parts = job["parts"]
        out, err = StringIO(), StringIO()
        error = None

        seen = set()
        has_checks = False
        for part in parts:
            if part["mode"] not in ("run", "compile", "checks"):
                error = fail(part["name"], "InvalidJob", "unknown mode: " + text(part["mode"]))
            elif part["name"] in seen:
                error = fail(part["name"], "InvalidJob", "two parts have the same name")
            elif part["mode"] == "checks" and has_checks:
                error = fail(part["name"], "InvalidJob", "a job can have one checks part only")
            seen.add(part["name"])
            has_checks = has_checks or part["mode"] == "checks"
        checks = None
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
                    if part["mode"] == "checks":
                        others = ["<" + other["name"] + ">" for other in parts if other is not part]
                        with redirect_stdout(out), redirect_stderr(err):
                            checks, error = run_checks(part["name"], code, filename, namespace, others)
                    else:
                        compiled = compile_(code, filename, "exec")
                        if part["mode"] == "run":
                            with redirect_stdout(out), redirect_stderr(err):
                                exec_(compiled, namespace)
                except BaseException as exc:  # includes SystemExit and KeyboardInterrupt
                    error = error_of(part["name"], exc, filename)
                if error is not None:
                    break
        result = {"stdout": getvalue(out), "stderr": getvalue(err), "error": error}
        if has_checks:
            result["checks"] = checks
        return dumps(result)

    return run_job

__run_job = __make_run_job()
del __make_run_job
`;

/** How a stored output is compared with what Python printed: one final line break is not part of it. */
export const withoutFinalNewline = (text: string): string =>
  text.endsWith("\n") ? text.slice(0, -1) : text;

type Fields = Record<string, unknown>;
const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown, least = 0): value is number =>
  Number.isSafeInteger(value) && (value as number) >= least;
const isShown = (value: unknown): value is string =>
  typeof value === "string" && (value.length <= 500 || [...value].length <= 500);

function parseError(value: unknown): SnippetError | null {
  if (!isObject(value)) return null;
  const { part, type, message, line, module } = value;
  if (typeof part !== "string" || typeof type !== "string" || typeof message !== "string")
    return null;
  if (line !== null && !isCount(line)) return null;
  if (module !== null && typeof module !== "string") return null;
  return { part, type, message, line, module };
}

function parseChecks(value: unknown, error: SnippetError | null): ChecksReport | null {
  if (!isObject(value)) return null;
  const { total, passed, failed } = value;
  if (!isCount(total) || !isCount(passed) || passed > total) return null;
  if (failed === null) return passed === total ? { total, passed, failed: null } : null;
  if (!isObject(failed) || error === null) return null;
  const { check, line, source, type, message, learnerLine, op, left, right, rightIsLiteral } =
    failed;
  // A failing check is the one after the last that passed; a setup step has no number.
  if (check !== null && (check !== passed + 1 || check > total)) return null;
  if (!isCount(line, 1) || typeof source !== "string") return null;
  if (type !== error.type || message !== error.message) return null;
  if (learnerLine !== null && !isCount(learnerLine, 1)) return null;
  const base = { check, line, source, type: error.type, message: error.message, learnerLine };
  if ([op, left, right, rightIsLiteral].every((field) => field === undefined)) {
    return { total, passed, failed: base };
  }
  const known = COMPARISON_OPS.find((name) => name === op);
  if (!known || !isShown(left) || !isShown(right) || typeof rightIsLiteral !== "boolean")
    return null;
  return { total, passed, failed: { ...base, op: known, left, right, rightIsLiteral } };
}

/**
 * Reads what `__run_job` returned (after `JSON.parse`). The value is untrusted:
 * the code that was run shares the interpreter and can return anything. Only the
 * exact shape is accepted, and a new object with the known fields is built; null
 * means it was not a result. A valid shape says nothing about its truth.
 */
export function parseSnippetResult(value: unknown): SnippetResult | null {
  if (!isObject(value)) return null;
  const { stdout, stderr } = value;
  if (typeof stdout !== "string" || typeof stderr !== "string") return null;
  if (value.error === undefined) return null;
  const error = value.error === null ? null : parseError(value.error);
  if (value.error !== null && error === null) return null;
  if (value.checks === undefined) return { stdout, stderr, error };
  if (value.checks === null) return { stdout, stderr, error, checks: null };
  const checks = parseChecks(value.checks, error);
  return checks && { stdout, stderr, error, checks };
}
