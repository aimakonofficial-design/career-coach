/**
 * Rule X10 (owner decision 2026-11-22, docs/decisions/0013 item 5; phase 2 item VA1):
 * every `assert` in an exercise's tests is a top-level statement. The harness
 * (py-harness.ts, mode "checks") counts and reports only the top-level statements of
 * the tests, so an assert inside a block is never a check a learner sees.
 *
 * The tests are read by Python's own parser, the call the harness makes, so the rule
 * and the harness cannot disagree about what is top-level. Parsing runs nothing from
 * the tests. It runs with and without --no-exec. A hand-raised `AssertionError` is not
 * this rule's concern (docs/decisions/0014 item 5).
 */
import type { Finding } from "./findings";
import type { ContentTree } from "./tree";

/** One block around an assert: [clause, the statement it belongs to or null, line]. */
export type TestsLevel = [clause: string, owner: string | null, line: number];
export type TestsScan =
  /** `asserts`: top-level asserts. `within`: innermost block first. */
  | { asserts: number; nested: { line: number; within: TestsLevel[] }[] }
  | { error: { type: string; message: string; line: number | null } };
/** Parses each text with Python; answers one scan per text, unchecked. */
export type ParseTests = (texts: readonly string[]) => Promise<unknown>;

/**
 * Defines `__scan_tests(texts_json) -> scans_json`. Each text is parsed and compiled
 * as the harness's `prepare` does (compile with PyCF_ONLY_AST, then compile the tree);
 * no statement of it is executed.
 */
export const PY_ASSERT_SCAN = `
def __make_scan_tests():
    import ast, json, re, warnings

    defs = {"FunctionDef": "def", "AsyncFunctionDef": "async def", "ClassDef": "class"}
    clauses = {"orelse": "else", "finalbody": "finally"}

    def is_elif(lines, node):
        # Read on the statement's own line only (its offset counts UTF-8 bytes): slicing
        # the whole text for each if made a chain of n elifs cost n squared (issue #96).
        line = lines[node.lineno - 1] if node.lineno <= len(lines) else ""
        return line.encode()[node.col_offset:].startswith(b"elif")

    def blocks(lines, node):
        # The blocks of statements that node holds, each with the level it adds to the
        # place of an assert inside: (clause, owner, line), or None for no level.
        kind, line = type(node).__name__, node.lineno
        if kind in defs:
            return [((defs[kind] + " " + node.name, None, line), node.body)]
        if kind == "If":
            word = "elif" if is_elif(lines, node) else "if"
            orelse = node.orelse
            chained = len(orelse) == 1 and isinstance(orelse[0], ast.If) and is_elif(lines, orelse[0])
            return [((word, None, line), node.body), (None if chained else ("else", word, line), orelse)]
        if kind in ("Try", "TryStar"):
            star = "*" if kind == "TryStar" else ""
            return ([(("try", None, line), node.body)]
                    + [(("except" + star, None, h.lineno), h.body) for h in node.handlers]
                    + [(("else", "try", line), node.orelse), (("finally", "try", line), node.finalbody)])
        if kind == "Match":
            return [(("case", None, case.pattern.lineno), case.body) for case in node.cases]
        # for, async for, while, with, async with, and any statement a later Python adds.
        word = {"AsyncFor": "async for", "AsyncWith": "async with"}.get(kind, kind.lower())
        return [((word, None, line) if field == "body" else (clauses.get(field, field), word, line), value)
                for field, value in ast.iter_fields(node)
                if isinstance(value, list) and value and isinstance(value[0], ast.stmt)]

    def find(lines, body, path, nested):
        for node in body:
            if isinstance(node, ast.Assert):
                if path:
                    nested.append({"line": node.lineno, "within": [list(level) for level in reversed(path)]})
                continue
            for level, inner in blocks(lines, node):
                find(lines, inner, path + [level] if level else path, nested)

    def scan(text):
        # Any failure, also RecursionError on a hostile text, is an answer for this text.
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                tree = compile(text, "<tests>", "exec", ast.PyCF_ONLY_AST, True)
                compile(tree, "<tests>", "exec", 0, True)
            nested = []
            # Split as Python counts lines: at \\r\\n, \\r and \\n only.
            find(re.split("\\r\\n|\\r|\\n", text), tree.body, [], nested)
            top = sum(1 for node in tree.body if isinstance(node, ast.Assert))
            every = sum(1 for node in ast.walk(tree) if isinstance(node, ast.Assert))
            if top + len(nested) != every:
                raise RuntimeError("the scan missed an assert")  # a fault here, not in the content
            return {"asserts": top, "nested": nested}
        except BaseException as exc:
            syntax = isinstance(exc, SyntaxError)
            message = exc.msg if syntax else exc
            return {"error": {"type": type(exc).__name__, "message": str(message),
                              "line": exc.lineno if syntax else None}}

    return lambda texts_json: json.dumps([scan(text) for text in json.loads(texts_json)])

__scan_tests = __make_scan_tests()
del __make_scan_tests
`;

type Fields = Record<string, unknown>;
const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isLine = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 1;
const isLevel = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.length === 3 &&
  typeof value[0] === "string" &&
  (value[1] === null || typeof value[1] === "string") &&
  isLine(value[2]);

function isScan(value: unknown): value is TestsScan {
  if (!isObject(value)) return false;
  if (isObject(value.error)) {
    const { type, message, line } = value.error;
    return (
      typeof type === "string" && typeof message === "string" && (line === null || isLine(line))
    );
  }
  const { asserts, nested } = value;
  return (
    Number.isSafeInteger(asserts) &&
    Number(asserts) >= 0 &&
    Array.isArray(nested) &&
    nested.every(
      (entry) =>
        isObject(entry) &&
        isLine(entry.line) &&
        Array.isArray(entry.within) &&
        entry.within.length > 0 &&
        entry.within.every(isLevel),
    )
  );
}

/** Checks what the parser answered: exactly `count` scans of the known shape. */
export function readScans(value: unknown, count: number): TestsScan[] {
  if (!Array.isArray(value) || value.length !== count || !value.every(isScan)) {
    throw new Error("the parser's answer is not the shape of a scan");
  }
  return value;
}

const level = ([clause, owner, line]: TestsLevel) =>
  owner === null ? `"${clause}" at line ${line}` : `"${clause}" of the "${owner}" at line ${line}`;

const nestedMessage = (line: number, within: TestsLevel[], count: number) =>
  `tests line ${line}: ${count === 1 ? "an assert" : `${count} asserts`} inside ` +
  `${within.map(level).join(", inside ")}. ` +
  "Inside a block an assert is not a check of its own: it gets no number in " +
  '"check n of m" and its two values are never shown; a failure is reported against the ' +
  "top-level statement that was running (the whole block, or the call to a helper). " +
  "Make every assert a top-level statement. To check that code raises, define a helper " +
  "that calls it and returns what happened, and assert on its result at the top level " +
  '(the "outcome" helper, docs/content-spec.md section 5)';

/** Above this many characters, tests are an error and are not parsed, so parsing cost is bounded. */
export const TESTS_CHAR_LIMIT = 100_000;

/** `label` starts the message: "lesson 3", or "the landing exercise". */
type Place = { course: string | null; file: string; at: string; label: string; tests: string };

/**
 * X10 for every exercise's tests in every locale (runtime "torch" included: they are
 * parsed, never run), and for the landing exercise's. `checked` is how many tests were
 * checked, or null when the parser failed, which is itself an error: the rule never
 * passes without running.
 */
export async function assertPlacementRules(
  tree: ContentTree,
  parse: ParseTests,
): Promise<{ findings: Finding[]; checked: number | null }> {
  const places: Place[] = tree.courses.flatMap((entry) =>
    Object.entries(entry.screens).flatMap(([locale, screens]) =>
      (screens ?? []).flatMap((screen, index) => {
        const tests = screen.exercise?.tests;
        const file = `courses/${entry.id}/screens.${locale}.json`;
        const at = `/${index}/exercise/tests`;
        const label = `lesson ${index + 1}`;
        return tests === undefined ? [] : [{ course: entry.id, file, at, label, tests }];
      }),
    ),
  );
  // The landing exercise's tests (plan section 7.8), in every locale.
  for (const [locale, landing] of Object.entries(tree.landing ?? {})) {
    const file = `landing/exercise.${locale}.json`;
    places.push({
      course: null,
      file,
      at: "/tests",
      label: "the landing exercise",
      tests: landing.tests,
    });
  }
  if (places.length === 0) return { findings: [], checked: 0 };
  // Translations normally carry the same tests (rule S2): each text is parsed once.
  const within = (text: string) => text.length <= TESTS_CHAR_LIMIT;
  const texts = [...new Set(places.map((place) => place.tests))].filter(within);
  let scans: Map<string, TestsScan>;
  try {
    const answer = texts.length === 0 ? [] : readScans(await parse(texts), texts.length);
    scans = new Map(texts.map((text, i) => [text, answer[i]!]));
  } catch (error) {
    // A Python failure arrives as a traceback, whose last line names the exception.
    const lines = String(error instanceof Error ? error.message : error)
      .trim()
      .split("\n");
    const reason = lines[0]!.startsWith("Traceback") ? lines.at(-1)! : lines[0]!;
    const message = `the tests could not be parsed with Python, so rule X10 (top-level asserts) did not run: ${reason}`;
    return {
      findings: [{ level: "error", rule: "X10", course: null, file: null, message }],
      checked: null,
    };
  }

  const findings: Finding[] = [];
  for (const { course, file, at, label, tests } of places) {
    const scan = scans.get(tests);
    const add = (message: string) =>
      findings.push({
        level: "error",
        rule: "X10",
        course,
        file,
        at,
        message: `${label}${message}`,
      });
    if (!scan) {
      const size = tests.length.toLocaleString("en");
      add(
        `: the tests are ${size} characters long; the limit is ${TESTS_CHAR_LIMIT.toLocaleString("en")}. ` +
          "They were not parsed. Shorten them",
      );
    } else if ("error" in scan) {
      const { type, message, line } = scan.error;
      const where = line === null ? "" : `, tests line ${line}`;
      add(
        `: the tests could not be parsed (${type}: ${message}${where}), so no check can be counted. Fix the tests`,
      );
    } else {
      // Asserts in the same place (two on one line) are one finding, with their number.
      const same = new Map<string, { line: number; within: TestsLevel[]; count: number }>();
      for (const { line, within } of scan.nested) {
        const key = JSON.stringify([line, within]);
        const entry = same.get(key) ?? { line, within, count: 0 };
        entry.count += 1;
        same.set(key, entry);
      }
      for (const { line, within, count } of same.values()) {
        add(`, ${nestedMessage(line, within, count)}`);
      }
    }
  }
  return { findings, checked: places.length };
}
