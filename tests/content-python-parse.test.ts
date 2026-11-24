/**
 * The worker runner of rule X10 (scripts/content/python-parse.ts) with a stand-in for
 * worker_threads: threads that end without an error must be noticed at once, not
 * after a time limit. With real Python: assert-placement.pyodide.test.ts.
 */
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beforeEach, expect, it, vi } from "vitest";

type Script = (worker: FakeWorker) => void;
const scripts: Script[] = [];

class FakeWorker extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  terminate = vi.fn(async () => 0);
  constructor() {
    super();
    const script = scripts.shift()!;
    setImmediate(() => script(this));
  }
}
vi.mock("node:worker_threads", () => ({ Worker: FakeWorker }));

const { parseTestsWithPython } = await import("../scripts/content/python-parse");

const ready = (worker: FakeWorker) => worker.emit("message", { ready: true });
const exitCleanly = (worker: FakeWorker) => worker.emit("exit", 0);

beforeEach(() => void scripts.splice(0));

it("a worker that exits cleanly before answering: that text is an error at once, the next is scanned", async () => {
  scripts.push(
    (worker) => {
      ready(worker);
      exitCleanly(worker);
    },
    (worker) => {
      ready(worker);
      worker.emit("message", { scan: { asserts: 1, nested: [] } });
    },
  );
  const started = Date.now();
  // The default limits (60 s to start, 10 s per text) would far exceed this test's own.
  const answers = await parseTestsWithPython(["first", "second"]);
  expect(Date.now() - started).toBeLessThan(1000);
  expect(answers).toEqual([
    { error: { type: "Python stopped", message: "Python stopped", line: null } },
    { asserts: 1, nested: [] },
  ]);
});

it("a worker that exits cleanly before it is ready: Python could not start, at once", async () => {
  scripts.push(exitCleanly);
  const started = Date.now();
  await expect(parseTestsWithPython(["first"])).rejects.toThrow(
    "Python could not start: Python stopped",
  );
  expect(Date.now() - started).toBeLessThan(1000);
});

it("an error event names its reason; the thread is stopped after every run", async () => {
  const workers: FakeWorker[] = [];
  scripts.push((worker) => {
    workers.push(worker);
    ready(worker);
    worker.emit("error", new Error("Maximum call stack size exceeded\nat wasm"));
  });
  expect(await parseTestsWithPython(["only"])).toEqual([
    { error: { type: "Python stopped", message: "Maximum call stack size exceeded", line: null } },
  ]);
  expect(workers[0]!.terminate).toHaveBeenCalled();
});
