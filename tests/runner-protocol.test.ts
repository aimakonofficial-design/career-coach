import { describe, expect, it } from "vitest";
import {
  parseWorkerMessage,
  PYODIDE_BASE,
  PYODIDE_VERSION,
  WORKER_URL,
} from "../src/runner/protocol";

const result = { stdout: "42\n", stderr: "", error: null };

describe("the runner's addresses", () => {
  it("carry the version, so a new Pyodide never reuses a cached address", () => {
    expect(PYODIDE_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(WORKER_URL).toBe(`/runner/${PYODIDE_VERSION}/worker.mjs`);
    expect(PYODIDE_BASE).toBe(`/pyodide/${PYODIDE_VERSION}/`);
  });
});

describe("parseWorkerMessage: what a worker says is data", () => {
  it("accepts the five messages, exactly", () => {
    const good = [
      { type: "ready", version: PYODIDE_VERSION },
      { type: "unsafe" },
      { type: "failed", message: "boom" },
      { type: "loaded", id: 3 },
      { type: "result", id: 3, result },
    ];
    for (const message of good) expect(parseWorkerMessage(message)).toEqual(message);
  });

  it("drops anything a message carries beyond its own fields", () => {
    expect(parseWorkerMessage({ type: "unsafe", html: "<b>x</b>" })).toEqual({ type: "unsafe" });
    expect(parseWorkerMessage({ type: "loaded", id: 1, extra: 1 })).toEqual({
      type: "loaded",
      id: 1,
    });
  });

  it("cuts a long failure message", () => {
    const parsed = parseWorkerMessage({ type: "failed", message: "x".repeat(5000) });
    expect(parsed).toEqual({ type: "failed", message: "x".repeat(500) });
  });

  it("refuses every other shape", () => {
    const bad: unknown[] = [
      null,
      undefined,
      "ready",
      42,
      [],
      {},
      { type: "probe" },
      { type: "ready" },
      { type: "ready", version: 314 },
      { type: "ready", version: "x".repeat(41) },
      { type: "failed" },
      { type: "failed", message: { toString: () => "x" } },
      { type: "loaded" },
      { type: "loaded", id: "1" },
      { type: "loaded", id: 1.5 },
      { type: "loaded", id: -1 },
      { type: "result", id: 1 },
      { type: "result", id: 1, result: { stdout: "42\n" } },
      { type: "result", id: 1, result: { ...result, stdout: 1 } },
      { type: "result", result },
    ];
    for (const message of bad)
      expect(parseWorkerMessage(message), JSON.stringify(message)).toBeNull();
  });
});
