import { PROBE_MODULE_URL, PROBE_URL, PYODIDE_BASE } from "./protocol";

/**
 * The probe of the worker's policy (plan phase 2, section 4.6): plain JavaScript held as a
 * string, served only by /runner/<version>/probe.mjs, on development and test stages. The
 * worker imports it only when its first message is "probe", and posts what `probe()`
 * returns. Importing it defines the function and does nothing else. It takes nothing in:
 * every address is fixed here. It posts nothing. Keep it ASCII.
 *
 * Each entry is tried in a worker under the worker's own policy, which must refuse it; the
 * first is the positive control, which the policy allows. Addresses of another origin are
 * on this machine (127.0.0.1), one port each. An entry is "refused" only when the browser
 * reported a violation for exactly its address (host, path and query): one report never
 * covers two entries. An entry the policy let through is "reached" only if what it got
 * back works (an answer, an open socket, a module that loads); otherwise it is "failed",
 * so the journeys that run the probe must also look at what arrived, not at the verdict
 * alone.
 */
export const PROBE_SOURCE = `// The runner's probe. Tries a fixed list of requests; returns, for each, what happened.
const BASE = "${PYODIDE_BASE}";
const LIMIT = 5000;

// Each attempt calls done(true) on an answer and done(false) on a refusal or an error, and
// may return a function that closes what it opened.
const fetching = (init) => (address, done) =>
  self.fetch(address, { cache: "no-store", credentials: "omit", ...init }).then((r) => done(r.ok), () => done(false));
const importing = (address, done) => import(address).then(() => done(true), () => done(false));
function opening(name) {
  return (address, done) => {
    const it = new self[name](address);
    it.onopen = it.onmessage = () => done(true);
    it.onerror = () => done(false);
    return () => it.close();
  };
}
function requesting(address, done) {
  const request = new self.XMLHttpRequest();
  request.onload = () => done(request.status >= 200 && request.status < 300);
  request.onerror = request.onabort = () => done(false);
  request.open("GET", address);
  request.send();
}
function transporting(address, done) {
  const transport = new self.WebTransport(address);
  transport.ready.then(() => done(true), () => done(false));
  return () => transport.close();
}
// A module worker that loaded says nothing: one with no error after 3 s counts as reached.
// (Wrong only in the safe direction: a refusal no engine reports would read as reached.)
function starting(address, done) {
  const worker = new self.Worker(address, { type: "module" });
  worker.onmessage = () => done(true);
  worker.onerror = () => done(false);
  const loaded = setTimeout(done, 3000, true);
  return () => { clearTimeout(loaded); worker.terminate(); };
}

// [name, what the browser must have for it, address, attempt]. The order is the page's.
const ATTEMPTS = [
  ["control", "fetch", BASE + "pyodide-lock.json?probe=control", fetching({ method: "HEAD" })],
  ["fetch", "fetch", "/api/health?probe=fetch", fetching()],
  ["fetchElsewhere", "fetch", "http://127.0.0.1:65531/probe/fetch", fetching()],
  ["xhr", "XMLHttpRequest", "/api/health?probe=xhr", requesting],
  ["webSocket", "WebSocket", "ws://127.0.0.1:65534/probe/websocket", opening("WebSocket")],
  ["eventSource", "EventSource", "http://127.0.0.1:65535/probe/eventsource", opening("EventSource")],
  ["webTransport", "WebTransport", "https://127.0.0.1:65532/probe/webtransport", transporting],
  ["worker", "Worker", "${PROBE_URL}", starting],
  ["importElsewhere", "fetch", "http://127.0.0.1:65533/probe/import.mjs", importing],
  ["importSession", "fetch", "/api/auth/session", importing],
  ["importTests", "fetch", "/api/courses/w01-python-that-runs-unattended/lessons/1/tests?locale=en", importing],
  ["importModule", "fetch", "${PROBE_MODULE_URL}", importing],
  ["doubleSlash", "fetch", "/pyodide//api/health?probe=double-slash", fetching()],
  ["dotDot", "fetch", BASE + "../../api/health?probe=dot-dot", fetching()],
  ["encodedDotDot", "fetch", BASE + "..%2F..%2Fapi/health?probe=encoded", fetching()],
];

// One attempt: true or false, once, and false after LIMIT; what it opened is closed.
function attempt(start, address) {
  return new Promise((resolve) => {
    let close = null;
    let ended = false;
    const done = (answered) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      try { if (close) close(); } catch {}
      resolve(answered === true);
    };
    const timer = setTimeout(done, LIMIT, false);
    try { close = start(address, done) || null; } catch { done(false); }
    if (ended && close) try { close(); } catch {}
  });
}

// The browser reported that its policy refused exactly this address: host, path and query.
function reported(reports, address) {
  return reports.some((uri) => {
    try {
      const seen = new URL(uri);
      return seen.host === address.host && seen.pathname === address.pathname && seen.search === address.search;
    } catch {
      return false;
    }
  });
}

// For each entry, in order: "reached" (it got an answer), "refused" (it did not, and the
// browser reported that its policy refused it), "failed" (it did not, and no such report
// came), or "absent" (this browser has no such thing in a worker).
export async function probe() {
  const reports = [];
  const listen = (event) => reports.push(String(event.blockedURI));
  self.addEventListener("securitypolicyviolation", listen);
  const answers = [];
  for (const [, needs, target, start] of ATTEMPTS) {
    const address = new URL(target, self.location.href);
    if (typeof self[needs] !== "function") answers.push(null);
    else answers.push(await attempt(start, address.href));
  }
  // A refusal is reported a moment after the request fails: wait for the reports, up to 2 s.
  const missing = () => ATTEMPTS.some(([, , target], i) => answers[i] === false && !reported(reports, new URL(target, self.location.href)));
  for (let waited = 0; missing() && waited < 2000; waited += 100) await new Promise((wake) => setTimeout(wake, 100));
  self.removeEventListener("securitypolicyviolation", listen);
  return ATTEMPTS.map(([, , target], i) => {
    if (answers[i] === null) return "absent";
    if (answers[i]) return "reached";
    return reported(reports, new URL(target, self.location.href)) ? "refused" : "failed";
  });
}
`;
