// Runs content code in Pyodide, one job per message, each in a FRESH interpreter
// so that no snippet can depend on what an earlier one imported or changed.
// Plain JavaScript on purpose: worker_threads loads it without a TypeScript loader.
import { parentPort, workerData } from "node:worker_threads";
import { loadPyodide } from "pyodide";

const quiet = () => {};

parentPort.on("message", async ({ id, job }) => {
  try {
    const pyodide = await loadPyodide({ stdout: quiet, stderr: quiet });
    const source = job.parts.map((part) => part.code).join("\n");
    // Fetches packages the code imports (numpy, sqlite3, ...) if Pyodide ships them.
    await pyodide.loadPackagesFromImports(source, { messageCallback: quiet, errorCallback: quiet });
    pyodide.runPython(workerData.harness);
    const run = pyodide.globals.get("__run_job");
    parentPort.postMessage({ id, result: JSON.parse(run(JSON.stringify(job))) });
  } catch (error) {
    parentPort.postMessage({ id, crash: String(error && error.message ? error.message : error) });
  }
});
