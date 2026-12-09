import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLEARED,
  clearDevice,
  deviceKeys,
  deviceStorage,
  readDraft,
  reconcile,
  signedOutCookie,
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
      passed: false,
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
    expect(reconcile(draft({ baseVersion: 5 }), server)).toEqual({
      code: "mine",
      version: 5,
      confirmed: "mine",
      mine: [],
      conflict: null,
      save: false,
      cursor: 2,
      passed: false,
    });
    expect(reconcile(draft({ baseVersion: 5, dirty: true, mine: ["a"] }), server)).toMatchObject({
      code: "mine",
      version: 5,
      confirmed: null,
      mine: ["a"],
      save: true,
    });
  });
});

describe("reconcile: a pass recorded from this device", () => {
  it("is kept whatever the code, also when the page is an older render (issue #157, case A)", () => {
    expect(reconcile(draft({ passed: true }), server).passed).toBe(true);
    expect(reconcile(draft({ passed: true, baseVersion: 9 }), server).passed).toBe(true);
    expect(reconcile(draft({ passed: true, dirty: true, baseVersion: 0 }), server).passed).toBe(
      true,
    );
    expect(reconcile(null, server).passed).toBe(false);
  });
});

describe("keys, reading and writing", () => {
  it("keys are per user, course and lesson, under the site's prefix", () => {
    expect(deviceKeys("u1", "c", 2)).toEqual({ draft: "cc:draft:u1:c:2" });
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
      JSON.stringify({ ...draft({}), passed: 1 }),
    ]) {
      storage.map.set("bad", bad);
      expect(readDraft(asStorage(storage), "bad")).toBeNull();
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

  it("clearDevice tells other tabs first: the clearing is written before any key goes (plan item L3b-2a)", () => {
    const local = fakeStorage({ "cc:draft:a:c:1": "1", "cc:draft:b:c:2": "1" });
    const order: string[] = [];
    const { setItem, removeItem } = local;
    local.setItem = (key, value) => {
      order.push(`set ${key}`);
      setItem(key, value);
    };
    local.removeItem = (key) => {
      order.push(`remove ${key}`);
      removeItem(key);
    };
    vi.stubGlobal("window", { localStorage: local, sessionStorage: fakeStorage() });
    clearDevice();
    expect(order).toEqual([
      `set ${CLEARED}`,
      "remove cc:draft:a:c:1",
      "remove cc:draft:b:c:2",
      `remove ${CLEARED}`,
    ]);
    expect([...local.map.keys()]).toEqual([]);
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

describe("the sign-out cookie (security S2 and S3 on #165)", () => {
  it("lasts 30 days, for the whole site, and is Secure on an https origin only", () => {
    expect(signedOutCookie("https://app.example.test")).toEqual({
      path: "/",
      maxAge: 30 * 24 * 60 * 60,
      sameSite: "lax",
      secure: true,
    });
    expect(signedOutCookie("http://localhost:3000").secure).toBe(false);
    expect(signedOutCookie().secure).toBe(false);
  });
});
