// @ts-check
// Runs ONE job of content code in a fresh Pyodide interpreter, then the thread
// is thrown away: nothing a job schedules or changes can touch a later job.
// Plain JavaScript on purpose: worker_threads loads it without a TypeScript loader.
import { createRequire } from "node:module";
import { parentPort, workerData } from "node:worker_threads";
import { loadPyodide } from "pyodide";

const quiet = () => {};

// Pyodide implements os.system() by starting a real shell on the host. Content code
// has no business starting processes, so the calls are switched off in this thread
// before any content runs. This prevents accidents; it is not a security boundary.
const childProcess = createRequire(import.meta.url)("node:child_process");
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  childProcess[name] = () => {
    throw new Error("content code may not start processes");
  };
}

try {
  const { job, harness } = workerData;
  const pyodide = await loadPyodide({ stdout: quiet, stderr: quiet });
  // Fetch the packages (numpy, sqlite3, ...) that the parts to be executed import. Per
  // part, so that a syntax error in one part does not hide the imports of another.
  for (const part of job.parts) {
    if (part.mode === "compile") continue;
    try {
      await pyodide.loadPackagesFromImports(part.code, {
        messageCallback: quiet,
        errorCallback: quiet,
      });
    } catch {
      // Unparsable code: the harness reports the syntax error.
    }
  }
  pyodide.runPython(harness);
  const run = pyodide.globals.get("__run_job");
  parentPort?.postMessage({ ready: true }); // start-up is over: the time limit starts now
  parentPort?.postMessage({ result: JSON.parse(run(JSON.stringify(job))) });
} catch (error) {
  parentPort?.postMessage({ crash: String(error instanceof Error ? error.message : error) });
}
