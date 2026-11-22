import { PYODIDE_BASE } from "./protocol";

/**
 * The Web Worker that runs Python in the learner's browser: plain JavaScript held as a
 * string, as PY_HARNESS is, and served only by /runner/<version>/worker.mjs with the policy
 * that confines it (plan phase 2, 4.6). It imports nothing from the application; the
 * Python harness arrives in the first message. Keep it ASCII and under 100 lines.
 */
export const WORKER_SOURCE = `// Runs Python in this browser. Served with its own content security policy.
const BASE = "${PYODIDE_BASE}";
const quiet = () => {};
const post = (message) => self.postMessage(message);
let started = false;
let pyodide = null;
let run = null; // Stays null, and no code runs, unless the self-test passed.

// The policy must be in force before any code runs: a request outside ${PYODIDE_BASE} must
// be refused. A Pyodide file must answer first, so that a refusal is not just a dead network.
async function selfTest() {
  const check = { cache: "no-store", credentials: "omit" };
  const allowed = await fetch(BASE + "pyodide-lock.json", { ...check, method: "HEAD" }).then(
    (response) => response.ok,
    () => false,
  );
  const refused = await fetch("/api/health", check).then(
    () => false,
    () => true,
  );
  return allowed && refused;
}

async function init(harness) {
  if (!(await selfTest())) return post({ type: "unsafe" });
  const { loadPyodide } = await import(BASE + "pyodide.mjs");
  pyodide = await loadPyodide({ indexURL: BASE, stdout: quiet, stderr: quiet });
  pyodide.runPython(harness);
  run = pyodide.globals.get("__run_job");
  post({ type: "ready", version: String(pyodide.version) });
}

async function runJob(id, job) {
  // The packages that the parts to be executed import, as the validator loads them.
  for (const part of job.parts) {
    if (part.mode === "compile") continue;
    try {
      await pyodide.loadPackagesFromImports(part.code, {
        messageCallback: quiet,
        errorCallback: quiet,
      });
    } catch {
      // Unparsable code, or a package that is not served: the harness reports it.
    }
  }
  post({ type: "loaded", id });
  post({ type: "result", id, result: JSON.parse(run(JSON.stringify(job))) });
}

self.onmessage = (event) => {
  const message = event.data;
  const fail = (error) => {
    post({ type: "failed", message: String((error && error.message) || error).slice(0, 500) });
  };
  if (message.type === "init" && !started) {
    started = true;
    init(String(message.harness)).catch(fail);
  } else if (message.type === "run" && run) {
    runJob(message.id, message.job).catch(fail);
  }
};
`;
