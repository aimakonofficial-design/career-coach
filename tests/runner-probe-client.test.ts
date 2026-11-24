import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRunner, type RunnerState, type WorkerLike } from "../src/runner/client";
import { countVerdicts, PROBE_LIMIT_MS, runProbe } from "../src/runner/probe";
import {
  parseProbeMessage,
  PROBE_ATTEMPTS,
  PROBE_VERDICTS,
  type ToWorker,
} from "../src/runner/protocol";

// Plan phase 2, section 4.6, and the security agent's conditions 5 and 6 on the probe
// (issue #44): what the page reads from the probe's worker, and that only /dev/runner's
// own probe worker is read. What browsers do is e2e/runner-probe.spec.ts's to show.

describe("the probe message (condition 5)", () => {
  const fine = PROBE_ATTEMPTS.map(() => "refused");

  it("is a verdict for each attempt, in order, and nothing else", () => {
    expect(parseProbeMessage({ type: "probe", results: fine })).toEqual(fine);
    expect(PROBE_VERDICTS).toEqual(["reached", "refused", "failed", "absent"]);
    for (const bad of [
      null,
      "probe",
      { type: "probe" },
      { type: "probe", results: fine.slice(1) },
      { type: "probe", results: [...fine, "refused"] },
      { type: "probe", results: fine.map((verdict, i) => (i === 3 ? "blocked" : verdict)) },
      { type: "probe", results: fine.map((verdict, i) => (i === 3 ? true : verdict)) },
      { type: "probe", results: fine, text: "a program's words" },
      { type: "result", results: fine },
    ]) {
      expect(parseProbeMessage(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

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
  say(data: unknown) {
    this.onmessage?.({ data });
  }
}

describe("the page's probe (condition 6)", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const verdicts = PROBE_ATTEMPTS.map(() => "refused");

  it("starts its own worker, sends it 'probe' and nothing else, and ends it after the result", async () => {
    const worker = new FakeWorker();
    const ended = runProbe(() => worker);
    expect(worker.sent).toEqual([{ type: "probe" }]);
    worker.say({ type: "probe", results: verdicts });
    expect(await ended).toEqual({ kind: "done", verdicts });
    expect(worker.terminated).toBe(true);
    expect(worker.onmessage).toBeNull();
    expect(worker.sent).toEqual([{ type: "probe" }]);
  });

  it("anything else first, an error, or no answer in time: failed, and the worker is ended", async () => {
    for (const first of [{ type: "failed", message: "x" }, { type: "ready", version: "1" }, null]) {
      const worker = new FakeWorker();
      const ended = runProbe(() => worker);
      worker.say(first);
      expect(await ended, JSON.stringify(first)).toEqual({ kind: "failed" });
      expect(worker.terminated).toBe(true);
    }
    const broken = new FakeWorker();
    const errored = runProbe(() => broken);
    let prevented = false;
    broken.onerror?.({ preventDefault: () => (prevented = true) });
    expect(await errored).toEqual({ kind: "failed" });
    expect(prevented).toBe(true);

    const silent = new FakeWorker();
    const late = runProbe(() => silent);
    await vi.advanceTimersByTimeAsync(PROBE_LIMIT_MS - 1);
    expect(silent.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await late).toEqual({ kind: "failed" });
    expect(silent.terminated).toBe(true);
  });

  it("no worker: unsupported, and nothing is sent", async () => {
    expect(await runProbe(() => null)).toEqual({ kind: "unsupported" });
  });

  it("the runner's own workers ignore a probe result they did not ask for", () => {
    const workers: FakeWorker[] = [];
    const states: RunnerState[] = [];
    createRunner({
      harness: "HARNESS",
      createWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
      onState: (state) => states.push(state),
    });
    const before = states.length;
    workers[0]?.say({ type: "probe", results: verdicts });
    expect(states).toHaveLength(before);
    expect(workers[0]?.terminated).toBe(false);
    expect(workers[0]?.sent).toEqual([{ type: "init", harness: "HARNESS" }]);
  });
});

describe("where the probe can be started (condition 6)", () => {
  it("only /dev/runner's probe section imports the page's probe, and only that page renders it", () => {
    const src = path.resolve(import.meta.dirname, "../src");
    const files = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((name) => /\.(ts|tsx)$/.test(name))
      .map((name) => ({
        name: name.split(path.sep).join("/"),
        text: readFileSync(path.join(src, name), "utf8"),
      }));
    const importers = files
      .filter(({ text }) => /from "(@\/runner|\.)\/probe"/.test(text))
      .map(({ name }) => name);
    expect(importers).toEqual(["app/[locale]/dev/runner/probe-check.tsx"]);
    const renderers = files
      .filter(({ text }) => /from "\.\/probe-check"/.test(text))
      .map(({ name }) => name);
    expect(renderers).toEqual(["app/[locale]/dev/runner/page.tsx"]);
    // That page is a 404 unless the stage is development or test, decided on each request.
    const page = files.find(({ name }) => name === "app/[locale]/dev/runner/page.tsx")?.text ?? "";
    expect(page).toContain("if (!isLocalStage(getEnv())) notFound();");
    expect(page).toContain('export const dynamic = "force-dynamic";');
  });
});

describe("the sentence that announces the result", () => {
  it("counts each verdict, zero included", () => {
    expect(countVerdicts(["reached", "refused", "refused", "failed"])).toEqual({
      reached: 1,
      refused: 2,
      failed: 1,
      absent: 0,
    });
    expect(countVerdicts([])).toEqual({ reached: 0, refused: 0, failed: 0, absent: 0 });
  });
});
