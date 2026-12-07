import { PROBE_URL, PYODIDE_BASE, PYODIDE_PACKAGES_BASE } from "./protocol";

/**
 * The Web Worker that runs Python in the learner's browser: plain JavaScript held as a
 * string, as PY_HARNESS is, and served only by /runner/<version>/worker.mjs with the policy
 * that confines it (plan phase 2, 4.6). It imports nothing from the application; the
 * Python harness arrives in the first message. Keep it ASCII and under 104 lines: 100,
 * and the probe branch's four, which the security agent ruled on (a change to that branch
 * goes back to the security agent). Streamed output (R3) changed two lines and added none:
 * the job asks the harness to stream, and the harness sends through the function it is given.
 * numpy's wheel (W1) changed two lines and added none: its folder, and the integrity check.
 * The folder is made absolute against the worker's own address: Pyodide resolves indexURL
 * itself but joins a wheel's name to packageBaseUrl with new URL(name, base), which throws
 * for a base without an origin, and then no wheel is requested at all.
 */
export const WORKER_SOURCE = `// Runs Python in this browser. Served with its own content security policy.
const BASE = "${PYODIDE_BASE}";
const PROBE = "${PROBE_URL}";
const quiet = () => {};
const post = (message) => self.postMessage(message);
const realFetch = self.fetch.bind(self);
const check = { cache: "no-store", credentials: "omit" };
let started = false;
let pyodide = null;
let run = null; // Stays null, and no code runs, unless the self-test passed.
// Settles once the browser itself reports that the policy refused the self-test's request.
const violated = new Promise((reported) => {
  const refusal = (event) => String(event.blockedURI).endsWith("/api/health") && reported(true);
  self.addEventListener("securitypolicyviolation", refusal);
});

// The positive control: a Pyodide file answers, so a refusal is not just a dead network.
const control = () =>
  realFetch(BASE + "pyodide-lock.json", { ...check, method: "HEAD" }).then((r) => r.ok, () => false);

// The policy must be in force before any code runs: a request outside ${PYODIDE_BASE} must
// be refused, with the control before it and again after it, so that a connection that
// dropped cannot pass as a refusal; and the browser must report the refusal as the policy's
// (Chromium, Firefox and WebKit all do, in a worker; the report may come a moment after
// the request fails). Returns what to report instead of starting, or null.
async function selfTest() {
  if (!(await control())) return "failed";
  post({ type: "step", step: "control" });
  if (await realFetch("/api/health", check).then(() => true, () => false)) return "unsafe";
  post({ type: "step", step: "refused" });
  if (!(await control())) return "failed";
  const late = new Promise((unreported) => setTimeout(unreported, 2000, false));
  if (!(await Promise.race([violated, late]))) return "unsafe";
  post({ type: "step", step: "control-again" });
  return null;
}

// Counts the bytes Pyodide downloads, for the progress line. The requests are Pyodide's
// own, to the same addresses: nothing is fetched twice and the policy allows nothing new.
function counting() {
  let loaded = 0, told = 0;
  return async (input, init) => {
    const response = await realFetch(input, init);
    if (!response.ok || !response.body) return response;
    const count = (chunk, controller) => {
      loaded += chunk.byteLength;
      if (loaded - told >= 262144) post({ type: "progress", loaded: (told = loaded) });
      controller.enqueue(chunk);
    };
    return new Response(response.body.pipeThrough(new TransformStream({ transform: count })), response);
  };
}

async function boot(harness) {
  if (typeof WebAssembly !== "object") return post({ type: "unsupported" });
  const verdict = await selfTest();
  if (verdict) return post({ type: verdict, message: "The self-test did not pass" });
  self.fetch = counting();
  try {
    const { loadPyodide } = await import(BASE + "pyodide.mjs");
    pyodide = await loadPyodide({ indexURL: BASE, packageBaseUrl: new URL("${PYODIDE_PACKAGES_BASE}", self.location).href, stdout: quiet, stderr: quiet });
  } finally {
    self.fetch = realFetch;
  }
  pyodide.runPython(harness);
  run = pyodide.globals.get("__run_job");
  post({ type: "ready", version: String(pyodide.version) });
}

async function runJob(id, parts) {
  // The job is built here, from the parts alone: no other field of a message reaches Python.
  const part = ({ name, code, mode }) => ({ name: String(name), code: String(code), mode: String(mode) });
  const job = { parts: parts.map(part), stream: true };
  for (const { code, mode } of job.parts) {
    if (mode === "compile") continue;
    // The packages the code imports, as the validator loads them. Unparsable code, or a
    // package that is not served: the harness reports it.
    await pyodide.loadPackagesFromImports(code, { messageCallback: quiet, errorCallback: quiet, checkIntegrity: true }).catch(quiet);
  }
  post({ type: "loaded", id });
  const result = JSON.parse(run(JSON.stringify(job), (stream, text, cut) => post({ type: "output", id, stream: String(stream), text: String(text), cut: cut === true })));
  // The page shows far less than this and counts what it gets; this keeps the message small.
  for (const stream of ["stdout", "stderr"]) result[stream] = String(result[stream]).slice(0, 100000);
  post({ type: "result", id, result });
}

// Whatever is thrown, at once or later, ends here (handle is async for that): the page is
// never left waiting for an error it cannot see.
const fail = (error) => post({ type: "failed", message: String((error && error.message) || error).slice(0, 500) });
async function handle(message) {
  if (typeof message !== "object" || message === null) return;
  if (message.type === "init" && !started && typeof message.harness === "string") {
    started = true;
    await boot(message.harness);
  } else if (message.type === "probe" && !started) {
    started = true; // No init after a probe, so no run: a probe never shares a worker with a program.
    post({ type: "probe", results: await (await import(PROBE)).probe() });
  } else if (message.type === "run" && run && message.id >= 0 && Number.isSafeInteger(message.id) && Array.isArray(message.parts)) {
    await runJob(message.id, message.parts);
  }
}
self.onmessage = (event) => handle(event.data).catch(fail);
`;
