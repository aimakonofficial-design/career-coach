import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLEARED,
  clearDevice,
  deviceKeys,
  deviceStorage,
  KEPT_CHARS,
  KEPT_LINE_CHARS,
  keepConsole,
  readConsole,
  readDraft,
  reconcile,
  signedOutCookie,
  removeOthers,
  updateKept,
  write,
  type Draft,
  type KeptConsole,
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

describe("a queued pass (L3b-2b-2; the architect's Q2): a field of the lesson's draft", () => {
  const queued = { passed: true, total: 5, failedCheck: null } as const;

  it("reconcile carries it into the opening, whatever the code; none without a draft", () => {
    expect(reconcile(draft({ queued }), server).queued).toEqual(queued);
    expect(reconcile(draft({ queued, dirty: true, baseVersion: 0 }), server).queued).toEqual(
      queued,
    );
    expect(reconcile(draft({ queued, baseVersion: 9 }), server).queued).toEqual(queued);
    expect(reconcile(draft({}), server).queued).toBeUndefined();
    expect(reconcile(null, server).queued).toBeUndefined();
  });

  it("is written and read back with the draft; a record from before it still reads, with none", () => {
    const storage = fakeStorage();
    expect(write(asStorage(storage), "k", draft({ queued }))).toBe(true);
    expect(readDraft(asStorage(storage), "k")).toEqual(draft({ queued }));
    storage.map.set("old", JSON.stringify(draft({})));
    expect(readDraft(asStorage(storage), "old")).toEqual(draft({}));
    expect(readDraft(asStorage(storage), "old")).not.toHaveProperty("queued");
  });

  it("one of the wrong shape is dropped, and the draft's text kept", () => {
    const storage = fakeStorage();
    const bad = [
      "yes",
      null,
      { ...queued, passed: false },
      { ...queued, total: 0 },
      { ...queued, total: 201 },
      { ...queued, total: 2.5 },
      { ...queued, total: null },
      { ...queued, failedCheck: 1 },
      { passed: true, total: 5 },
      { ...queued, extra: "x" },
    ];
    for (const value of bad) {
      storage.map.set("k", JSON.stringify({ ...draft({}), queued: value }));
      const read = readDraft(asStorage(storage), "k");
      expect(read, JSON.stringify(value)).toEqual(draft({}));
    }
  });

  it("after the page has gone, a kept draft takes a queued pass too, and nothing else of it", () => {
    const key = "cc:draft:me:c:2";
    const newer = draft({ code: "typed since", baseVersion: 4, dirty: true });
    const storage = fakeStorage({ [key]: JSON.stringify(newer) });
    expect(updateKept(asStorage(storage), key, false, queued)).toBe(true);
    expect(readDraft(asStorage(storage), key)).toEqual({ ...newer, queued });
    // A pass recorded meanwhile wins over a queue: none is kept.
    storage.map.set(key, JSON.stringify(draft({ passed: true })));
    expect(updateKept(asStorage(storage), key, false, queued)).toBe(true);
    expect(readDraft(asStorage(storage), key)).toEqual(draft({ passed: true }));
    // A recorded pass clears a queue kept before it.
    storage.map.set(key, JSON.stringify(draft({ queued })));
    expect(updateKept(asStorage(storage), key, true)).toBe(true);
    expect(readDraft(asStorage(storage), key)).toEqual(draft({ passed: true }));
    expect(updateKept(asStorage(fakeStorage()), key, false, queued)).toBe("removed");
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

describe("after the page has gone: only a draft still kept takes the pass, and only the pass (round 2 of #174; L3b-2b-3)", () => {
  const key = "cc:draft:me:c:2";
  const kept = { code: "x", baseVersion: 1, dirty: false, cursor: 0, mine: [], passed: false };

  it("a draft still there takes the pass", () => {
    const storage = fakeStorage({ [key]: JSON.stringify(kept) });
    expect(updateKept(asStorage(storage), key, true)).toBe(true);
    expect(readDraft(asStorage(storage), key)).toEqual({ ...kept, passed: true });
  });

  it("a newer draft of the same user, typed on the lesson opened again, keeps its text, version and caret (reviewer, security on #174)", () => {
    const newer = {
      code: "typed since",
      baseVersion: 4,
      dirty: true,
      cursor: 3,
      mine: ["a"],
      passed: false,
    };
    const storage = fakeStorage({ [key]: JSON.stringify(newer) });
    expect(updateKept(asStorage(storage), key, true)).toBe(true);
    expect(readDraft(asStorage(storage), key)).toEqual({ ...newer, passed: true });
  });

  it("a pass already kept stays kept", () => {
    const storage = fakeStorage({ [key]: JSON.stringify({ ...kept, passed: true }) });
    expect(updateKept(asStorage(storage), key, false)).toBe(true);
    expect(readDraft(asStorage(storage), key)?.passed).toBe(true);
  });

  it("a draft removed meanwhile (a sign-out, another user's page) stays removed", () => {
    const storage = fakeStorage();
    expect(updateKept(asStorage(storage), key, true)).toBe("removed");
    expect(storage.map.size).toBe(0);
  });

  it("a kept value that is not a draft is not written over", () => {
    const storage = fakeStorage({ [key]: "not a draft" });
    expect(updateKept(asStorage(storage), key, true)).toBe("removed");
    expect(storage.map.get(key)).toBe("not a draft");
  });

  it("a write the browser refuses is false, as for any draft", () => {
    const storage = fakeStorage({ [key]: JSON.stringify(kept) });
    storage.full = true;
    expect(updateKept(asStorage(storage), key, true)).toBe(false);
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

describe("the last console output on this device (L3b-2b-1; security's conditions)", () => {
  const out = (text: string, cut = false) => ({ text, cut });
  const kept: KeptConsole = {
    lines: [
      { key: "checkFailed", values: { n: 1, total: 5 }, tone: "bad" },
      { label: "got", text: "[5, 4]" },
      { text: "assert f()", code: true, bad: true },
    ],
    shown: { stdout: out("5\n4\n"), stderr: out("") },
  };

  it("is kept under the user's tag as the third segment, so removeOthers and clearDevice take it", () => {
    const storage = fakeStorage();
    expect(keepConsole(asStorage(storage), deviceKeys("me", "c", 2).console, kept)).toBe(true);
    expect(readConsole(asStorage(storage), "cc:console:me:c:2")).toEqual(kept);
    storage.map.set("cc:console:other:c:2", "{}");
    removeOthers(asStorage(storage), "me");
    expect([...storage.map.keys()]).toEqual(["cc:console:me:c:2"]);
    vi.stubGlobal("window", { localStorage: storage, sessionStorage: fakeStorage() });
    clearDevice();
    expect([...storage.map.keys()]).toEqual([]);
  });

  it("is capped: a long output is cut and says so", () => {
    const storage = fakeStorage();
    const long = {
      lines: [],
      shown: { stdout: out("x".repeat(KEPT_CHARS + 10)), stderr: out("") },
    };
    keepConsole(asStorage(storage), "cc:console:me:c:2", long);
    const back = readConsole(asStorage(storage), "cc:console:me:c:2")!;
    expect(back.shown?.stdout).toEqual({ text: "x".repeat(KEPT_CHARS), cut: true });
  });

  it("caps each line's text too: expected, got and an error message (security on #174)", () => {
    const storage = fakeStorage();
    const huge = "y".repeat(KEPT_LINE_CHARS + 5);
    keepConsole(asStorage(storage), "cc:console:me:c:2", {
      lines: [
        { label: "expected", text: huge },
        { label: "got", text: huge },
        { text: huge, code: true, bad: true },
        { key: "checkFailed", values: { n: 1 }, tone: "bad" },
      ],
    });
    const back = readConsole(asStorage(storage), "cc:console:me:c:2")!;
    expect(back.lines.slice(0, 3).map((line) => ("text" in line ? line.text : ""))).toEqual([
      "y".repeat(KEPT_LINE_CHARS),
      "y".repeat(KEPT_LINE_CHARS),
      "y".repeat(KEPT_LINE_CHARS),
    ]);
    expect(back.lines[3]).toEqual({ key: "checkFailed", values: { n: 1 }, tone: "bad" });
  });

  it("comes second to the draft: a refused write drops the output and leaves nothing behind", () => {
    const storage = fakeStorage({ "cc:console:me:c:2": JSON.stringify(kept) });
    storage.full = true;
    expect(keepConsole(asStorage(storage), "cc:console:me:c:2", kept)).toBe(false);
    expect(storage.map.has("cc:console:me:c:2")).toBe(false);
  });

  it("is read back only in its own shape: an unknown key, a wrong tone or a non-string text is nothing", () => {
    const storage = fakeStorage();
    const bad = [
      { lines: [{ key: "notAKey", tone: "bad" }] },
      { lines: [{ key: "passed", tone: "loud" }] },
      { lines: [{ key: "passed", tone: "ok", values: { n: "1" } }] },
      { lines: [{ label: "other", text: "x" }] },
      { lines: [{ text: 1, code: true }] },
      { lines: [{ text: "<b>", code: "yes" }] },
      { lines: [], shown: { stdout: { text: 1, cut: false }, stderr: out("") } },
      { lines: "x" },
      "text",
    ];
    for (const value of bad) {
      storage.map.set("k", JSON.stringify(value));
      expect(readConsole(asStorage(storage), "k"), JSON.stringify(value)).toBeNull();
    }
    storage.map.set("k", "{not json");
    expect(readConsole(asStorage(storage), "k")).toBeNull();
    storage.map.set("k", JSON.stringify({ lines: [] }));
    expect(readConsole(asStorage(storage), "k")).toEqual({ lines: [] });
  });
});
