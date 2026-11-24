/**
 * Python's own parser for rule X10, in ONE Pyodide interpreter in this process,
 * started on first use (about a second). The content's tests reach Python as data:
 * they are parsed and compiled, never executed, so this runs with --no-exec too and
 * needs neither the pool nor its time limit (docs/decisions/0006 covers running code).
 */
import { loadPyodide } from "pyodide";
import { PY_ASSERT_SCAN } from "../../src/content/assert-placement";

let scanner: Promise<(textsJson: string) => string> | undefined;

export async function parseTestsWithPython(texts: readonly string[]): Promise<unknown> {
  const quiet = () => {};
  scanner ??= loadPyodide({ stdout: quiet, stderr: quiet }).then((pyodide) => {
    pyodide.runPython(PY_ASSERT_SCAN);
    return pyodide.globals.get("__scan_tests") as (textsJson: string) => string;
  });
  const scan = await scanner.catch((error: unknown) => {
    scanner = undefined; // the next run tries again
    throw error;
  });
  return JSON.parse(scan(JSON.stringify(texts))) as unknown;
}
