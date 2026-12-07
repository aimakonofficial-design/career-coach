import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLEARED,
  clearDevice,
  deviceKeys,
  deviceStorage,
  readConsole,
  readDraft,
  reconcile,
  removeOthers,
  write,
  type Draft,
} from "../src/runner/drafts";

// Plan phase 2, section 4.4 (item L3): what a device keeps of a lesson, the opening rule
// between it and the server's row, and what is cleared when.

/** A Storage in memory; `full` makes every write fail as a full or refused storage does. */
function fakeStorage(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries));
  const storage = {
    full: false,
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (storage.full) throw new DOMException("full", "QuotaExceededError");
      map.set(key, value);
    },
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
    map,
  };
  return storage;
}
const asStorage = (fake: ReturnType<typeof fakeStorage>) => fake as unknown as Storage;

const draft = (over: Partial<Draft>): Draft => ({
  code: "mine",
  baseVersion: 3,
  dirty: false,
  cursor: 2,
  mine: [],
  passed: false,
  ...over,
});
const server = { code: "server", version: 3 };

afterEach(() => vi.unstubAllGlobals());

describe("reconcile: the opening rule", () => {
  it("no draft: the server's code and version, nothing to save", () => {
    expect(reconcile(null, server)).toEqual({
      code: "server",
      version: 3,
      confirmed: "server",
      mine: [],
      conflict: null,
      save: false,
      cursor: 0,
      passed: false,
    });
  });

  it("not dirty: the server's code, with the draft's caret (the browser keeps it inside the text)", () => {
    expect(reconcile(draft({ code: "server" }), server)).toMatchObject({
      code: "server",
      version: 3,
      save: false,
      cursor: 2,
    });
    const older = reconcile(draft({ baseVersion: 2 }), server);
    expect(older).toMatchObject({ code: "server", version: 3, save: false, cursor: 2 });
    expect(older.conflict).toBeNull();
  });

  it("dirty and based on the server's version: the draft, saved from that version", () => {
    expect(reconcile(draft({ dirty: true }), server)).toEqual({
      code: "mine",
      version: 3,
      confirmed: "server",
      mine: [],
      conflict: null,
      save: true,
      cursor: 2,
      passed: false,
    });
  });

  it("dirty and older, but the server holds this device's text: no conflict", () => {
    expect(
      reconcile(draft({ dirty: true, baseVersion: 1, mine: ["server"] }), server),
    ).toMatchObject({
      code: "mine",
      version: 3,
      conflict: null,
      save: true,
    });
    expect(reconcile(draft({ dirty: true, baseVersion: 1, code: "server" }), server)).toMatchObject(
      {
        code: "server",
        version: 3,
        conflict: null,
        save: false,
      },
    );
  });

  it("dirty and older: the draft stays, the newer code is offered, nothing is saved", () => {
    expect(reconcile(draft({ dirty: true, baseVersion: 1, mine: ["x"] }), server)).toEqual({
      code: "mine",
      version: 1,
      confirmed: null,
      mine: [],
      conflict: { code: "server", version: 3 },
      save: false,
      cursor: 2,
      passed: false,
    });
  });

  it("a draft newer than the page (an older render from the router's cache): the device's record", () => {
    expect(reconcile(draft({ baseVersion: 5, passed: true }), server)).toEqual({
      code: "mine",
      version: 5,
      confirmed: "mine",
      mine: [],
      conflict: null,
      save: false,
      cursor: 2,
      passed: true,
    });
    expect(reconcile(draft({ baseVersion: 5, dirty: true, mine: ["a"] }), server)).toMatchObject({
      code: "mine",
      version: 5,
      confirmed: null,
      mine: ["a"],
      save: true,
    });
  });

  it("a recorded pass is kept whatever the code", () => {
    expect(reconcile(draft({ passed: true }), server).passed).toBe(true);
    expect(reconcile(draft({ passed: true, dirty: true, baseVersion: 0 }), server).passed).toBe(
      true,
    );
  });
});

describe("keys, reading and writing", () => {
  it("keys are per user, course and lesson, under the site's prefix", () => {
    expect(deviceKeys("u1", "c", 2)).toEqual({
      draft: "cc:draft:u1:c:2",
      console: "cc:console:u1:c:2",
    });
  });

  it("a draft is read back only in its own shape", () => {
    const storage = fakeStorage();
    expect(write(asStorage(storage), "k", draft({}))).toBe(true);
    expect(readDraft(asStorage(storage), "k")).toEqual(draft({}));
    expect(readDraft(asStorage(storage), "missing")).toBeNull();
    for (const bad of [
      "{",
      "null",
      "5",
      JSON.stringify({ ...draft({}), code: 1 }),
      JSON.stringify({ ...draft({}), baseVersion: -1 }),
      JSON.stringify({ ...draft({}), cursor: 1.5 }),
      JSON.stringify({ ...draft({}), dirty: "no" }),
      JSON.stringify({ ...draft({}), mine: [1] }),
      JSON.stringify({ ...draft({}), mine: "a" }),
      JSON.stringify({ ...draft({}), passed: undefined }),
    ]) {
      storage.map.set("bad", bad);
      expect(readDraft(asStorage(storage), "bad")).toBeNull();
    }
  });

  it("the console is read back only in its own shape", () => {
    const storage = fakeStorage();
    const saved = {
      lines: [
        { key: "passed", values: { total: 5 }, tone: "ok" },
        { label: "got", text: "[1]" },
        { text: "x", code: true },
      ],
      shown: { stdout: { text: "out", cut: false }, stderr: { text: "", cut: false } },
    };
    write(asStorage(storage), "c", saved);
    expect(readConsole(asStorage(storage), "c")).toEqual(saved);
    write(asStorage(storage), "c", { lines: [] });
    expect(readConsole(asStorage(storage), "c")).toEqual({ lines: [] });
    for (const bad of [
      { lines: [null] },
      { lines: [{ key: 5, tone: "ok" }] },
      { lines: [{ code: true }] },
      { lines: "x" },
      { lines: [], shown: { stdout: { text: "a" } } },
      { lines: [], shown: null },
    ]) {
      write(asStorage(storage), "c", bad);
      expect(readConsole(asStorage(storage), "c")).toBeNull();
    }
  });

  it("a write the browser refuses (full, switched off) is false, and throws nothing", () => {
    const storage = fakeStorage();
    storage.full = true;
    expect(write(asStorage(storage), "k", 1)).toBe(false);
  });

  it("deviceStorage: the page's localStorage, or null where reading it throws or there is none", () => {
    expect(deviceStorage()).toBeNull();
    const storage = fakeStorage();
    vi.stubGlobal("window", { localStorage: storage });
    expect(deviceStorage()).toBe(storage);
    vi.stubGlobal("window", {
      get localStorage() {
        throw new DOMException("denied", "SecurityError");
      },
    });
    expect(deviceStorage()).toBeNull();
  });
});

describe("clearing", () => {
  it("removeOthers: every key of another user goes; this user's and other sites' stay", () => {
    const storage = fakeStorage({
      "cc:draft:me:c:1": "1",
      "cc:console:me:c:1": "1",
      "cc:draft:other:c:1": "1",
      "cc:console:other:c:2": "1",
      "cc:quiz:other:c": "1",
      "someone-else": "1",
    });
    removeOthers(asStorage(storage), "me");
    expect([...storage.map.keys()].sort()).toEqual([
      "cc:console:me:c:1",
      "cc:draft:me:c:1",
      "someone-else",
    ]);
  });

  it("clearDevice: every key of the site in both storages, and other tabs are told", () => {
    const local = fakeStorage({ "cc:draft:a:c:1": "1", "cc:console:b:c:1": "1", other: "1" });
    const session = fakeStorage({ "cc:quiz:a:c": "1", other: "1" });
    const written: string[] = [];
    const setItem = local.setItem;
    local.setItem = (key, value) => {
      written.push(key);
      setItem(key, value);
    };
    vi.stubGlobal("window", { localStorage: local, sessionStorage: session });
    clearDevice();
    expect([...local.map.keys()]).toEqual(["other"]);
    expect([...session.map.keys()]).toEqual(["other"]);
    expect(written).toEqual([CLEARED]);
  });

  it("clearDevice with storage switched off throws nothing", () => {
    vi.stubGlobal("window", {
      get localStorage() {
        throw new DOMException("denied", "SecurityError");
      },
      get sessionStorage() {
        throw new DOMException("denied", "SecurityError");
      },
    });
    expect(() => clearDevice()).not.toThrow();
    const full = fakeStorage({ "cc:draft:a:c:1": "1" });
    full.full = true;
    vi.stubGlobal("window", { localStorage: full, sessionStorage: fakeStorage() });
    clearDevice();
    expect(full.map.size).toBe(0);
  });
});
