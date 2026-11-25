/**
 * The page's side of the runner (plan phase 2, section 4.2): it starts workers, believes
 * nothing they say beyond its shape, and stops them by the clock.
 *
 * One interpreter per Run (candidate A): every Run gets a worker that has run nothing
 * before, and a spare is started in the background, so nothing one Run did to the
 * interpreter can be seen by the next. A worker is used for one Run and then terminated.
 *
 * Learner code runs only in these workers. There is no other place: when a worker cannot
 * be started the state is "unsupported" and stays so; "unsafe" stays so too.
 */
import type { SnippetPart, SnippetResult } from "@/content/py-harness";
import {
  MAX_MESSAGE_SIZE,
  parseWorkerMessage,
  SELF_TEST_STEPS,
  sizeOf,
  type SelfTestStep,
  type ToWorker,
  WORKER_URL,
} from "./protocol";
import { createOutput, type LiveOutput } from "./stream";

/** Loading Pyodide, or the packages a job imports. */
export const LOAD_LIMIT_MS = 60_000;
/** Running, counted from the worker's "loaded". */
export const RUN_LIMIT_MS = 10_000;
/** Messages one worker may send while it loads, and again while it runs a job. */
export const MAX_MESSAGES = 2_000;

/** How a run ended. */
export type RunEnd =
  | { kind: "result"; result: SnippetResult }
  /** Ran longer than the limit and was stopped. */
  | { kind: "timeout" }
  /** Sent more messages or more text than a run may. */
  | { kind: "flood" }
  /** The worker broke, or could not load what the code imports. */
  | { kind: "failed" }
  /** There is no runner: unsupported, unsafe, or not loaded. Nothing ran. */
  | { kind: "unavailable" };

/**
 * Why a worker is unsafe, read from the last step of the self-test it reached: the request
 * was answered ("not-refused"), or it failed without the browser reporting that the policy
 * refused it ("not-reported").
 */
export type UnsafeReason = "not-refused" | "not-reported";

export type RunnerState =
  /** `again`: a worker was ready here before, and this is the next one starting. */
  | { phase: "loading"; steps: readonly SelfTestStep[]; loaded: number; again: boolean }
  | { phase: "ready"; version: string }
  /** A program is in the worker. */
  | { phase: "running" }
  /** This browser cannot start the runner. Final. */
  | { phase: "unsupported" }
  /** A worker failed its self-test. Final until the page is loaded again. */
  | { phase: "unsafe"; reason: UnsafeReason }
  /** Python did not load: `retry()` starts again with a new worker. */
  | { phase: "failed"; reason: "error" | "timeout" };

/** What the client needs of a Worker. */
export type WorkerLike = {
  postMessage(message: ToWorker): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: { preventDefault(): void }) => void) | null;
};

/** A module worker at the runner's address, or null where this browser cannot start one. */
export function browserWorker(): WorkerLike | null {
  if (typeof Worker !== "function" || typeof WebAssembly !== "object") return null;
  let asked = false;
  const options: WorkerOptions = {
    get type() {
      asked = true;
      return "module" as const;
    },
  };
  try {
    const worker = new Worker(WORKER_URL, options);
    // A Worker's handlers take its own event types; the client only ever assigns them.
    if (asked) return worker as unknown as WorkerLike;
    // A browser that never reads `type` starts classic workers only: not this script.
    worker.terminate();
  } catch {
    // Workers are refused here.
  }
  return null;
}

type Session = {
  worker: WorkerLike;
  steps: SelfTestStep[];
  loaded: number;
  version: string | null;
  /** Messages and size since loading, or the job, began. */
  count: number;
  size: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** `timed`: the 10 seconds have started. They start once. `output`: what it printed so far. */
  job: {
    id: number;
    done: (end: RunEnd) => void;
    timed: boolean;
    output: ReturnType<typeof createOutput> | null;
  } | null;
};

export type Runner = {
  /**
   * Runs the parts in a worker that has run nothing before. Never rejects. `onOutput` is
   * told what the program printed so far while it runs (capped and coalesced; R3), and once
   * more, at once, before the run ends if anything was still pending.
   */
  run(parts: SnippetPart[], onOutput?: (output: LiveOutput) => void): Promise<RunEnd>;
  /** After "failed" only: a new worker, and the whole self-test again. */
  retry(): void;
  dispose(): void;
};

export function createRunner(options: {
  harness: string;
  createWorker: () => WorkerLike | null;
  onState: (state: RunnerState) => void;
  /** Told once when a worker is unsafe. The reason only: never code or anything a program said. */
  onUnsafe?: (reason: UnsafeReason) => void;
}): Runner {
  // The first is the one the next Run uses; the second is the spare.
  let sessions: Session[] = [];
  let final: Extract<RunnerState, { phase: "unsupported" | "unsafe" | "failed" }> | null = null;
  let nextId = 1;
  let waiting: (() => void) | null = null;
  let disposed = false;
  let again = false;

  const publish = () => {
    const head = sessions[0];
    if (final) options.onState(final);
    else if (!head) options.onState({ phase: "loading", steps: [], loaded: 0, again });
    else if (head.job) options.onState({ phase: "running" });
    else if (head.version !== null) options.onState({ phase: "ready", version: head.version });
    else options.onState({ phase: "loading", steps: [...head.steps], loaded: head.loaded, again });
  };

  /** Stops a worker for good. Nothing it says afterwards is read, and it is never reused. */
  const drop = (session: Session, end: RunEnd) => {
    clearTimeout(session.timer);
    session.worker.onmessage = session.worker.onerror = null;
    session.worker.terminate();
    sessions = sessions.filter((other) => other !== session);
    session.job?.output?.close();
    session.job?.done(end);
    session.job = null;
  };
  const stopAll = (state: NonNullable<typeof final>) => {
    final = state;
    for (const session of [...sessions]) drop(session, { kind: "unavailable" });
    waiting?.();
    publish();
  };
  /**
   * A worker that broke or ran out of time. The first one, while it loads, decides the
   * state. Any other is dropped, and is replaced only if it was running a job: a Run has
   * then used a worker up. A spare that cannot load is never started again by its own
   * failure, or a dead network would start workers without end; the next Run asks again.
   * One exception, which cannot repeat: when the last worker is lost, one is started, so
   * that "loading" always has a worker and a time limit behind it. If that one fails, it
   * is the first, and the state is "failed".
   */
  const lose = (session: Session, reason: "error" | "timeout", end: RunEnd) => {
    const loading = session === sessions[0] && session.version === null;
    const ran = session.job !== null;
    drop(session, end);
    if (loading) return stopAll({ phase: "failed", reason });
    if (ran || sessions.length === 0) fill();
    publish();
  };
  const within = (session: Session, ms: number, onTime: () => void) => {
    clearTimeout(session.timer);
    session.timer = setTimeout(onTime, ms);
  };

  function start() {
    if (disposed) return;
    const worker = options.createWorker();
    if (!worker) {
      // No first worker: this browser cannot run code here, and nothing else will run it.
      // No spare: the worker that is ready keeps working, and the next Run asks again.
      if (sessions.length === 0) stopAll({ phase: "unsupported" });
      return;
    }
    const session: Session = {
      worker,
      steps: [],
      loaded: 0,
      version: null,
      count: 0,
      size: 0,
      timer: undefined,
      job: null,
    };
    sessions.push(session);
    within(session, LOAD_LIMIT_MS, () => lose(session, "timeout", { kind: "failed" }));
    worker.onerror = (event) => {
      // Handled here: left alone it becomes an uncaught error of the page, and its text,
      // which can quote the learner's program, would go into an error report.
      event.preventDefault();
      lose(session, "error", { kind: "failed" });
    };
    worker.onmessage = (event) => receive(session, event.data);
    worker.postMessage({ type: "init", harness: options.harness });
  }
  /** One worker for the next Run and one spare, started one after the other. */
  function fill() {
    if (final || sessions.length >= 2 || sessions.some((session) => session.version === null))
      return;
    start();
  }

  function receive(session: Session, data: unknown) {
    // Counted before it is read, whatever it is: a program cannot keep the page busy.
    session.count += 1;
    session.size += sizeOf(data);
    if (session.count > MAX_MESSAGES || session.size > MAX_MESSAGE_SIZE) {
      return lose(session, "error", { kind: "flood" });
    }
    const message = parseWorkerMessage(data);
    if (!message) return;
    const { job } = session;
    // Once a worker is ready, the learner's program is in it and can post anything. From
    // then on only what belongs to a run is read: "loaded", "output", "result" and "failed".
    const lifecycle = !["loaded", "output", "result", "failed"].includes(message.type);
    if (lifecycle && session.version !== null) return;
    switch (message.type) {
      case "unsafe": {
        const reason = session.steps.includes("refused") ? "not-reported" : "not-refused";
        stopAll({ phase: "unsafe", reason });
        return options.onUnsafe?.(reason);
      }
      case "unsupported":
        return stopAll({ phase: "unsupported" });
      case "failed":
        // Its text is not kept, shown as anything but text, logged or reported.
        return lose(session, "error", { kind: "failed" });
      case "step":
        // Only in the order of the self-test; anything else is not a step.
        if (message.step === SELF_TEST_STEPS[session.steps.length])
          session.steps.push(message.step);
        break;
      case "progress":
        session.loaded = Math.max(session.loaded, message.loaded);
        break;
      case "ready":
        // A worker that says it is ready without the whole self-test is not believed.
        if (session.steps.length !== SELF_TEST_STEPS.length) {
          return lose(session, "error", { kind: "failed" });
        }
        clearTimeout(session.timer);
        session.version = message.version;
        again = true;
        waiting?.();
        fill();
        break;
      case "loaded":
        // The first "loaded" of a job starts the limit. A repeat is counted like any
        // message and otherwise ignored: a program must not be able to start it again.
        if (job?.id !== message.id || job.timed) return;
        job.timed = true;
        within(session, RUN_LIMIT_MS, () => lose(session, "error", { kind: "timeout" }));
        return;
      case "output":
        // Only from the program of this job, once it has started; never from a spare.
        if (job?.id === message.id && job.timed)
          job.output?.add(message.stream, message.text, message.cut);
        return;
      case "result":
        if (job?.id !== message.id) return;
        drop(
          session,
          message.result ? { kind: "result", result: message.result } : { kind: "failed" },
        );
        fill();
        return publish();
    }
    if (session === sessions[0]) publish();
  }

  async function run(
    parts: SnippetPart[],
    onOutput?: (output: LiveOutput) => void,
  ): Promise<RunEnd> {
    if (sessions.some((session) => session.job) || waiting) return { kind: "unavailable" };
    if (!final && sessions.length === 0) start();
    if (!final && sessions[0]?.version === null) {
      // Run is pressed while Python loads: the job waits for the worker.
      await new Promise<void>((resolve) => (waiting = resolve));
      waiting = null;
    }
    const session = sessions[0];
    if (final || !session || session.version === null) return { kind: "unavailable" };
    return new Promise((done) => {
      const output = onOutput ? createOutput(onOutput) : null;
      session.job = { id: nextId++, done, timed: false, output };
      session.count = session.size = 0;
      within(session, LOAD_LIMIT_MS, () => lose(session, "error", { kind: "failed" }));
      session.worker.postMessage({ type: "run", id: session.job.id, parts });
      publish();
    });
  }

  start();
  publish();
  return {
    run,
    retry() {
      if (final?.phase !== "failed") return;
      final = null;
      start();
      publish();
    },
    dispose() {
      disposed = true;
      for (const session of [...sessions]) drop(session, { kind: "unavailable" });
      waiting?.();
    },
  };
}
