import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  browserWorker,
  createRunner,
  type RunEnd,
  LOAD_LIMIT_MS,
  MAX_MESSAGES,
  RUN_LIMIT_MS,
  type RunnerState,
  type WorkerLike,
} from "../src/runner/client";
import {
  MAX_MESSAGE_SIZE,
  MAX_OUTPUT_TEXT,
  WORKER_URL,
  type ToWorker,
} from "../src/runner/protocol";
import { type LiveOutput, OUTPUT_EVERY_MS } from "../src/runner/stream";

const result = { stdout: "42\n", stderr: "", error: null };
const parts = [{ name: "program", code: "print(42)", mode: "run" as const }];

class FakeWorker implements WorkerLike {
  sent: ToWorker[] = [];
  terminated = false;
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  postMessage(message: ToWorker) {
    this.sent.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  /** The worker says something. After terminate() a real worker cannot. */
  say(data: unknown) {
    this.onmessage?.({ data });
  }
  boot(version = "1.0") {
    for (const step of ["control", "refused", "control-again"]) this.say({ type: "step", step });
    this.say({ type: "ready", version });
  }
  get runId() {
    const run = this.sent.find((message) => message.type === "run");
    return run?.type === "run" ? run.id : -1;
  }
}

function setup(create?: () => WorkerLike | null) {
  const workers: FakeWorker[] = [];
  const states: RunnerState[] = [];
  const reported: unknown[][] = [];
  const runner = createRunner({
    harness: "HARNESS",
    createWorker:
      create ??
      (() => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      }),
    onState: (state) => states.push(state),
    onUnsafe: (...told) => reported.push(told),
  });
  return { runner, workers, states, reported, now: () => states.at(-1) };
}
const ended = async (run: Promise<RunEnd>) => {
  await vi.advanceTimersByTimeAsync(0);
  return Promise.race([run, Promise.resolve("pending" as const)]);
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("starting", () => {
  it("sends the harness first, shows the self-test's steps and the bytes, then ready", () => {
    const { workers, states } = setup();
    const [worker] = workers;
    expect(worker?.sent).toEqual([{ type: "init", harness: "HARNESS" }]);
    worker?.say({ type: "step", step: "control" });
    worker?.say({ type: "step", step: "refused" });
    worker?.say({ type: "step", step: "control-again" });
    worker?.say({ type: "progress", loaded: 300_000 });
    worker?.say({ type: "progress", loaded: 900_000 });
    worker?.say({ type: "ready", version: "1.0" });
    expect(states).toEqual([
      { phase: "loading", steps: [], loaded: 0, again: false },
      { phase: "loading", steps: ["control"], loaded: 0, again: false },
      { phase: "loading", steps: ["control", "refused"], loaded: 0, again: false },
      { phase: "loading", steps: ["control", "refused", "control-again"], loaded: 0, again: false },
      {
        phase: "loading",
        steps: ["control", "refused", "control-again"],
        loaded: 300_000,
        again: false,
      },
      {
        phase: "loading",
        steps: ["control", "refused", "control-again"],
        loaded: 900_000,
        again: false,
      },
      { phase: "ready", version: "1.0" },
    ]);
  });

  it("starts a spare once the first worker is ready, and not before", () => {
    const { workers } = setup();
    expect(workers).toHaveLength(1);
    workers[0]?.boot();
    expect(workers).toHaveLength(2);
    workers[1]?.boot();
    expect(workers).toHaveLength(2);
  });

  it("does not believe 'ready' from a worker that did not report the whole self-test, in order", () => {
    for (const steps of [
      [],
      ["control"],
      ["control", "refused"],
      ["refused", "control", "control-again"],
    ]) {
      const { workers, now } = setup();
      for (const step of steps) workers[0]?.say({ type: "step", step });
      workers[0]?.say({ type: "ready", version: "1.0" });
      expect(now(), steps.join()).toEqual({ phase: "failed", reason: "error" });
      expect(workers[0]?.terminated).toBe(true);
    }
  });

  it("progress never goes down, and a progress that is not a number changes nothing", () => {
    const { workers, now } = setup();
    workers[0]?.say({ type: "progress", loaded: 500 });
    workers[0]?.say({ type: "progress", loaded: 200 });
    workers[0]?.say({ type: "progress", loaded: "900" });
    workers[0]?.say({ type: "progress", loaded: -5 });
    expect(now()).toEqual({ phase: "loading", steps: [], loaded: 500, again: false });
  });
});

describe("a browser that cannot start the runner", () => {
  it("is unsupported, for good: no worker, Run runs nothing, Retry does nothing", async () => {
    const create = vi.fn(() => null);
    const { runner, now } = setup(create);
    expect(now()).toEqual({ phase: "unsupported" });
    expect(await runner.run(parts)).toEqual({ kind: "unavailable" });
    runner.retry();
    expect(now()).toEqual({ phase: "unsupported" });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("a worker that reports no WebAssembly makes it unsupported too", async () => {
    const { runner, workers, now } = setup();
    workers[0]?.say({ type: "unsupported" });
    expect(now()).toEqual({ phase: "unsupported" });
    expect(workers[0]?.terminated).toBe(true);
    expect(await runner.run(parts)).toEqual({ kind: "unavailable" });
    runner.retry();
    expect(workers).toHaveLength(1);
  });

  it("browserWorker: no Worker, no WebAssembly, classic workers only, or a refusal give null", () => {
    const made: { url: string; terminated: boolean }[] = [];
    const worker = (readsType: boolean) =>
      class {
        terminated = false;
        constructor(url: string, options: WorkerOptions) {
          if (readsType) expect(options.type).toBe("module");
          made.push(Object.assign(this, { url }));
        }
        terminate() {
          this.terminated = true;
        }
      };
    vi.stubGlobal("Worker", undefined);
    expect(browserWorker()).toBeNull();
    vi.stubGlobal("Worker", worker(true));
    expect(browserWorker()).toBe(made[0]);
    expect(made[0]).toMatchObject({ url: WORKER_URL, terminated: false });
    // Module workers unknown: `type` is never read, and the classic worker is stopped.
    vi.stubGlobal("Worker", worker(false));
    expect(browserWorker()).toBeNull();
    expect(made[1]?.terminated).toBe(true);
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("refused");
        }
      },
    );
    expect(browserWorker()).toBeNull();
    vi.stubGlobal("Worker", worker(true));
    vi.stubGlobal("WebAssembly", undefined);
    expect(browserWorker()).toBeNull();
    expect(made).toHaveLength(2);
    vi.unstubAllGlobals();
  });
});

describe("unsafe", () => {
  it("is final: every worker is stopped, nothing runs, Retry does nothing", async () => {
    const { runner, workers, now } = setup();
    workers[0]?.boot();
    workers[1]?.say({ type: "step", step: "control" });
    workers[1]?.say({ type: "unsafe" });
    expect(now()).toEqual({ phase: "unsafe", reason: "not-refused" });
    expect(workers.map((worker) => worker.terminated)).toEqual([true, true]);
    expect(await runner.run(parts)).toEqual({ kind: "unavailable" });
    runner.retry();
    expect(workers).toHaveLength(2);
    expect(workers.flatMap((worker) => worker.sent).some((m) => m.type === "run")).toBe(false);
  });

  it("tells a request that was answered from a refusal the browser did not report, once, and says nothing else", () => {
    const answered = setup();
    answered.workers[0]?.say({ type: "step", step: "control" });
    answered.workers[0]?.say({ type: "unsafe", message: "print('mine')", code: "x = 1" });
    expect(answered.now()).toEqual({ phase: "unsafe", reason: "not-refused" });
    expect(answered.reported).toEqual([["not-refused"]]);

    const unreported = setup();
    unreported.workers[0]?.say({ type: "step", step: "control" });
    unreported.workers[0]?.say({ type: "step", step: "refused" });
    unreported.workers[0]?.say({ type: "unsafe" });
    expect(unreported.now()).toEqual({ phase: "unsafe", reason: "not-reported" });
    expect(unreported.reported).toEqual([["not-reported"]]);

    // A worker that says "unsafe" before any step: the request cannot be said to have been refused.
    const silent = setup();
    silent.workers[0]?.say({ type: "unsafe" });
    expect(silent.reported).toEqual([["not-refused"]]);
  });

  it("a run that was waiting for the worker ends without running", async () => {
    const { runner, workers } = setup();
    const run = runner.run(parts);
    workers[0]?.say({ type: "unsafe" });
    expect(await run).toEqual({ kind: "unavailable" });
    expect(workers[0]?.sent).toHaveLength(1);
  });
});

describe("after 'ready' the program is in the worker: what it says about the worker is not read", () => {
  it("ready, step, progress, unsafe and unsupported from a ready worker change nothing", async () => {
    const { runner, workers, states, reported } = setup();
    workers[0]?.boot("1.0");
    workers[1]?.boot("1.0");
    const forged = [
      { type: "unsafe" },
      { type: "unsupported" },
      { type: "ready", version: "6.6.6" },
      { type: "step", step: "control" },
      { type: "progress", loaded: 5 },
    ];
    let before = states.length;
    for (const message of forged) workers[0]?.say(message);
    expect(states).toHaveLength(before);
    const run = runner.run(parts);
    expect(states.at(-1)).toEqual({ phase: "running" });
    before = states.length;
    for (const message of forged) workers[0]?.say(message);
    expect(states).toHaveLength(before);
    expect(reported).toEqual([]);
    expect(workers.map((worker) => worker.terminated)).toEqual([false, false]);
    workers[0]?.say({ type: "result", id: 1, result });
    expect(await run).toEqual({ kind: "result", result });
    // The next Run still has its worker, and the state is still "ready" with the real version.
    expect(states.at(-1)).toEqual({ phase: "ready", version: "1.0" });
    for (const message of forged) workers[1]?.say(message);
    expect(states.at(-1)).toEqual({ phase: "ready", version: "1.0" });
  });

  it("they are still counted: forged messages cannot be sent without end", async () => {
    const { runner, workers } = setup();
    workers[0]?.boot();
    const run = runner.run(parts);
    for (let i = 0; i <= MAX_MESSAGES; i++) workers[0]?.say({ type: "unsafe" });
    expect(await run).toEqual({ kind: "flood" });
  });
});

describe("a download that never completes, and Retry", () => {
  it("stops the worker at the time limit and says so; not a moment before", () => {
    const { workers, now } = setup();
    workers[0]?.say({ type: "step", step: "control" });
    vi.advanceTimersByTime(LOAD_LIMIT_MS - 1);
    expect(now()?.phase).toBe("loading");
    expect(workers[0]?.terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(now()).toEqual({ phase: "failed", reason: "timeout" });
    expect(workers[0]?.terminated).toBe(true);
  });

  it("a worker that goes silent, or says only what cannot be read, is stopped at the limit too", () => {
    // What a missing pyodide.asm.wasm does: the self-test passes and then nothing comes.
    const silent = setup();
    for (const step of ["control", "refused", "control-again"]) {
      silent.workers[0]?.say({ type: "step", step });
    }
    vi.advanceTimersByTime(LOAD_LIMIT_MS);
    expect(silent.now()).toEqual({ phase: "failed", reason: "timeout" });
    expect(silent.workers[0]?.terminated).toBe(true);

    const noise = setup();
    for (const junk of [null, 7, "ready", [], {}, { type: "nothing" }, { type: "ready" }]) {
      noise.workers[0]?.say(junk);
    }
    vi.advanceTimersByTime(LOAD_LIMIT_MS - 1);
    expect(noise.now()?.phase).toBe("loading");
    vi.advanceTimersByTime(1);
    expect(noise.now()).toEqual({ phase: "failed", reason: "timeout" });
    expect(noise.workers[0]?.terminated).toBe(true);
  });

  it("Retry starts a new worker that does the whole self-test again; the old one is never used", async () => {
    const { runner, workers, now } = setup();
    vi.advanceTimersByTime(LOAD_LIMIT_MS);
    const [old] = workers;
    runner.retry();
    expect(workers).toHaveLength(2);
    expect(now()).toEqual({ phase: "loading", steps: [], loaded: 0, again: false });
    expect(workers[1]?.sent).toEqual([{ type: "init", harness: "HARNESS" }]);
    // The stopped worker's handlers are gone: whatever it would say is not heard.
    expect(old?.onmessage).toBeNull();
    expect(old?.onerror).toBeNull();
    // The new one is not ready by the old one's steps: it needs its own.
    workers[1]?.say({ type: "ready", version: "1.0" });
    expect(now()).toEqual({ phase: "failed", reason: "error" });
    runner.retry();
    workers[2]?.boot();
    expect(now()).toEqual({ phase: "ready", version: "1.0" });
    const run = runner.run(parts);
    workers[2]?.say({ type: "result", id: workers[2].runId, result });
    expect(await run).toEqual({ kind: "result", result });
    expect(old?.sent).toHaveLength(1);
    expect(workers[1]?.sent).toHaveLength(1);
  });

  it("a worker that reports 'failed' or breaks is stopped; Retry works; its text goes nowhere", () => {
    const { runner, workers, states } = setup();
    workers[0]?.say({ type: "failed", message: "SECRET-MARKER print('mine')" });
    expect(states.at(-1)).toEqual({ phase: "failed", reason: "error" });
    expect(JSON.stringify(states)).not.toContain("SECRET-MARKER");
    expect(workers[0]?.terminated).toBe(true);
    runner.retry();
    const prevented = vi.fn();
    workers[1]?.onerror?.({ preventDefault: prevented });
    expect(prevented).toHaveBeenCalledOnce();
    expect(states.at(-1)).toEqual({ phase: "failed", reason: "error" });
    expect(workers[1]?.terminated).toBe(true);
    // Retry is for "failed" only, and once: a second call while loading starts nothing.
    runner.retry();
    runner.retry();
    expect(workers).toHaveLength(3);
  });

  it("a spare that fails is dropped quietly, and asked for again after the next Run", async () => {
    const { runner, workers, now } = setup();
    workers[0]?.boot();
    workers[1]?.say({ type: "failed", message: "x" });
    expect(now()).toEqual({ phase: "ready", version: "1.0" });
    expect(workers[1]?.terminated).toBe(true);
    // Not before the Run, however long it takes to come.
    await vi.advanceTimersByTimeAsync(10 * LOAD_LIMIT_MS);
    expect(workers).toHaveLength(2);
    const run = runner.run(parts);
    expect(workers).toHaveLength(2);
    workers[0]?.say({ type: "result", id: workers[0].runId, result });
    await run;
    expect(workers).toHaveLength(3);
    expect(now()).toEqual({ phase: "loading", steps: [], loaded: 0, again: true });
  });

  // With the first worker ready and the network gone, each failed spare used to start the
  // next at once: thousands of workers and requests in seconds.
  const causes: [string, (worker: FakeWorker) => void][] = [
    ["its script is unreachable or answers 500", (w) => w.onerror?.({ preventDefault: () => {} })],
    ["its control gets no answer", (w) => w.say({ type: "failed", message: "x" })],
    ["it never loads", () => void vi.advanceTimersByTime(LOAD_LIMIT_MS)],
    ["it claims to be ready without the self-test", (w) => w.say({ type: "ready", version: "1" })],
    ["it floods", (w) => w.say({ type: "noise", text: "x".repeat(MAX_MESSAGE_SIZE + 1) })],
  ];
  for (const [cause, fail] of causes) {
    it(`a spare that cannot load is not started again by its own failure: ${cause}`, async () => {
      // A world in which every worker after the first fails as soon as it is made.
      const { workers, now } = setup();
      workers[0]?.boot();
      expect(workers).toHaveLength(2);
      for (let i = 0; i < 50 && workers[i + 1]; i++) fail(workers[i + 1] as FakeWorker);
      await vi.advanceTimersByTimeAsync(10 * LOAD_LIMIT_MS);
      expect(workers).toHaveLength(2);
      expect(workers[1]?.terminated).toBe(true);
      // The worker that is ready is untouched, and so is the state.
      expect(workers[0]?.terminated).toBe(false);
      expect(now()).toEqual({ phase: "ready", version: "1.0" });
    });
  }

  it("a ready worker that breaks while idle is dropped and not replaced while another is left", async () => {
    const { workers, now } = setup();
    workers[0]?.boot();
    workers[1]?.boot();
    workers[0]?.onerror?.({ preventDefault: () => {} });
    await vi.advanceTimersByTimeAsync(10 * LOAD_LIMIT_MS);
    expect(workers).toHaveLength(2);
    expect(now()).toEqual({ phase: "ready", version: "1.0" });
  });

  it("when the last worker is lost, one is started: 'loading' always has a worker and a time limit", async () => {
    // The spare never loaded, and then the ready worker broke while idle. Without a new
    // worker the state would read "loading" for good, with nothing loading.
    const { runner, workers, now } = setup();
    workers[0]?.boot();
    workers[1]?.say({ type: "failed", message: "x" });
    workers[0]?.onerror?.({ preventDefault: () => {} });
    expect(workers).toHaveLength(3);
    expect(workers[2]?.sent).toEqual([{ type: "init", harness: "HARNESS" }]);
    expect(now()).toEqual({ phase: "loading", steps: [], loaded: 0, again: true });
    // It has the 60 seconds, and if it does not load the page says so: once, with no more workers.
    vi.advanceTimersByTime(LOAD_LIMIT_MS - 1);
    expect(now()?.phase).toBe("loading");
    vi.advanceTimersByTime(1);
    expect(now()).toEqual({ phase: "failed", reason: "timeout" });
    await vi.advanceTimersByTimeAsync(10 * LOAD_LIMIT_MS);
    expect(workers).toHaveLength(3);
    // And Retry then works.
    runner.retry();
    workers[3]?.boot();
    expect(now()).toEqual({ phase: "ready", version: "1.0" });
  });

  it("the same when both were ready and both break: one new worker, which loads and runs", async () => {
    const { runner, workers, now } = setup();
    workers[0]?.boot();
    workers[1]?.boot();
    workers[0]?.onerror?.({ preventDefault: () => {} });
    workers[1]?.onerror?.({ preventDefault: () => {} });
    expect(workers).toHaveLength(3);
    expect(now()).toEqual({ phase: "loading", steps: [], loaded: 0, again: true });
    const run = runner.run(parts);
    workers[2]?.boot();
    await vi.advanceTimersByTimeAsync(0);
    workers[2]?.say({ type: "result", id: workers[2].runId, result });
    expect(await run).toEqual({ kind: "result", result });
  });

  it("with every later worker failing, a whole Run costs two workers, not a stream of them", async () => {
    const { runner, workers, now } = setup();
    workers[0]?.boot();
    workers[1]?.say({ type: "failed", message: "x" });
    const run = runner.run(parts);
    workers[0]?.say({ type: "result", id: workers[0].runId, result });
    await run;
    // The Run used the worker up: one is started for the next Run. It fails while it is
    // the first, so the page says so and waits for Retry.
    workers[2]?.say({ type: "failed", message: "x" });
    await vi.advanceTimersByTimeAsync(10 * LOAD_LIMIT_MS);
    expect(workers).toHaveLength(3);
    expect(now()).toEqual({ phase: "failed", reason: "error" });
  });
});

describe("a Run", () => {
  it("goes to a worker that has run nothing, which is stopped afterwards; the spare takes the next", async () => {
    const { runner, workers, now } = setup();
    workers[0]?.boot("1.0");
    workers[1]?.boot("1.0");
    const first = runner.run(parts);
    expect(workers[0]?.sent.at(-1)).toEqual({ type: "run", id: 1, parts });
    workers[0]?.say({ type: "loaded", id: 1 });
    workers[0]?.say({ type: "result", id: 1, result });
    expect(await first).toEqual({ kind: "result", result });
    expect(workers[0]?.terminated).toBe(true);
    expect(now()).toEqual({ phase: "ready", version: "1.0" });
    // A third worker is started to be the new spare.
    expect(workers).toHaveLength(3);

    const second = runner.run(parts);
    expect(workers[1]?.sent.at(-1)).toEqual({ type: "run", id: 2, parts });
    expect(workers[0]?.sent.filter((m) => m.type === "run")).toHaveLength(1);
    workers[1]?.say({ type: "result", id: 2, result });
    expect(await second).toEqual({ kind: "result", result });
  });

  it("the state is 'running' while a program is in the worker, never 'ready'", async () => {
    const { runner, workers, states } = setup();
    workers[0]?.boot();
    workers[1]?.boot();
    const from = states.length;
    const run = runner.run(parts);
    workers[0]?.say({ type: "loaded", id: 1 });
    expect(states.slice(from)).toEqual([{ phase: "running" }]);
    workers[0]?.say({ type: "result", id: 1, result });
    await run;
    // Then the spare is the worker for the next Run.
    expect(states.slice(from)).toEqual([{ phase: "running" }, { phase: "ready", version: "1.0" }]);
  });

  it("after a Run that ends before the spare is ready, 'loading' says it is not the first time", async () => {
    const { runner, workers, states } = setup();
    workers[0]?.boot();
    const run = runner.run(parts);
    workers[0]?.say({ type: "result", id: 1, result });
    await run;
    expect(states.at(-1)).toEqual({ phase: "loading", steps: [], loaded: 0, again: true });
    workers[1]?.boot();
    expect(states.at(-1)).toEqual({ phase: "ready", version: "1.0" });
  });

  it("pressed while Python loads: waits for the worker, then runs", async () => {
    const { runner, workers } = setup();
    const run = runner.run(parts);
    expect(await ended(run)).toBe("pending");
    expect(workers[0]?.sent).toHaveLength(1);
    workers[0]?.boot();
    await vi.advanceTimersByTimeAsync(0);
    expect(workers[0]?.sent.at(-1)).toMatchObject({ type: "run", parts });
    workers[0]?.say({ type: "result", id: workers[0].runId, result });
    expect(await run).toEqual({ kind: "result", result });
  });

  it("one at a time: a second Run while one is running or waiting runs nothing", async () => {
    const { runner, workers } = setup();
    const waiting = runner.run(parts);
    expect(await runner.run(parts)).toEqual({ kind: "unavailable" });
    workers[0]?.boot();
    await vi.advanceTimersByTimeAsync(0);
    expect(await runner.run(parts)).toEqual({ kind: "unavailable" });
    expect(workers.flatMap((w) => w.sent).filter((m) => m.type === "run")).toHaveLength(1);
    workers[0]?.say({ type: "result", id: workers[0].runId, result });
    await waiting;
  });

  it("is stopped 10 seconds after 'loaded', and the next Run works at once on the spare", async () => {
    const { runner, workers, now } = setup();
    workers[0]?.boot();
    workers[1]?.boot();
    const run = runner.run(parts);
    workers[0]?.say({ type: "loaded", id: 1 });
    vi.advanceTimersByTime(RUN_LIMIT_MS - 1);
    expect(workers[0]?.terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(await run).toEqual({ kind: "timeout" });
    expect(workers[0]?.terminated).toBe(true);
    expect(now()).toEqual({ phase: "ready", version: "1.0" });

    const next = runner.run(parts);
    workers[1]?.say({ type: "result", id: workers[1].runId, result });
    expect(await next).toEqual({ kind: "result", result });
  });

  it("a worker that repeats 'loaded' is stopped 10 seconds after the first", async () => {
    const { runner, workers } = setup();
    workers[0]?.boot();
    const run = runner.run(parts);
    workers[0]?.say({ type: "loaded", id: 1 });
    // Every second, for as long as it likes: the limit is not started again.
    for (let second = 1; second < 10; second++) {
      vi.advanceTimersByTime(1000);
      workers[0]?.say({ type: "loaded", id: 1 });
      expect(workers[0]?.terminated, `${second} s`).toBe(false);
    }
    vi.advanceTimersByTime(999);
    expect(workers[0]?.terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(await run).toEqual({ kind: "timeout" });
    expect(workers[0]?.terminated).toBe(true);
  });

  it("repeated 'loaded' messages are counted toward the caps like any other", async () => {
    const { runner, workers } = setup();
    workers[0]?.boot();
    const run = runner.run(parts);
    for (let i = 0; i <= MAX_MESSAGES; i++) workers[0]?.say({ type: "loaded", id: 1 });
    expect(await run).toEqual({ kind: "flood" });
  });

  it("the 10 seconds do not start before 'loaded'; loading what it imports has 60", async () => {
    const { runner, workers } = setup();
    workers[0]?.boot();
    const run = runner.run(parts);
    vi.advanceTimersByTime(LOAD_LIMIT_MS - 1);
    expect(await ended(run)).toBe("pending");
    vi.advanceTimersByTime(1);
    expect(await run).toEqual({ kind: "failed" });
    expect(workers[0]?.terminated).toBe(true);
  });

  it("ignores a result or 'loaded' with another id", async () => {
    const { runner, workers } = setup();
    workers[0]?.boot();
    const run = runner.run(parts);
    workers[0]?.say({ type: "result", id: 99, result });
    workers[0]?.say({ type: "loaded", id: 99 });
    vi.advanceTimersByTime(RUN_LIMIT_MS);
    expect(await ended(run)).toBe("pending");
    workers[0]?.say({ type: "result", id: 1, result });
    expect(await run).toEqual({ kind: "result", result });
  });

  it("a result that is not one, a 'failed' or a broken worker end the Run as failed", async () => {
    const endings: ((worker: FakeWorker) => void)[] = [
      (worker) => worker.say({ type: "result", id: 1, result: { stdout: 7 } }),
      (worker) => worker.say({ type: "failed", message: "boom" }),
      (worker) => worker.onerror?.({ preventDefault: () => {} }),
    ];
    for (const end of endings) {
      const { runner, workers, now } = setup();
      workers[0]?.boot();
      workers[1]?.boot();
      const run = runner.run(parts);
      if (workers[0]) end(workers[0]);
      expect(await run).toEqual({ kind: "failed" });
      expect(workers[0]?.terminated).toBe(true);
      expect(now()).toEqual({ phase: "ready", version: "1.0" });
    }
  });
});

describe("the page's own caps, whatever the worker sends", () => {
  it("more than 2,000 messages in one run: the worker is stopped", async () => {
    const { runner, workers } = setup();
    workers[0]?.boot();
    const run = runner.run(parts);
    for (let i = 0; i < MAX_MESSAGES; i++) workers[0]?.say({ type: "noise" });
    expect(workers[0]?.terminated).toBe(false);
    workers[0]?.say(null);
    expect(await run).toEqual({ kind: "flood" });
    expect(workers[0]?.terminated).toBe(true);
  });

  it("more than the size limit in one run, in one message or in many: stopped", async () => {
    for (const chunks of [1, 40]) {
      const { runner, workers } = setup();
      workers[0]?.boot();
      const run = runner.run(parts);
      const text = "x".repeat(Math.ceil((MAX_MESSAGE_SIZE + 1) / chunks));
      for (let i = 0; i < chunks; i++) workers[0]?.say({ type: "noise", text });
      expect(await run).toEqual({ kind: "flood" });
      expect(workers[0]?.terminated).toBe(true);
    }
  });

  it("progress and steps are counted too: a worker that floods while loading is stopped", () => {
    const { workers, now } = setup();
    for (let i = 0; i <= MAX_MESSAGES; i++) workers[0]?.say({ type: "progress", loaded: i });
    expect(now()).toEqual({ phase: "failed", reason: "error" });
    expect(workers[0]?.terminated).toBe(true);
  });

  it("the count starts again with each run", async () => {
    const { runner, workers } = setup();
    workers[0]?.boot();
    for (let i = 0; i < 1500; i++) workers[0]?.say({ type: "noise" });
    const run = runner.run(parts);
    for (let i = 0; i < 1500; i++) workers[0]?.say({ type: "noise" });
    workers[0]?.say({ type: "result", id: 1, result });
    expect(await run).toEqual({ kind: "result", result });
  });
});

describe("streamed output (plan 4.2 'Output', R3)", () => {
  const out = (id: number, text: string, cut = false, stream = "stdout") => ({
    type: "output",
    id,
    stream,
    text,
    cut,
  });
  function running() {
    const told: LiveOutput[] = [];
    const context = setup();
    context.workers[0]?.boot();
    context.workers[1]?.boot();
    const run = context.runner.run(parts, (live) => told.push(live));
    context.workers[0]?.say({ type: "loaded", id: 1 });
    return { ...context, run, told, worker: context.workers[0] };
  }

  it("reaches the page while the program runs, coalesced, before the run ends", async () => {
    const { run, told, worker } = running();
    worker?.say(out(1, "first\n"));
    worker?.say(out(1, "warn\n", false, "stderr"));
    worker?.say(out(1, "second\n"));
    expect(told).toEqual([]);
    vi.advanceTimersByTime(OUTPUT_EVERY_MS);
    expect(told).toEqual([
      { stdout: { text: "first\nsecond\n", cut: false }, stderr: { text: "warn\n", cut: false } },
    ]);
    expect(await ended(run)).toBe("pending");
    worker?.say({ type: "result", id: 1, result });
    expect(await run).toEqual({ kind: "result", result });
  });

  it("what came in the last moment before a timeout is told before the run ends, and stays", async () => {
    const { run, told, worker } = running();
    vi.advanceTimersByTime(RUN_LIMIT_MS - 50);
    worker?.say(out(1, "before the end\n"));
    // The limit comes 50 ms later, before the next update would: it is told then, at once.
    vi.advanceTimersByTime(50);
    expect(told).toEqual([
      { stdout: { text: "before the end\n", cut: false }, stderr: { text: "", cut: false } },
    ]);
    expect(await run).toEqual({ kind: "timeout" });
    // The worker is gone; nothing it could still say is read.
    worker?.say(out(1, "late\n"));
    vi.advanceTimersByTime(10 * OUTPUT_EVERY_MS);
    expect(told).toHaveLength(1);
  });

  it("is read only from the worker running this job, after 'loaded', with this job's id", async () => {
    const told: LiveOutput[] = [];
    const { runner, workers } = setup();
    workers[0]?.boot();
    // Before any run: from the worker that will take it, and from the spare.
    workers[0]?.say(out(1, "idle\n"));
    workers[1]?.boot();
    const run = runner.run(parts, (live) => told.push(live));
    // Before 'loaded': no program has started.
    workers[0]?.say(out(1, "early\n"));
    workers[0]?.say({ type: "loaded", id: 1 });
    workers[0]?.say(out(2, "other id\n"));
    workers[1]?.say(out(1, "spare\n"));
    workers[1]?.say(out(2, "spare\n"));
    vi.advanceTimersByTime(10 * OUTPUT_EVERY_MS);
    expect(told).toEqual([]);
    workers[0]?.say(out(1, "real\n"));
    vi.advanceTimersByTime(OUTPUT_EVERY_MS);
    expect(told.map((live) => live.stdout.text)).toEqual(["real\n"]);
    workers[0]?.say({ type: "result", id: 1, result });
    await run;
    // After the result, the worker is dropped: a late message is not read.
    workers[0]?.say(out(1, "after\n"));
    vi.advanceTimersByTime(10 * OUTPUT_EVERY_MS);
    expect(told).toHaveLength(1);
  });

  it("a malformed or oversized message is dropped, and still counted toward the run's caps", async () => {
    const { run, told, worker } = running();
    worker?.say(out(1, "x".repeat(MAX_OUTPUT_TEXT + 1)));
    worker?.say({ ...out(1, "bad\n"), stream: "stdin" });
    worker?.say({ ...out(1, "bad\n"), extra: true });
    vi.advanceTimersByTime(10 * OUTPUT_EVERY_MS);
    expect(told).toEqual([]);
    // Ten oversized ones pass the run's size limit: the worker is stopped.
    for (let i = 0; i < 10; i++) worker?.say(out(1, "x".repeat(MAX_OUTPUT_TEXT + 1)));
    expect(await run).toEqual({ kind: "flood" });
    expect(worker?.terminated).toBe(true);
  });

  it("the page holds no more than a console shows, however much valid output comes", async () => {
    const { run, told, worker } = running();
    for (let i = 0; i < 1_500; i++) worker?.say(out(1, "line\n".repeat(20)));
    vi.advanceTimersByTime(OUTPUT_EVERY_MS);
    expect(told).toHaveLength(1);
    expect(told[0]?.stdout.text.split("\n")).toHaveLength(500);
    expect(told[0]?.stdout.cut).toBe(true);
    expect(await ended(run)).toBe("pending");
    // A print loop past 2,000 messages in one run is stopped, as any flood is.
    for (let i = 0; i < 500; i++) worker?.say(out(1, "x\n"));
    expect(await run).toEqual({ kind: "flood" });
  });

  it("a Run without a listener ignores output; each Run starts empty", async () => {
    const { runner, workers } = setup();
    workers[0]?.boot();
    workers[1]?.boot();
    const first = runner.run(parts);
    workers[0]?.say({ type: "loaded", id: 1 });
    workers[0]?.say(out(1, "unheard\n"));
    workers[0]?.say({ type: "result", id: 1, result });
    await first;
    const told: LiveOutput[] = [];
    const second = runner.run(parts, (live) => told.push(live));
    workers[1]?.say({ type: "loaded", id: 2 });
    workers[1]?.say(out(2, "heard\n"));
    vi.advanceTimersByTime(OUTPUT_EVERY_MS);
    expect(told.map((live) => live.stdout.text)).toEqual(["heard\n"]);
    workers[1]?.say({ type: "result", id: 2, result });
    await second;
  });
});

describe("dispose", () => {
  it("stops every worker and timer, ends a run, and starts nothing afterwards", async () => {
    const { runner, workers } = setup();
    workers[0]?.boot();
    const run = runner.run(parts);
    runner.dispose();
    expect(await run).toEqual({ kind: "unavailable" });
    expect(workers.map((worker) => worker.terminated)).toEqual([true, true]);
    expect(vi.getTimerCount()).toBe(0);
    expect(await runner.run(parts)).toEqual({ kind: "unavailable" });
    expect(workers).toHaveLength(2);
  });
});
