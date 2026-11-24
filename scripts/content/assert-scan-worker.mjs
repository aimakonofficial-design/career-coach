// @ts-check
// Rule X10: parses exercise tests with Python's own parser in a thread of its own, so an
// interpreter that cannot load or that dies cannot take the validator down with it.
// Nothing in the tests is executed (src/content/assert-placement.ts). One answer is
// posted per text, so the parent knows which text was being parsed if the thread dies.
// Plain JavaScript on purpose: worker_threads loads it without a TypeScript loader.
import { parentPort, workerData } from "node:worker_threads";
import { loadPyodide } from "pyodide";

const quiet = () => {};
const { scanner, texts, indexURL } = workerData;
// Not caught here: any failure, also a rejection inside Pyodide, ends this thread only.
const pyodide = await loadPyodide({ stdout: quiet, stderr: quiet, ...(indexURL && { indexURL }) });
pyodide.runPython(scanner);
const scan = pyodide.globals.get("__scan_tests");
parentPort?.postMessage({ ready: true });
for (const text of texts) {
  parentPort?.postMessage({ scan: JSON.parse(scan(JSON.stringify([text])))[0] });
}
