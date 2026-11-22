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
   * before it left, and adds a `ChecksReport` to the result. It is the job's last part.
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
export const COMPARISON_OPERATORS = [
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
export type ComparisonOperator = (typeof COMPARISON_OPERATORS)[number];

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
     * R is "the expected value" only when `operator` is "==" and `rightIsLiteral`.
     */
    operator?: ComparisonOperator;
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
   * the job's `error`, with the type, message and line "run" gives for the same
   * tests (what is known to differ is listed in decision 0006).
   */
  checks?: ChecksReport | null;
};

/** `SnippetError.type` when code imports a module that reaches the JavaScript host (rule X9). */
export const HOST_IMPORT = "HostImport";

/**
 * Defines `__run_job(job_json) -> result_json`. The built-ins and functions the
 * harness calls by name (compile, exec, eval, getattr, repr, json.dumps, the
 * redirects, ...) are bound when this source runs, before any content code, so
 * code that replaces one of those names by accident does not change the verdict.
 * That is all it does: code that sets out to forge a result can (see `ChecksReport`).
 */
export const PY_HARNESS = `
def __make_run_job():
    import ast, contextlib, io, json, linecache, sys, types

    dumps, loads = json.dumps, json.loads
    compile_, exec_, walk, ONLY_AST = compile, exec, ast.walk, ast.PyCF_ONLY_AST
    Import, ImportFrom = ast.Import, ast.ImportFrom
    StringIO, getvalue = io.StringIO, io.StringIO.getvalue
    redirect_stdout, redirect_stderr = contextlib.redirect_stdout, contextlib.redirect_stderr
    ModuleType, cache, modules = types.ModuleType, linecache.cache, sys.modules
    isinstance_, str_, len_, type_ = isinstance, str, len, type
    host_modules = ("js", "pyodide", "pyodide_js", "_pyodide")
    import __future__
    eval_, repr_, bool_, slice_, cut = eval, repr, bool, slice, str.__getitem__
    getattr_, enumerate_, tuple_ = getattr, enumerate, tuple
    AssertionError_, literal_eval, segment = AssertionError, ast.literal_eval, ast.get_source_segment
    Module, Expression, Assert, Compare = ast.Module, ast.Expression, ast.Assert, ast.Compare
    Constant = ast.Constant
    # A single comparison, applied as Python applies it; bool() of the result is taken by the caller.
    comparisons = {
        ast.Eq: ("==", lambda a, b: a == b), ast.NotEq: ("!=", lambda a, b: a != b),
        ast.Lt: ("<", lambda a, b: a < b), ast.LtE: ("<=", lambda a, b: a <= b),
        ast.Gt: (">", lambda a, b: a > b), ast.GtE: (">=", lambda a, b: a >= b),
        ast.In: ("in", lambda a, b: a in b), ast.NotIn: ("not in", lambda a, b: a not in b),
        ast.Is: ("is", lambda a, b: a is b), ast.IsNot: ("is not", lambda a, b: a is not b),
    }
    check_nodes, Expr, Call = (Assert, ast.Try, ast.TryStar), ast.Expr, ast.Call
    future_flags = sum(getattr(__future__, name).compiler_flag for name in __future__.all_feature_names)

    def parse(code, filename="<unknown>"):
        # Not ast.parse, which looks compile up in the built-ins each time it is called.
        return compile_(code, filename, "exec", ONLY_AST, True)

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
        module = getattr_(exc, "name", None) if isinstance_(exc, ImportError) else None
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

    def prepare(code, filename):
        # Everything is compiled here, before any step runs and outside the capture of
        # output, as "run" compiles its part: a syntax error anywhere stops the part, and
        # a compile warning (which quotes the statement) is not part of the result.
        tree = parse(code, filename)
        flags = compile_(tree, filename, "exec").co_flags & future_flags

        def unit(node, mode="eval"):
            wrapped = Expression(node) if mode == "eval" else Module([node], [])
            return compile_(wrapped, filename, mode, flags, True)

        steps = []
        for index, step in enumerate_(tree.body):
            test = step.test if isinstance_(step, Assert) else None
            is_check = isinstance_(step, check_nodes) or (
                isinstance_(step, Expr) and isinstance_(step.value, Call))
            if isinstance_(test, Compare) and len_(test.ops) == 1:
                # assert L op R: both sides and the message are compiled apart, so that the
                # values can be shown. "run" reports such an assert at the comparison's line.
                right = test.comparators[0]
                run = (comparisons[type_(test.ops[0])], unit(test.left), unit(right),
                       step.msg and unit(step.msg), is_literal(right), test.lineno)
            elif index and isinstance_(step, Expr) and isinstance_(step.value, Constant):
                run = None  # does nothing; compiled on its own it would become a docstring
            else:
                run = unit(step, "exec")
            steps.append((step, is_check, run))
        return steps

    def run_step(run, namespace, values):
        if not isinstance_(run, tuple_):
            if run is not None:
                exec_(run, namespace)
            return
        # As Python runs assert L op R: L, then R, then the truth of L op R, and the
        # message only when that is false.
        (operator, compare), left, right, message, literal, _ = run
        left = eval_(left, namespace)
        right = eval_(right, namespace)
        if not bool_(compare(left, right)):
            message = () if message is None else (eval_(message, namespace),)
            values[:] = [operator, left, right, literal]
            raise AssertionError_(*message)

    def run_checks(name, code, filename, namespace, others, out, err):
        steps = prepare(code, filename)
        total = len_([1 for _, is_check, _ in steps if is_check])
        report = {"total": total, "passed": 0, "failed": None}
        for step, is_check, run in steps:
            values = []
            try:
                with redirect_stdout(out), redirect_stderr(err):
                    run_step(run, namespace, values)
            except BaseException as exc:  # includes SystemExit and KeyboardInterrupt
                # Describing the failure calls __str__ and __repr__ of the code under test;
                # what those print is not output of the run ("run" does not capture it either).
                with redirect_stdout(StringIO()), redirect_stderr(StringIO()):
                    line = run[5] if isinstance_(run, tuple_) else step.lineno
                    error = error_of(name, exc, filename, line)
                    failed = {
                        "check": report["passed"] + 1 if is_check else None,
                        "line": step.lineno,
                        "source": segment(code, step) or "",
                        "type": error["type"],
                        "message": error["message"],
                        "learnerLine": last_line(exc, others),
                    }
                    if values:
                        failed["operator"], failed["rightIsLiteral"] = values[0], values[3]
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
            elif has_checks:
                error = fail(part["name"], "InvalidJob", "a checks part must be the last part of a job")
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
                if part["mode"] == "checks":
                    # Not for the tests: a warning or a traceback printed while a check
                    # runs would quote the line of a check that passes.
                    del cache[filename]
                try:
                    if part["mode"] == "checks":
                        others = ["<" + other["name"] + ">" for other in parts if other is not part]
                        checks, error = run_checks(
                            part["name"], code, filename, namespace, others, out, err)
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
/** At most 500 characters as Python counts them. The length is tested before the text is taken apart. */
const isShown = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= 1000 &&
  (value.length <= 500 || [...value].length <= 500);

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
  // The checks part is the last part of a job: when every check passed, nothing failed.
  if (failed === null)
    return passed === total && error === null ? { total, passed, failed: null } : null;
  if (!isObject(failed) || error === null) return null;
  const { check, line, source, type, message, learnerLine, left, right, rightIsLiteral } = failed;
  const operator = COMPARISON_OPERATORS.find((name) => name === failed.operator);
  // A failing check is the one after the last that passed; a setup step has no number.
  if (check !== null && (check !== passed + 1 || check > total)) return null;
  if (!isCount(line, 1) || typeof source !== "string") return null;
  if (type !== error.type || message !== error.message) return null;
  if (learnerLine !== null && !isCount(learnerLine, 1)) return null;
  const base = { check, line, source, type: error.type, message: error.message, learnerLine };
  if ([failed.operator, left, right, rightIsLiteral].every((field) => field === undefined)) {
    return { total, passed, failed: base };
  }
  if (!operator || !isShown(left) || !isShown(right) || typeof rightIsLiteral !== "boolean")
    return null;
  return { total, passed, failed: { ...base, operator, left, right, rightIsLiteral } };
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
