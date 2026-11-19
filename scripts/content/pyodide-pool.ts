import os from "node:os";
import { Worker } from "node:worker_threads";
import { PY_HARNESS, type SnippetJob, type SnippetResult } from "../../src/content/py-harness";

export type PoolOutcome =
  | { kind: "result"; result: SnippetResult }
  /** The snippet ran longer than the limit; its worker was terminated. */
  | { kind: "timeout"; seconds: number }
  /** Pyodide itself failed (could not start, ran out of memory, ...). */
  | { kind: "crash"; message: string };

export type PoolOptions = {
  size?: number;
  timeoutMs?: number;
  /** A worker is replaced after this many jobs, which bounds its memory use. */
  recycleAfter?: number;
};

type Slot = { worker: Worker; jobs: number };
type Pending = { job: SnippetJob; resolve: (outcome: PoolOutcome) => void };

const workerFile = new URL("./pyodide-worker.mjs", import.meta.url);

/**
 * Runs jobs on a few worker threads. Python runs synchronously inside Pyodide,
 * so the only way to stop a snippet that never ends is to terminate its worker
 * from here; the worker is then replaced.
 */
export class PyodidePool {
  private readonly size: number;
  private readonly timeoutMs: number;
  private readonly recycleAfter: number;
  private readonly idle: Slot[] = [];
  private readonly queue: Pending[] = [];
  private active = 0;
  private nextId = 0;
  private closed = false;

  constructor(options: PoolOptions = {}) {
    this.size = options.size ?? Math.max(1, Math.min(4, os.availableParallelism() - 1));
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.recycleAfter = options.recycleAfter ?? 25;
  }

  run(job: SnippetJob): Promise<PoolOutcome> {
    if (this.closed) throw new Error("the pool is closed");
    return new Promise((resolve) => {
      this.queue.push({ job, resolve });
      this.pump();
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all(this.idle.splice(0).map((slot) => slot.worker.terminate()));
  }

  private pump(): void {
    while (this.queue.length > 0 && this.active < this.size) {
      const pending = this.queue.shift()!;
      const slot = this.idle.pop() ?? {
        worker: new Worker(workerFile, { workerData: { harness: PY_HARNESS } }),
        jobs: 0,
      };
      this.active += 1;
      this.start(slot, pending);
    }
  }

  private start(slot: Slot, { job, resolve }: Pending): void {
    const id = (this.nextId += 1);
    const { worker } = slot;
    let settled = false;

    const onMessage = (message: { id: number; result?: SnippetResult; crash?: string }) => {
      if (message.id !== id) return;
      if (message.result) finish({ kind: "result", result: message.result }, true);
      else finish({ kind: "crash", message: message.crash ?? "unknown failure" }, false);
    };
    const onError = (error: Error) => finish({ kind: "crash", message: error.message }, false);
    const onExit = () => finish({ kind: "crash", message: "the worker exited" }, false);

    const finish = (outcome: PoolOutcome, reuse: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // Detach only our own listeners: the Worker keeps internal ones it needs.
      worker.off("message", onMessage).off("error", onError).off("exit", onExit);
      slot.jobs += 1;
      if (reuse && slot.jobs < this.recycleAfter && !this.closed) this.idle.push(slot);
      else void worker.terminate();
      this.active -= 1;
      resolve(outcome);
      this.pump();
    };

    const timer = setTimeout(
      () => finish({ kind: "timeout", seconds: this.timeoutMs / 1000 }, false),
      this.timeoutMs,
    );
    worker.on("message", onMessage).on("error", onError).on("exit", onExit);
    worker.postMessage({ id, job });
  }
}
