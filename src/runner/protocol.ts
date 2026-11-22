/**
 * What the page and the runner's worker say to each other (plan phase 2, section 4.2).
 * The worker is plain JavaScript text and cannot import this file: it is the page's side
 * of the agreement, and src/runner/worker-source.ts is the other.
 */
import { parseSnippetResult, type SnippetJob, type SnippetResult } from "@/content/py-harness";

/** The installed Pyodide. scripts/pyodide/core-files.json must name the same one (a test). */
export const PYODIDE_VERSION = "314.0.8";
/** Where the core files are served from; the only place the worker may fetch. */
export const PYODIDE_BASE = `/pyodide/${PYODIDE_VERSION}/`;
/** The worker's script, served with its own content security policy. */
export const WORKER_URL = `/runner/${PYODIDE_VERSION}/worker.mjs`;

export type ToWorker =
  /** The first message: the Python harness. The worker tests itself, then loads Pyodide. */
  { type: "init"; harness: string } | { type: "run"; id: number; job: SnippetJob };

export type FromWorker =
  | { type: "ready"; version: string }
  /** The self-test failed: the policy is not in force here. The worker runs no code. */
  | { type: "unsafe" }
  | { type: "failed"; message: string }
  /** The packages a job imports are loaded: the time limit for running starts now. */
  | { type: "loaded"; id: number }
  | { type: "result"; id: number; result: SnippetResult };

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

/**
 * Reads a message from the worker. It is untrusted: the learner's code runs in the worker
 * and can post anything. Only the exact shapes are accepted and a new object is built;
 * null means it was not a message. Every string in it is to be shown as text only.
 */
export function parseWorkerMessage(data: unknown): FromWorker | null {
  if (typeof data !== "object" || data === null) return null;
  const { type, id, version, message, result } = data as Record<string, unknown>;
  if (type === "unsafe") return { type };
  if (type === "ready") {
    return typeof version === "string" && version.length <= 40 ? { type, version } : null;
  }
  if (type === "failed") {
    return typeof message === "string" ? { type, message: message.slice(0, 500) } : null;
  }
  if (!isId(id)) return null;
  if (type === "loaded") return { type, id };
  const parsed = type === "result" ? parseSnippetResult(result) : null;
  return parsed && { type: "result", id, result: parsed };
}
