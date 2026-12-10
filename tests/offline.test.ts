import { describe, expect, it, vi } from "vitest";
import { offlineLine, stopOffline } from "../src/components/lesson/offline";

// The architect's guard for the lesson page's own links (L3b-2b-2): offline, a plain click
// stays on the page and tells the bar once; a click that opens another tab, or any click
// online, is left alone.
const click = (over: Partial<Parameters<typeof stopOffline>[0]> = {}) => ({
  button: 0,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  preventDefault: vi.fn(),
  ...over,
});

describe("stopOffline", () => {
  it("offline, a plain click is stopped and the bar told once", () => {
    const event = click();
    const tell = vi.fn();
    stopOffline(event, false, tell);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(tell).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["Ctrl", { ctrlKey: true }],
    ["Meta", { metaKey: true }],
    ["Shift", { shiftKey: true }],
    ["Alt", { altKey: true }],
    ["the middle button", { button: 1 }],
  ])("offline, a click with %s is left alone", (_, over) => {
    const event = click(over);
    const tell = vi.fn();
    stopOffline(event, false, tell);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(tell).not.toHaveBeenCalled();
  });

  it("online, a plain click is left alone", () => {
    const event = click();
    const tell = vi.fn();
    stopOffline(event, true, tell);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(tell).not.toHaveBeenCalled();
  });
});

// The line under the editor offline (designer, on 34f767c): never a copy where none is kept,
// never a save promised while a conflict holds the saves.
describe("offlineLine", () => {
  it.each([
    [{ storageOff: true, conflict: true }, "offlineBarNoCopy"],
    [{ storageOff: true, conflict: false }, "offlineNoCopy"],
    [{ storageOff: false, conflict: true }, "offlineHeld"],
    [{ storageOff: false, conflict: false }, "offline"],
  ] as const)("%o: %s", (state, key) => {
    expect(offlineLine(state)).toBe(key);
  });
});
