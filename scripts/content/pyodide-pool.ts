import os from "node:os";
import { Worker } from "node:worker_threads";
import {
  PY_HARNESS,
  parseSnippetResult,
  type SnippetJob,
  type SnippetResult,
} from "../../src/content/py-harness";

export type PoolOutcome =
  | { kind: "result"; result: SnippetResult }
  /** The code ran longer than the limit and was stopped. Start-up time is not counted. */
  | { kind: "timeout"; seconds: number }
  /** Pyodide itself failed, or the code took the interpreter down with it. */
  | { kind: "crash"; message: string };

export type PoolOptions = {
  /** How many jobs run at once. Default: up to 4, leaving one core free. */
  size?: number;
  /** Limit for the content code itself, in milliseconds. Default 10 seconds. */
  timeoutMs?: number;
  /** Limit for starting Pyodide and loading packages. Default 60 seconds. */
  startupMs?: number;
};

type Pending = { job: SnippetJob; resolve: (outcome: PoolOutcome) => void };

const workerFile = new URL("./pyodide-worker.mjs", import.meta.url);

/**
 * Runs each job on its own worker thread with its own Pyodide interpreter, a
 * few at a time. Python runs synchronously inside Pyodide, so the only way to
 * stop code that never ends is to terminate its thread from here. A thread is
 * never reused: whatever a job leaves behind dies with it.
 */
export class PyodidePool {
  private readonly size: number;
  private readonly timeoutMs: number;
  private readonly startupMs: number;
  private readonly queue: Pending[] = [];
  private readonly idle: (() => void)[] = [];
  private active = 0;
  private closed = false;

  constructor(options: PoolOptions = {}) {
    // One interpreter per core, at most four: on a two-core CI runner, leaving a core
    // free meant a single worker and a 13-minute validation.
    const size = options.size ?? Math.max(1, Math.min(4, os.availableParallelism()));
    if (!Number.isInteger(size) || size < 1)
      throw new Error("pool size must be a whole number, 1 or more");
    this.size = size;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.startupMs = options.startupMs ?? 60_000;
  }

  run(job: SnippetJob): Promise<PoolOutcome> {
    if (this.closed) throw new Error("the pool is closed");
    return new Promise((resolve) => {
      this.queue.push({ job, resolve });
      this.pump();
    });
  }

  /**
   * Stops accepting work. Jobs already running finish normally; jobs still waiting
   * are answered with a crash outcome saying the pool was closed. Resolves when
   * nothing is running.
   */
  async close(): Promise<void> {
    this.closed = true;
    for (const { resolve } of this.queue.splice(0)) {
      resolve({ kind: "crash", message: "the pool was closed before this job started" });
    }
    if (this.active > 0) await new Promise<void>((done) => this.idle.push(done));
  }

  private pump(): void {
    while (this.queue.length > 0 && this.active < this.size) {
      this.active += 1;
      this.start(this.queue.shift()!);
    }
    if (this.active === 0) for (const done of this.idle.splice(0)) done();
  }

  private start({ job, resolve }: Pending): void {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    let worker: Worker | undefined;

    const finish = (outcome: PoolOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // The listeners stay attached until the thread is gone, so nothing it does on
      // its way out can reach the process as an unhandled error.
      void worker?.terminate();
      this.active -= 1;
      resolve(outcome);
      this.pump();
    };
    const crash = (message: string) => finish({ kind: "crash", message });

    try {
      // An empty environment: content code does not see the parent's variables.
      worker = new Worker(workerFile, { workerData: { harness: PY_HARNESS, job }, env: {} });
    } catch (error) {
      return crash(`the job could not be sent to a worker: ${(error as Error).message}`);
    }
    timer = setTimeout(() => crash("Pyodide did not start in time"), this.startupMs);
    worker.on("message", (message: { ready?: true; result?: unknown; crash?: string }) => {
      if (message.ready) {
        clearTimeout(timer);
        const seconds = this.timeoutMs / 1000;
        timer = setTimeout(() => finish({ kind: "timeout", seconds }), this.timeoutMs);
      } else if (message.result) {
        // What the interpreter returned is read as data, never trusted to have the right shape.
        const result = parseSnippetResult(message.result);
        if (result) finish({ kind: "result", result });
        else crash("the harness returned something that is not a result");
      } else {
        crash(message.crash ?? "unknown failure");
      }
    });
    worker.on("error", (error) => crash(error.message));
    worker.on("exit", () => crash("the worker exited before it reported a result"));
  }
}
