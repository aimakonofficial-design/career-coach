import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSOLE_CHARS, CONSOLE_LINES } from "../src/runner/outcome";
import { createOutput, type LiveOutput, OUTPUT_EVERY_MS } from "../src/runner/stream";

// The page's own hold on streamed output (plan 4.2 "Output", R3): it keeps no more than a
// console shows, whatever the worker sends, and tells the page at most once per interval.

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function collect() {
  const told: LiveOutput[] = [];
  const output = createOutput((live) => told.push(live));
  return { output, told, last: () => told.at(-1) };
}

describe("coalescing: a print loop cannot keep the page busy", () => {
  it("many pieces in one interval are told once, together, after the interval", () => {
    const { output, told } = collect();
    for (let i = 0; i < 1_000; i++) output.add("stdout", `${i}\n`, false);
    expect(told).toEqual([]);
    vi.advanceTimersByTime(OUTPUT_EVERY_MS - 1);
    expect(told).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(told).toHaveLength(1);
    expect(told[0]?.stdout.text.split("\n").slice(0, 3)).toEqual(["0", "1", "2"]);
    expect(told[0]?.stderr).toEqual({ text: "", cut: false });
  });

  it("at most one update per interval however fast pieces come, and none when nothing changed", () => {
    const { output, told } = collect();
    for (let ms = 0; ms < 10 * OUTPUT_EVERY_MS; ms++) {
      output.add("stdout", "x", false);
      vi.advanceTimersByTime(1);
    }
    expect(told.length).toBeLessThanOrEqual(10);
    expect(told.length).toBeGreaterThanOrEqual(9);
    const before = told.length;
    output.add("stdout", "", false);
    vi.advanceTimersByTime(5 * OUTPUT_EVERY_MS);
    expect(told).toHaveLength(before);
  });

  it("close tells what is pending at once, and nothing is told or kept after it", () => {
    const { output, told, last } = collect();
    output.add("stderr", "late\n", false);
    output.close();
    expect(told).toHaveLength(1);
    expect(last()?.stderr).toEqual({ text: "late\n", cut: false });
    output.add("stdout", "after the end\n", false);
    output.close();
    vi.advanceTimersByTime(10 * OUTPUT_EVERY_MS);
    expect(told).toHaveLength(1);
  });

  it("close with nothing pending tells nothing", () => {
    const { output, told } = collect();
    output.close();
    vi.advanceTimersByTime(10 * OUTPUT_EVERY_MS);
    expect(told).toEqual([]);
  });
});

describe("the page's caps, whatever the worker sends", () => {
  it("keeps 500 lines and says it cut; what comes after is refused, not held", () => {
    const { output, last } = collect();
    for (let i = 0; i < 100_000; i++) output.add("stdout", "x\n", false);
    vi.advanceTimersByTime(OUTPUT_EVERY_MS);
    expect(last()?.stdout.text.split("\n")).toHaveLength(CONSOLE_LINES);
    expect(last()?.stdout.cut).toBe(true);
    expect(output.held("stdout")).toBeLessThanOrEqual(2 * (CONSOLE_LINES + 1));
  });

  it("keeps at most 64,000 characters of one endless line, in one piece or many", () => {
    for (const pieces of [1, 50]) {
      const { output, last } = collect();
      for (let i = 0; i < pieces; i++) output.add("stdout", "y".repeat(200_000 / pieces), false);
      vi.advanceTimersByTime(OUTPUT_EVERY_MS);
      expect(last()?.stdout.text).toHaveLength(CONSOLE_CHARS);
      expect(last()?.stdout.cut).toBe(true);
      expect(output.held("stdout")).toBeLessThanOrEqual(CONSOLE_CHARS + 1);
    }
  });

  it("output just at the caps is not called cut", () => {
    const { output, last } = collect();
    output.add("stdout", "z".repeat(CONSOLE_CHARS), false);
    vi.advanceTimersByTime(OUTPUT_EVERY_MS);
    expect(last()?.stdout).toEqual({ text: "z".repeat(CONSOLE_CHARS), cut: false });
    const lines = collect();
    lines.output.add("stdout", "a\n".repeat(CONSOLE_LINES), false);
    vi.advanceTimersByTime(OUTPUT_EVERY_MS);
    expect(lines.last()?.stdout.cut).toBe(false);
  });

  it("the two streams are held apart, each to its own cap", () => {
    const { output, last } = collect();
    output.add("stderr", "e".repeat(CONSOLE_CHARS + 10), false);
    output.add("stdout", "ok\n", false);
    vi.advanceTimersByTime(OUTPUT_EVERY_MS);
    expect(last()?.stdout).toEqual({ text: "ok\n", cut: false });
    expect(last()?.stderr.cut).toBe(true);
  });

  it("the worker saying it cut is shown, even with little text", () => {
    const { output, last } = collect();
    output.add("stdout", "some\n", true);
    vi.advanceTimersByTime(OUTPUT_EVERY_MS);
    expect(last()?.stdout).toEqual({ text: "some\n", cut: true });
  });

  it("text is cleaned as the console cleans it, also across pieces", () => {
    const { output, last } = collect();
    output.add("stdout", "a\r", false);
    output.add("stdout", "\nb‮\u0007<b>c</b>\n", false);
    vi.advanceTimersByTime(OUTPUT_EVERY_MS);
    expect(last()?.stdout.text).toBe("a\nb��<b>c</b>\n");
  });
});
