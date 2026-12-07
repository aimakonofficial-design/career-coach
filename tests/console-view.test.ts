import { describe, expect, it } from "vitest";
import { consoleView, type ConsoleLine } from "../src/runner/console-lines";

// What the lesson console's status region shows, and which lines follow it (plan 7.2):
// moved out of the workspace in L1 part 3b-2b, unchanged.
const verdict: ConsoleLine = { key: "passed", tone: "ok", values: { total: 5 } };
const more: ConsoleLine[] = [
  { text: "assert f() == 1", code: true },
  { label: "expected", text: "1" },
];
const idle = { waiting: false, loading: false };

describe("consoleView: the status region and the lines under it", () => {
  it("before any Run: nothing has run, and no lines", () => {
    expect(consoleView([], idle)).toEqual({ status: { kind: "nothing" }, rest: [] });
  });

  it("after a Run: the first line is the verdict, the rest follow it", () => {
    expect(consoleView([verdict, ...more], idle)).toEqual({
      status: { kind: "line", line: verdict },
      rest: more,
    });
  });

  it("while a Run is going: running, and no lines under it", () => {
    expect(consoleView([verdict, ...more], { waiting: true, loading: false })).toEqual({
      status: { kind: "running" },
      rest: [],
    });
  });

  it("while Python loads for a Run: the loading line wins", () => {
    expect(consoleView([verdict], { waiting: true, loading: true })).toEqual({
      status: { kind: "loading" },
      rest: [],
    });
  });
});
