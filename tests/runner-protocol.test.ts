import { describe, expect, it } from "vitest";
import { STREAM_CAP } from "../src/content/py-harness";
import {
  MAX_MESSAGE_SIZE,
  MAX_OUTPUT_TEXT,
  parseWorkerMessage,
  PYODIDE_BASE,
  PYODIDE_VERSION,
  SELF_TEST_STEPS,
  sizeOf,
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
  it("accepts the eight messages, exactly", () => {
    const good = [
      { type: "step", step: "control" },
      { type: "step", step: "refused" },
      { type: "step", step: "control-again" },
      { type: "progress", loaded: 262144 },
      { type: "ready", version: PYODIDE_VERSION },
      { type: "unsafe" },
      { type: "unsupported" },
      { type: "failed", message: "boom" },
      { type: "loaded", id: 3 },
      { type: "result", id: 3, result },
    ];
    for (const message of good) expect(parseWorkerMessage(message)).toEqual(message);
    expect(SELF_TEST_STEPS).toEqual(["control", "refused", "control-again"]);
  });

  it("drops anything a message carries beyond its own fields", () => {
    expect(parseWorkerMessage({ type: "unsafe", html: "<b>x</b>" })).toEqual({ type: "unsafe" });
    expect(parseWorkerMessage({ type: "loaded", id: 1, extra: 1 })).toEqual({
      type: "loaded",
      id: 1,
    });
    expect(parseWorkerMessage({ type: "progress", loaded: 5, total: 9 })).toEqual({
      type: "progress",
      loaded: 5,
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
      { type: "result", result },
      { type: "step" },
      { type: "step", step: "passed" },
      { type: "step", step: ["control"] },
      // Progress is a count of bytes: a whole number, not negative, not absurd.
      { type: "progress" },
      { type: "progress", loaded: "5" },
      { type: "progress", loaded: 1.5 },
      { type: "progress", loaded: -1 },
      { type: "progress", loaded: NaN },
      { type: "progress", loaded: Infinity },
      { type: "progress", loaded: 2e9 },
      { type: "progress", loaded: { valueOf: () => 5 } },
    ];
    for (const message of bad)
      expect(parseWorkerMessage(message), JSON.stringify(message)).toBeNull();
  });

  it("a result that is not one is told apart from no message: the run ends, it does not hang", () => {
    const none = { type: "result", id: 1, result: null };
    expect(parseWorkerMessage({ type: "result", id: 1 })).toEqual(none);
    expect(parseWorkerMessage({ type: "result", id: 1, result: "x" })).toEqual(none);
    expect(parseWorkerMessage({ type: "result", id: 1, result: { stdout: "42\n" } })).toEqual(none);
    expect(parseWorkerMessage({ type: "result", id: 1, result: { ...result, stdout: 1 } })).toEqual(
      none,
    );
  });

  it("refuses a result over the limits before it is parsed", () => {
    const error = { part: "program", type: "ValueError", message: "no", line: 1, module: null };
    const failed = {
      check: 1,
      line: 1,
      source: "assert f() == 1",
      type: "ValueError",
      message: "no",
      learnerLine: 1,
    };
    const whole = { stdout: "", stderr: "", error, checks: { total: 3, passed: 0, failed } };
    const parse = (changed: unknown) =>
      parseWorkerMessage({ type: "result", id: 1, result: changed });
    expect(parse(whole)?.type === "result" && parse(whole)).toEqual({
      type: "result",
      id: 1,
      result: whole,
    });
    const over: unknown[] = [
      { ...whole, error: { ...error, type: "T".repeat(201) } },
      { ...whole, error: { ...error, part: "p".repeat(201) } },
      { ...whole, error: { ...error, module: "m".repeat(201) } },
      { ...whole, error: { ...error, line: 1_000_001 } },
      { ...whole, checks: { total: 201, passed: 0, failed } },
      { ...whole, checks: { total: 3, passed: 0, failed: { ...failed, line: 1_000_001 } } },
      { ...whole, checks: { total: 3, passed: 0, failed: { ...failed, learnerLine: 1e7 } } },
    ];
    for (const changed of over) {
      expect(parse(changed), JSON.stringify(changed).slice(0, 80)).toEqual({
        type: "result",
        id: 1,
        result: null,
      });
    }
  });

  it("cuts one long exception text or failing statement, and the result is still read", () => {
    const long = "x".repeat(50_000);
    const kept = "x".repeat(20_000);
    const error = { part: "program", type: "ValueError", message: long, line: 1, module: null };
    const plain = parseWorkerMessage({ type: "result", id: 1, result: { ...result, error } });
    expect(plain).toEqual({
      type: "result",
      id: 1,
      result: { ...result, error: { ...error, message: kept } },
    });
    // The failed check repeats the error's message: both are cut alike and still agree.
    const failed = {
      check: 1,
      line: 1,
      source: `assert f() == "${long}"`,
      type: "ValueError",
      message: long,
      learnerLine: null,
    };
    const sent = { ...result, error, checks: { total: 2, passed: 0, failed } };
    const checked = parseWorkerMessage({ type: "result", id: 1, result: sent });
    expect(checked?.type === "result" && checked.result?.checks?.failed).toMatchObject({
      message: kept,
      source: `assert f() == "${long}"`.slice(0, 20_000),
    });
    expect(checked?.type === "result" && checked.result?.error?.message).toBe(kept);
    // What was sent is not changed.
    expect(sent.error.message).toHaveLength(50_000);
    // A text that is not text is not made into one: the result is refused as before.
    const odd = { ...result, error: { ...error, message: 7 } };
    expect(parseWorkerMessage({ type: "result", id: 1, result: odd })).toEqual({
      type: "result",
      id: 1,
      result: null,
    });
  });

  it("refuses any message past the size limit, whatever its type", () => {
    const big = "x".repeat(MAX_MESSAGE_SIZE + 1);
    expect(parseWorkerMessage({ type: "unsafe", padding: big })).toBeNull();
    expect(
      parseWorkerMessage({ type: "result", id: 1, result: { ...result, stdout: big } }),
    ).toBeNull();
    const fits = "x".repeat(MAX_MESSAGE_SIZE - 200);
    expect(
      parseWorkerMessage({ type: "result", id: 1, result: { ...result, stdout: fits } }),
    ).not.toBeNull();
  });
});

describe("parseWorkerMessage: output as the program writes it (plan 4.2, R3)", () => {
  const output = { type: "output", id: 4, stream: "stdout", text: "x\n", cut: false };

  it("accepts output on either stream, with or without the cut flag, up to the limit", () => {
    expect(parseWorkerMessage(output)).toEqual(output);
    const errors = { ...output, stream: "stderr", text: "", cut: true };
    expect(parseWorkerMessage(errors)).toEqual(errors);
    // The harness keeps 65,536 characters of a stream; an astral character is two in JavaScript.
    expect(MAX_OUTPUT_TEXT).toBe(2 * STREAM_CAP);
    const longest = { ...output, text: "x".repeat(MAX_OUTPUT_TEXT) };
    expect(parseWorkerMessage(longest)).toEqual(longest);
  });

  it("drops an oversized one whole, never a part of it", () => {
    expect(parseWorkerMessage({ ...output, text: "x".repeat(MAX_OUTPUT_TEXT + 1) })).toBeNull();
  });

  it("drops every other shape: exact fields, known streams, a whole id, a boolean flag", () => {
    const bad: unknown[] = [
      { ...output, extra: 1 },
      { type: "output", id: 4, stream: "stdout", text: "x" },
      { type: "output", stream: "stdout", text: "x", cut: false, other: 1 },
      { ...output, stream: "stdin" },
      { ...output, stream: "STDOUT" },
      { ...output, stream: ["stdout"] },
      { ...output, text: 7 },
      { ...output, text: ["x"] },
      { ...output, text: null },
      { ...output, cut: "false" },
      { ...output, cut: 0 },
      { ...output, id: -1 },
      { ...output, id: 1.5 },
      { ...output, id: "4" },
      { ...output, type: "Output" },
    ];
    for (const message of bad) {
      expect(parseWorkerMessage(message), JSON.stringify(message)).toBeNull();
    }
  });
});

describe("sizeOf: how much a message holds, counted before it is read", () => {
  it("counts strings by length and everything else by item", () => {
    expect(sizeOf("abcd")).toBe(4);
    expect(sizeOf(7)).toBe(8);
    expect(sizeOf(null)).toBe(8);
    expect(sizeOf({ ab: "cd" })).toBe(8 + 2 + 2);
    expect(sizeOf(["ab", "cd"])).toBe(8 + 1 + 2 + 1 + 2);
    expect(sizeOf({ a: { b: "x".repeat(100) } })).toBeGreaterThan(100);
  });

  it("stops counting once past the limit", () => {
    let read = 0;
    const many = Array.from({ length: 1000 }, () => "x".repeat(100));
    const watched = new Proxy(many, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) read += 1;
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    expect(sizeOf(watched, 1000)).toBeGreaterThan(1000);
    expect(read).toBeLessThan(20);
  });

  it("counts what is not plain data, or is nested too deep, as over the limit", () => {
    const over = (value: unknown) => expect(sizeOf(value, 1000)).toBeGreaterThan(1000);
    over(new Uint8Array(4));
    over(new ArrayBuffer(4));
    over(new Map([["a", 1]]));
    over(new Set([1]));
    over(new Date(0));
    over({ a: new Uint8Array(4) });
    over(new Array(5000));
    let deep: unknown = "x";
    for (let i = 0; i < 12; i++) deep = { deep };
    over(deep);
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    over(loop);
  });
});
