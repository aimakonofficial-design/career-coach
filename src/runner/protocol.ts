/**
 * What the page and the runner's worker say to each other (plan phase 2, section 4.2).
 * The worker is plain JavaScript text and cannot import this file: it is the page's side
 * of the agreement, and src/runner/worker-source.ts is the other.
 */
import {
  parseSnippetResult,
  STREAM_CAP,
  type SnippetPart,
  type SnippetResult,
} from "@/content/py-harness";

/** The installed Pyodide. scripts/pyodide/core-files.json must name the same one (a test). */
export const PYODIDE_VERSION = "314.0.8";
/** Where the core files are served from; the only place the worker may fetch. */
export const PYODIDE_BASE = `/pyodide/${PYODIDE_VERSION}/`;
/**
 * Where the wheels are served from (plan item W1): the `dir` of core-files.json's
 * `packages`, a hash of the wheels' names and SHA-256s, so it changes when they do (a test).
 */
export const PYODIDE_PACKAGES_BASE = `${PYODIDE_BASE}packages-9f5c280d0bd29d7e/`;
/** What the served wheels provide to `import` (a test reads the lock file). */
export const SERVED_IMPORTS: readonly string[] = ["numpy"];
/**
 * The served package a run could not import, or null. A wheel that does not load (the
 * network dropped, or the browser refused bytes that are not the lock file's) leaves the
 * program's `import` with ModuleNotFoundError; the page then says what to do (W1).
 */
export function servedImportNotLoaded(
  error: { type: string; module: string | null } | null,
): string | null {
  if (error?.type !== "ModuleNotFoundError" || error.module === null) return null;
  return SERVED_IMPORTS.includes(error.module) ? error.module : null;
}
/** The worker's script, served with its own content security policy. */
export const WORKER_URL = `/runner/${PYODIDE_VERSION}/worker.mjs`;
/** The probe script (plan 4.6), imported by a worker whose first message is "probe". */
export const PROBE_URL = `/runner/${PYODIDE_VERSION}/probe.mjs`;
/**
 * A real module on this site, outside the folders the worker's policy allows: the probe's
 * same-origin import that would load if the policy did not stop it (development and test).
 */
export const PROBE_MODULE_URL = "/dev-probe/module.mjs";

/** The harness's job is built by the worker from `parts` alone: nothing else is sent. */
export type ToWorker =
  /** The first message: the Python harness. The worker tests itself, then loads Pyodide. */
  | { type: "init"; harness: string }
  | { type: "run"; id: number; parts: SnippetPart[] }
  /** The first and only message to a worker started for the probe, on /dev/runner only. */
  | { type: "probe" };

/** The probe's fixed list, in its order (src/runner/probe-source.ts has the addresses). */
export const PROBE_ATTEMPTS = [
  "control",
  "fetch",
  "fetchElsewhere",
  "xhr",
  "webSocket",
  "eventSource",
  "webTransport",
  "worker",
  "importElsewhere",
  "importSession",
  "importTests",
  "importModule",
  "doubleSlash",
  "dotDot",
  "encodedDotDot",
] as const;
export type ProbeAttempt = (typeof PROBE_ATTEMPTS)[number];
/**
 * What happened to one attempt: it got an answer; it did not, and the browser reported that
 * its policy refused it; it did not, with no such report; or the browser has no such thing.
 */
export const PROBE_VERDICTS = ["reached", "refused", "failed", "absent"] as const;
export type ProbeVerdict = (typeof PROBE_VERDICTS)[number];

/** The probe worker's one message: a verdict for each attempt, in order, or null. */
export function parseProbeMessage(data: unknown): ProbeVerdict[] | null {
  if (!isObject(data) || data.type !== "probe" || Object.keys(data).length !== 2) return null;
  const { results } = data;
  if (!Array.isArray(results) || results.length !== PROBE_ATTEMPTS.length) return null;
  const verdicts = results.map((value) => PROBE_VERDICTS.find((verdict) => verdict === value));
  return verdicts.every((verdict): verdict is ProbeVerdict => verdict !== undefined)
    ? verdicts
    : null;
}

/**
 * What the worker's "progress" counts up to: the bytes of the files Pyodide fetches while
 * it loads (the wasm, the standard library and the lock file), as they are after the
 * browser has unpacked them. It is for a percentage only: it is about twice what travels
 * over the network, and must not be shown as the size of the download. A test compares
 * it with the installed files.
 */
export const PYODIDE_LOAD_BYTES = 12_262_519;

/** The self-test, in the order it must happen: control, a refused request, control again. */
export const SELF_TEST_STEPS = ["control", "refused", "control-again"] as const;
export type SelfTestStep = (typeof SELF_TEST_STEPS)[number];

export type FromWorker =
  | { type: "step"; step: SelfTestStep }
  /** Bytes of Pyodide downloaded so far. */
  | { type: "progress"; loaded: number }
  | { type: "ready"; version: string }
  /** The self-test failed: the policy is not in force here. The worker runs no code. */
  | { type: "unsafe" }
  /** This browser has no WebAssembly in a worker. Final: code runs nowhere else. */
  | { type: "unsupported" }
  | { type: "failed"; message: string }
  /** The packages a job imports are loaded: the time limit for running starts now. */
  | { type: "loaded"; id: number }
  /** What the program wrote, as it wrote it (R3). `cut`: the worker keeps no more of this stream. */
  | { type: "output"; id: number; stream: OutputStream; text: string; cut: boolean }
  /** `result` is null when what the worker sent was not a result, or was over the limits. */
  | { type: "result"; id: number; result: SnippetResult | null };

export const OUTPUT_STREAMS = ["stdout", "stderr"] as const;
export type OutputStream = (typeof OUTPUT_STREAMS)[number];
/** The harness keeps STREAM_CAP characters of a stream; JavaScript counts an astral one as two. */
export const MAX_OUTPUT_TEXT = 2 * STREAM_CAP;

/** One message, and all the messages of one run, may hold this much (plan 4.2, "Output"). */
export const MAX_MESSAGE_SIZE = 1_000_000;
/** Limits on a result's fields, applied before it is parsed: texts are cut, the rest refused. */
const MAX = { text: 20_000, name: 200, line: 1_000_000, checks: 200 };

/**
 * Roughly how much a message holds: strings by length, everything else by item. It stops
 * counting once past `limit`, and anything that is not text, a number, a plain object or
 * an array (a buffer, a map) counts as over it.
 */
export function sizeOf(value: unknown, limit = MAX_MESSAGE_SIZE, depth = 0): number {
  if (typeof value === "string") return value.length;
  if (typeof value !== "object" || value === null) return 8;
  const proto: unknown = Object.getPrototypeOf(value);
  const plain = proto === Object.prototype || proto === Array.prototype || proto === null;
  if (!plain || depth > 8 || (Array.isArray(value) && value.length > limit)) return limit + 1;
  let size = 8;
  for (const key in value) {
    size += key.length + sizeOf((value as Record<string, unknown>)[key], limit - size, depth + 1);
    if (size > limit) break;
  }
  return size;
}

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const within = (value: unknown, most: number) =>
  value === undefined || value === null || (typeof value === "string" && value.length <= most);
const upTo = (value: unknown, most: number) =>
  value === undefined || value === null || (typeof value === "number" && value <= most);

const cut = (holder: Record<string, unknown>, key: string): Record<string, unknown> =>
  typeof holder[key] === "string" ? { ...holder, [key]: holder[key].slice(0, MAX.text) } : holder;

/**
 * The result with its long texts cut: an exception's message and a failing statement. One
 * long text must not make a whole result unreadable. The error's message and the failed
 * check's are cut alike, so they still agree. Anything that is not text is left as it is.
 */
function capped(result: unknown): unknown {
  if (!isObject(result)) return result;
  const error = isObject(result.error) ? cut(result.error, "message") : result.error;
  const { checks } = result;
  if (!isObject(checks) || !isObject(checks.failed)) return { ...result, error };
  const failed = cut(cut(checks.failed, "message"), "source");
  return { ...result, error, checks: { ...checks, failed } };
}

/** A result's names and counts are inside the limits; its shape is parseSnippetResult's to judge. */
function bounded(result: unknown): boolean {
  if (!isObject(result)) return false;
  const error = isObject(result.error) ? result.error : {};
  const checks = isObject(result.checks) ? result.checks : {};
  const failed = isObject(checks.failed) ? checks.failed : {};
  return (
    [error.part, error.type, error.module, failed.type].every((text) => within(text, MAX.name)) &&
    [error.line, failed.line, failed.learnerLine].every((line) => upTo(line, MAX.line)) &&
    upTo(checks.total, MAX.checks)
  );
}

/**
 * Reads a message from the worker. It is untrusted: the learner's code runs in the worker
 * and can post anything. Only the exact shapes are accepted and a new object is built;
 * null means it was not a message. Every string in it is to be shown as text only.
 */
export function parseWorkerMessage(data: unknown): FromWorker | null {
  if (!isObject(data) || sizeOf(data) > MAX_MESSAGE_SIZE) return null;
  const { type, id, version, message, result, step, loaded, stream, text, cut } = data;
  if (type === "unsafe" || type === "unsupported") return { type };
  if (type === "step") {
    const known = SELF_TEST_STEPS.find((name) => name === step);
    return known ? { type, step: known } : null;
  }
  if (type === "progress") {
    return isId(loaded) && loaded <= 1e9 ? { type, loaded } : null;
  }
  if (type === "ready") {
    return typeof version === "string" && version.length <= 40 ? { type, version } : null;
  }
  if (type === "failed") {
    return typeof message === "string" ? { type, message: message.slice(0, 500) } : null;
  }
  if (!isId(id)) return null;
  if (type === "loaded") return { type, id };
  if (type === "output") {
    // Exactly its five fields; an oversized text drops the whole message, never a part of it.
    const known = OUTPUT_STREAMS.find((name) => name === stream);
    if (!known || Object.keys(data).length !== 5 || typeof cut !== "boolean") return null;
    if (typeof text !== "string" || text.length > MAX_OUTPUT_TEXT) return null;
    return { type, id, stream: known, text, cut };
  }
  if (type !== "result") return null;
  return { type, id, result: bounded(result) ? parseSnippetResult(capped(result)) : null };
}
