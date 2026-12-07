import { describe, expect, it, vi } from "vitest";
import {
  afterLoad,
  IDLE_TIMEOUT_MS,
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
