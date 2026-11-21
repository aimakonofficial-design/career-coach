/**
 * For tests only: ONE Pyodide interpreter, in the test's own process, that runs many
 * harness jobs. Starting an interpreter costs seconds on a CI runner and a job costs
 * well under a millisecond, so cases that do not need isolation share one.
 *
 * Every job still gets a fresh `__main__` from the harness. What is NOT fresh between
 * jobs: `sys.modules`, built-ins, module state, the warnings registry and the files
 * written. A test whose point is isolation, a patched built-in, a compile warning,
 * a package download or a time limit uses the real pool (`PyodidePool`) instead; so
 * does everything the validator runs.
 *
 * The code run here is this repository's own test code and reviewed course content,
 * as in the validator (decision 0006). Never learner code.
 */
import { loadPyodide } from "pyodide";
import {
  PY_HARNESS,
  parseSnippetResult,
  type SnippetJob,
  type SnippetResult,
} from "@/content/py-harness";

export type Session = (job: SnippetJob) => SnippetResult;

export async function startSession(): Promise<Session> {
  const quiet = () => {};
  const pyodide = await loadPyodide({ stdout: quiet, stderr: quiet });
  pyodide.runPython(PY_HARNESS);
  const run = pyodide.globals.get("__run_job") as (job: string) => string;
  return (job) => {
    const result = parseSnippetResult(JSON.parse(run(JSON.stringify(job))));
    if (!result) throw new Error("the harness returned something that is not a result");
    return result;
  };
}
