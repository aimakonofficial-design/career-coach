import { describe, expect, it, vi } from "vitest";
import {
  afterLoad,
  IDLE_TIMEOUT_MS,
  inTasks,
  unlessComposing,
  type LoadPage,
} from "../src/runner/after-load";

// CodeMirror is never part of the first paint (plan phase 2, section 4.3): its chunk is asked
// for after the load event, when the browser is idle, so that it adds no work before the page
// is usable (the lesson page's Lighthouse gate).

function fakePage(readyState: DocumentReadyState, idle = true) {
  const listeners = new Map<string, () => void>();
  const idles: (() => void)[] = [];
  const timers: (() => void)[] = [];
  const page: LoadPage = {
    document: { readyState },
    addEventListener: vi.fn((type: string, run: () => void) => void listeners.set(type, run)),
    removeEventListener: vi.fn((type: string) => void listeners.delete(type)),
    setTimeout: (run: () => void) => timers.push(run),
    ...(idle && {
      requestIdleCallback: vi.fn((run: () => void) => idles.push(run)),
      cancelIdleCallback: vi.fn(),
    }),
  };
  return { page, listeners, idles, timers };
}

describe("afterLoad", () => {
  it("waits for the load event, then for an idle moment", () => {
    const { page, listeners, idles } = fakePage("interactive");
    const then = vi.fn();
    afterLoad(page, then);
    expect(listeners.has("load")).toBe(true);
    expect(idles).toHaveLength(0);
    listeners.get("load")!();
    expect(then).not.toHaveBeenCalled();
    expect(page.requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), {
      timeout: IDLE_TIMEOUT_MS,
    });
    idles[0]!();
    expect(then).toHaveBeenCalledOnce();
  });

  it("after the load event, waits only for an idle moment", () => {
    const { page, listeners, idles } = fakePage("complete");
    const then = vi.fn();
    afterLoad(page, then);
    expect(listeners.size).toBe(0);
    idles[0]!();
    expect(then).toHaveBeenCalledOnce();
  });

  it("without requestIdleCallback (Safari), a task of its own", () => {
    const { page, timers } = fakePage("complete", false);
    const then = vi.fn();
    afterLoad(page, then);
    expect(then).not.toHaveBeenCalled();
    timers[0]!();
    expect(then).toHaveBeenCalledOnce();
  });

  it("cancelled before the load event: nothing runs", () => {
    const { page, listeners } = fakePage("loading");
    const then = vi.fn();
    const cancel = afterLoad(page, then);
    cancel();
    expect(page.removeEventListener).toHaveBeenCalledWith("load", expect.any(Function));
    expect(listeners.size).toBe(0);
  });

  it("cancelled while waiting for idle: nothing runs", () => {
    const { page, idles } = fakePage("complete");
    const then = vi.fn();
    afterLoad(page, then)();
    expect(page.cancelIdleCallback).toHaveBeenCalled();
    idles[0]!(); // a browser that runs it all the same
    expect(then).not.toHaveBeenCalled();
  });

  it("cancelled without requestIdleCallback: nothing runs", () => {
    const { page, timers } = fakePage("complete", false);
    const then = vi.fn();
    afterLoad(page, then)();
    timers[0]!();
    expect(then).not.toHaveBeenCalled();
  });
});

// The swap waits while the textarea is composing text with an input method (IME): replacing
// the element in the middle of a composition would lose it (plan item L2, review of #152).
describe("unlessComposing", () => {
  it("not composing: runs at once", () => {
    const field = { addEventListener: vi.fn() };
    const then = vi.fn();
    unlessComposing(false, field, then);
    expect(then).toHaveBeenCalledOnce();
    expect(field.addEventListener).not.toHaveBeenCalled();
  });

  it("composing: runs once, at the end of the composition", () => {
    let end = () => {};
    const field = {
      addEventListener: vi.fn((type: string, run: () => void) => void (end = run)),
    };
    const then = vi.fn();
    unlessComposing(true, field, then);
    expect(then).not.toHaveBeenCalled();
    expect(field.addEventListener).toHaveBeenCalledWith("compositionend", expect.any(Function), {
      once: true,
    });
    end();
    expect(then).toHaveBeenCalledOnce();
  });
});

// CodeMirror is evaluated in several tasks, one group of packages per task, with an idle moment
// between them (the architect's ruling on #152): no task of the editor's loading blocks the page.
describe("inTasks", () => {
  /** A page that is loaded, whose idle callbacks run only when the test says so. */
  function idlePage() {
    const idles: (() => void)[] = [];
    const page: LoadPage = {
      document: { readyState: "complete" },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setTimeout: vi.fn(),
      requestIdleCallback: (run: () => void) => idles.push(run),
      cancelIdleCallback: vi.fn(),
    };
    /** Runs the next idle task, then lets its promises settle. */
    const task = async () => {
      idles.shift()!();
      await new Promise((settle) => setImmediate(settle));
    };
    return { page, idles, task };
  }

  it("asks for each group in order, each in a task of its own, then hands over the last in another", async () => {
    const { page, idles, task } = idlePage();
    const asked: string[] = [];
    const step = (name: string) => () => (asked.push(name), Promise.resolve(name));
    const then = vi.fn();
    inTasks(page, [step("state"), step("view"), step("editor")], then, vi.fn());
    expect(asked).toEqual([]);
    for (const expected of [["state"], ["state", "view"], ["state", "view", "editor"]]) {
      await task();
      expect(asked).toEqual(expected);
      expect(then).not.toHaveBeenCalled();
    }
    expect(idles).toHaveLength(1);
    await task();
    expect(then).toHaveBeenCalledWith("editor");
  });

  it("a group that fails: no later group is asked for, and the failure is told once", async () => {
    const { page, idles, task } = idlePage();
    const later = vi.fn(() => Promise.resolve());
    const fail = vi.fn();
    const then = vi.fn();
    inTasks(page, [() => Promise.reject(new Error("chunk")), later], then, fail);
    await task();
    expect(fail).toHaveBeenCalledWith(new Error("chunk"));
    expect(idles).toHaveLength(0);
    expect(later).not.toHaveBeenCalled();
    expect(then).not.toHaveBeenCalled();
  });

  it("cancelled between groups: nothing more is asked for or handed over", async () => {
    const { page, task } = idlePage();
    const later = vi.fn(() => Promise.resolve());
    const then = vi.fn();
    const cancel = inTasks(page, [() => Promise.resolve(), later], then, vi.fn());
    await task();
    cancel();
    expect(page.cancelIdleCallback).toHaveBeenCalled();
    expect(later).not.toHaveBeenCalled();
    expect(then).not.toHaveBeenCalled();
  });

  it("cancelled while a group is on its way: its answer, or its failure, is ignored", async () => {
    const { page, idles, task } = idlePage();
    let settle: (ok: boolean) => void = () => {};
    const slow = () => new Promise((done, fail) => (settle = (ok) => (ok ? done(1) : fail(1))));
    const fail = vi.fn();
    const cancel = inTasks(page, [slow], vi.fn(), fail);
    await task();
    cancel();
    settle(false);
    await new Promise((done) => setImmediate(done));
    expect(fail).not.toHaveBeenCalled();
    expect(idles).toHaveLength(0);
  });
});
