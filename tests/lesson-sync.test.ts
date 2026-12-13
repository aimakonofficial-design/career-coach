import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reconcile } from "../src/runner/drafts";
import {
  createLessonSync,
  type LessonSync,
  MINE,
  SAVE_AFTER_MS,
  WAIT_MS,
  type Tell,
} from "../src/runner/lesson-sync";
import type { Outcome } from "../src/runner/outcome";

// The lesson page's saves and reports (plan 7.1, "Saving" and "What is reported"), apart from
// the page: what is sent, what is told, and the remembered unanswered saves (review of #137).
const BASE = "/api/courses/c/lessons/2";
const empty = { text: "", cut: false };
const checks = (total: number, passedAll: boolean): Outcome => ({
  kind: "result",
  stdout: empty,
  stderr: empty,
  error: null,
  checks: {
    total,
    passed: passedAll ? total : 0,
    failed: passedAll
      ? null
      : {
          check: 1,
          line: 1,
          source: "assert f()",
          type: "AssertionError",
          message: "",
          learnerLine: null,
        },
  },
});

type Answer = { status: number; body: unknown } | "reject" | "hang" | "hang-body";
type Call = { url: string; init: RequestInit; payload: Record<string, unknown> };

/** A fetch that answers each request with the next of `answers`, and records the calls. */
function fakeFetch(answers: Answer[]) {
  const calls: Call[] = [];
  const request = vi.fn(async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init, payload: JSON.parse(String(init.body)) as Record<string, unknown> });
    const answer = answers.shift() ?? { status: 200, body: {} };
    const aborted = () =>
      new Promise<never>((_, reject) =>
        init.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
      );
    if (answer === "reject") throw new TypeError("Failed to fetch");
    if (answer === "hang") return aborted();
    if (answer === "hang-body")
      return { ok: true, status: 200, json: aborted } as unknown as Response;
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  });
  return { request, calls };
}

function teller({ keeps = false } = {}) {
  const notes: string[] = [];
  const completed: boolean[] = [];
  /** Each queued pass told: whether it was the latest Run's. */
  const queuedTold: boolean[] = [];
  let stored = 0;
  /** Each `stored`'s `refresh`: whether the page was asked to fetch itself again. */
  const refreshed: boolean[] = [];
  let changed = 0;
  let ours = 0;
  const tell: Tell = {
    lesson: (key) => `lesson.${key}`,
    refusal: (code) => `refusal.${typeof code === "string" ? code : "failed"}`,
    note: (text) => notes.push(text),
    completed: (latest) => completed.push(latest),
    stored: (refresh) => {
      stored += 1;
      refreshed.push(refresh);
    },
    changed: () => (changed += 1),
    ours: () => (ours += 1),
    pause: () => {},
    queued: (latest) => {
      queuedTold.push(latest);
      return keeps;
    },
  };
  return {
    tell,
    notes,
    completed,
    queuedTold,
    stored: () => stored,
    refreshed,
    changed: () => changed,
    ours: () => ours,
  };
}

/** Lets every pending promise and timer up to `ms` run. */
const settle = async (ms = 0) => {
  await vi.advanceTimersByTimeAsync(ms);
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("send: one POST, aborted after WAIT_MS, never resent", () => {
  it("posts JSON to the lesson's route and returns the answer", async () => {
    const { request, calls } = fakeFetch([{ status: 200, body: { version: 3 } }]);
    const sync = createLessonSync(BASE, 0, request);
    await expect(sync.send("code", { code: "x" })).resolves.toEqual({
      ok: true,
      body: { version: 3 },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${BASE}/code`);
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.headers).toEqual({ "Content-Type": "application/json" });
    expect(calls[0]?.payload).toEqual({ code: "x" });
  });

  it("without a request function, the browser's fetch is used", async () => {
    const { request, calls } = fakeFetch([{ status: 200, body: { status: "attempted" } }]);
    vi.stubGlobal("fetch", request);
    try {
      await expect(createLessonSync(BASE, 0).send("run", { a: 1 })).resolves.toEqual({
        ok: true,
        body: { status: "attempted" },
      });
      expect(calls[0]?.url).toBe(`${BASE}/run`);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("an answer that is not JSON reads as an empty body", async () => {
    const request = vi.fn(async () => new Response("<html>", { status: 502 }));
    const sync = createLessonSync(BASE, 0, request);
    await expect(sync.send("run", {})).resolves.toEqual({ ok: false, body: {} });
  });

  it("a request that cannot be sent is unreached", async () => {
    const { request } = fakeFetch(["reject"]);
    await expect(createLessonSync(BASE, 0, request).send("run", {})).resolves.toBe("unreached");
  });

  it("no answer within WAIT_MS is aborted and unanswered", async () => {
    const { request, calls } = fakeFetch(["hang"]);
    const sent = createLessonSync(BASE, 0, request).send("run", {});
    await settle(WAIT_MS - 1);
    expect(calls[0]?.init.signal?.aborted).toBe(false);
    await settle(1);
    await expect(sent).resolves.toBe("unanswered");
    expect(calls[0]?.init.signal?.aborted).toBe(true);
  });

  it("an abort while the answer's body is read is unanswered too", async () => {
    const { request } = fakeFetch(["hang-body"]);
    const sent = createLessonSync(BASE, 0, request).send("code", {});
    await settle(WAIT_MS);
    await expect(sent).resolves.toBe("unanswered");
  });

  it("finally: the timer is cleared once an answer came or the request failed, so nothing is aborted later", async () => {
    const { request, calls } = fakeFetch([{ status: 200, body: {} }, "reject"]);
    const sync = createLessonSync(BASE, 0, request);
    await sync.send("run", {});
    await sync.send("run", {});
    expect(vi.getTimerCount()).toBe(0);
    await settle(WAIT_MS * 2);
    expect(calls.map((call) => call.init.signal?.aborted)).toEqual([false, false]);
  });
});

describe("start: one Run at a time, and the finally path", () => {
  it("the latest Run's number and whether the page has gone are read, not written, from outside", () => {
    const sync = createLessonSync(BASE, 0, fakeFetch([]).request);
    expect(() => {
      // @ts-expect-error: read-only from outside (review of #143)
      sync.latest = 5;
    }).toThrow(TypeError);
    expect(() => {
      // @ts-expect-error: read-only from outside; setGone is the way
      sync.gone = true;
    }).toThrow(TypeError);
    expect([sync.latest, sync.gone]).toEqual([0, false]);
    sync.setGone(true);
    expect(sync.gone).toBe(true);
  });

  it("numbers the Runs, refuses a start while one is going, and settles each", async () => {
    const sync = createLessonSync(BASE, 0, fakeFetch([]).request);
    const settled: number[] = [];
    let release = () => {};
    const first = sync.start(
      (id) => new Promise<string>((resolve) => (release = () => resolve(`run ${id}`))),
      (id) => settled.push(id),
    );
    expect(sync.latest).toBe(1);
    const work = vi.fn(async () => "never");
    await expect(sync.start(work, (id) => settled.push(id))).resolves.toBeUndefined();
    expect(work).not.toHaveBeenCalled();
    expect(sync.latest).toBe(1);
    release();
    await expect(first).resolves.toEqual({ id: 1, value: "run 1" });
    expect(settled).toEqual([1]);
  });

  it("a Run that throws still frees Run and settles, the error goes on, and the next Run starts", async () => {
    const sync = createLessonSync(BASE, 0, fakeFetch([]).request);
    const settled: number[] = [];
    const broken = sync.start(
      async () => {
        throw new Error("worker broke");
      },
      (id) => settled.push(id),
    );
    await expect(broken).rejects.toThrow("worker broke");
    expect(settled).toEqual([1]);
    await expect(
      sync.start(
        async (id) => id * 10,
        (id) => settled.push(id),
      ),
    ).resolves.toEqual({
      id: 2,
      value: 20,
    });
    expect(settled).toEqual([1, 2]);
  });
});

describe("save: one after another, from the version the server last confirmed", () => {
  it("a stored save gives the next its version; saves wait for the one before", async () => {
    const { request, calls } = fakeFetch([
      "hang",
      { status: 200, body: { version: 5 } },
      { status: 200, body: { version: 6 } },
    ]);
    const { tell, notes } = teller();
    const sync = createLessonSync(BASE, 4, request);
    void sync.start(
      async (id) => sync.save(id, "a", tell),
      () => {},
    );
    void sync.save(1, "b", tell);
    await settle();
    expect(calls).toHaveLength(1);
    await settle(WAIT_MS);
    await sync.save(1, "c", tell);
    expect(calls.map((call) => call.payload)).toEqual([
      { code: "a", baseVersion: 4 },
      { code: "b", baseVersion: 4 },
      { code: "c", baseVersion: 5 },
    ]);
    expect(notes).toEqual(["lesson.codeUnsaved"]);
  });

  it("tells why a save got no answer, and a refusal by its sentence", async () => {
    const { request } = fakeFetch([
      "reject",
      "hang",
      { status: 429, body: { error: "rate_limited" } },
      { status: 500, body: {} },
    ]);
    const { tell, notes } = teller();
    const sync = createLessonSync(BASE, 0, request);
    await sync.start(
      async (id) => {
        await sync.save(id, "a", tell);
        const second = sync.save(id, "b", tell);
        await settle(WAIT_MS);
        await second;
        await sync.save(id, "c", tell);
        await sync.save(id, "d", tell);
      },
      () => {},
    );
    expect(notes).toEqual([
      "lesson.codeUnreached",
      "lesson.codeUnsaved",
      "refusal.rate_limited",
      "refusal.failed",
    ]);
  });

  it("a note belongs to the latest Run only, and nothing is told after the page has gone", async () => {
    const { request } = fakeFetch(["reject", "reject"]);
    const { tell, notes } = teller();
    const sync = createLessonSync(BASE, 0, request);
    await sync.start(
      async () => {},
      () => {},
    );
    await sync.start(
      async () => {},
      () => {},
    );
    await sync.save(1, "a", tell);
    expect(notes).toEqual([]);
    sync.setGone(true);
    await sync.save(2, "b", tell);
    expect(notes).toEqual([]);
  });
});

describe("save: the remembered unanswered saves (review of #137)", () => {
  const conflict = (code: string, version: number) => ({
    status: 409,
    body: { error: "conflict", code, version },
  });

  it("each text once, none dropped: a 409 returning the oldest adopts its version and sends once more", async () => {
    const texts = ["a", "b", "a", "c", "d", "e", "f", "g"];
    const { request, calls } = fakeFetch([
      ...texts.map(() => "reject" as const),
      conflict("a", 9),
      { status: 200, body: { version: 10 } },
    ]);
    const { tell, notes } = teller();
    const sync = createLessonSync(BASE, 1, request);
    for (const text of texts) await sync.save(0, text, tell);
    await sync.save(0, "final", tell);
    expect(calls.slice(-2).map((call) => call.payload)).toEqual([
      { code: "final", baseVersion: 1 },
      { code: "final", baseVersion: 9 },
    ]);
    expect(notes.filter((text) => text.startsWith("refusal"))).toEqual([]);
    // Stored: the list is cleared, so the next save goes from version 10.
    await sync.save(0, "next", tell);
    expect(calls.at(-1)?.payload).toEqual({ code: "next", baseVersion: 10 });
  });

  it("sends once more only once: a second 409 after adopting is a conflict", async () => {
    const { request, calls } = fakeFetch(["reject", conflict("a", 3), conflict("z", 4)]);
    const { tell, notes } = teller();
    const sync = createLessonSync(BASE, 1, request);
    await sync.save(0, "a", tell);
    await sync.save(0, "b", tell);
    expect(calls).toHaveLength(3);
    expect(sync.now.conflict).toEqual({ code: "z", version: 4 });
    expect(notes).toEqual(["lesson.codeUnreached"]);
  });

  it("a 409 returning code the page never sent is a conflict: version kept, and every save held until the learner chooses", async () => {
    const { request, calls } = fakeFetch(["reject", conflict("other device", 7)]);
    const { tell, notes, changed } = teller();
    const sync = createLessonSync(BASE, 1, request);
    await sync.save(0, "a", tell);
    await sync.save(0, "b", tell);
    expect(calls).toHaveLength(2);
    expect(notes).toEqual(["lesson.codeUnreached"]);
    expect(sync.now.conflict).toEqual({ code: "other device", version: 7 });
    expect(changed()).toBeGreaterThan(0);
    sync.edit("c", tell);
    sync.hide(tell);
    await sync.save(0, "c", tell);
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(2);
    expect(sync.draft(0)).toMatchObject({ code: "c", baseVersion: 1, dirty: true });
  });

  it("a stored save clears the list: a later 409 returning an earlier unanswered text is a conflict", async () => {
    const { request, calls } = fakeFetch([
      "reject",
      { status: 200, body: { version: 2 } },
      conflict("a", 5),
    ]);
    const { tell, notes } = teller();
    const sync = createLessonSync(BASE, 1, request);
    await sync.save(0, "a", tell);
    await sync.save(0, "b", tell);
    await sync.save(0, "c", tell);
    expect(calls).toHaveLength(3);
    expect(calls[2]?.payload).toEqual({ code: "c", baseVersion: 2 });
    expect(sync.now.conflict).toEqual({ code: "a", version: 5 });
    expect(notes).toEqual(["lesson.codeUnreached"]);
  });

  it("a 409 without a usable code or version is not adopted, and is told by its sentence", async () => {
    const { request, calls } = fakeFetch([
      "reject",
      { status: 409, body: { error: "conflict", code: "a" } },
      { status: 409, body: { error: "conflict", version: 3 } },
    ]);
    const { tell, notes } = teller();
    const sync = createLessonSync(BASE, 1, request);
    await sync.save(0, "a", tell);
    await sync.save(0, "b", tell);
    await sync.save(0, "c", tell);
    expect(calls).toHaveLength(3);
    expect(sync.now.conflict).toBeNull();
    expect(notes.slice(1)).toEqual(["refusal.conflict", "refusal.conflict"]);
  });

  it("a text is remembered from the moment it is sent, so the device knows it (L3): a save still on its way when the page goes", async () => {
    const { request, calls } = fakeFetch([
      "hang",
      conflict("a", 3),
      { status: 200, body: { version: 4 } },
    ]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 1, request);
    const first = sync.save(0, "a", tell);
    await settle();
    expect(sync.draft(0).mine).toEqual(["a"]);
    sync.setGone(true);
    await settle(WAIT_MS);
    await first;
    sync.setGone(false);
    await sync.save(0, "b", tell);
    expect(calls.map((call) => call.payload)).toEqual([
      { code: "a", baseVersion: 1 },
      { code: "b", baseVersion: 1 },
      { code: "b", baseVersion: 3 },
    ]);
  });

  it("a 409 returning the very text sent (another page of this lesson saved it) is taken as stored: no resend, one version (qa M1 on #165)", async () => {
    const { request, calls } = fakeFetch([conflict("same", 6)]);
    const { tell, stored } = teller();
    const sync = createLessonSync(BASE, 1, request);
    sync.edit("same", tell);
    await sync.save(0, "same", tell);
    expect(calls).toHaveLength(1);
    expect(sync.now.conflict).toBeNull();
    expect(sync.draft(0)).toMatchObject({ baseVersion: 6, dirty: false, mine: [] });
    sync.refresh(tell);
    expect(stored()).toBe(1);
  });

  it("qa M1 on #165: the page on screen is behind because the departing page saved the same text once more; its next save is no conflict", async () => {
    // Page B opened from the draft and saved "T" (version 1); the departing page A's save of
    // "T" then got a 409, took version 1 and sent "T" again (version 2).
    const { request, calls } = fakeFetch([
      { status: 200, body: { version: 1 } },
      conflict("T", 2),
      { status: 200, body: { version: 3 } },
    ]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 0, request, "starter");
    sync.edit("T", tell);
    await sync.save(-1, "T", tell);
    sync.edit("T2", tell);
    await sync.save(-1, "T2", tell);
    expect(sync.now.conflict).toBeNull();
    expect(calls.map((call) => call.payload)).toEqual([
      { code: "T", baseVersion: 0 },
      { code: "T2", baseVersion: 1 },
      { code: "T2", baseVersion: 2 },
    ]);
    expect(sync.draft(0)).toMatchObject({ code: "T2", baseVersion: 3, dirty: false });
  });

  it("a 409 with text this page never had (another device's) stays a conflict after a confirmed save", async () => {
    const { request } = fakeFetch([{ status: 200, body: { version: 1 } }, conflict("theirs", 2)]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 0, request, "starter");
    await sync.save(-1, "T", tell);
    await sync.save(-1, "T2", tell);
    expect(sync.now.conflict).toEqual({ code: "theirs", version: 2 });
  });
});

describe("report: what the browser saw, sent once to the run route", () => {
  it("a Run Python never took is not reported", async () => {
    const { request } = fakeFetch([]);
    const { tell } = teller();
    await createLessonSync(BASE, 0, request).report({ kind: "unavailable" }, 1, tell);
    expect(request).not.toHaveBeenCalled();
  });

  it("sends the report; a recorded pass completes, for the latest Run or an earlier one", async () => {
    const { request, calls } = fakeFetch([
      { status: 200, body: { status: "completed" } },
      { status: 200, body: { status: "completed" } },
    ]);
    const { tell, notes, completed } = teller();
    const sync = createLessonSync(BASE, 0, request);
    await sync.start(
      async () => {},
      () => {},
    );
    await sync.report(checks(5, true), 1, tell);
    await sync.start(
      async () => {},
      () => {},
    );
    await sync.report(checks(5, true), 1, tell);
    expect(calls[0]?.url).toBe(`${BASE}/run`);
    expect(calls[0]?.payload).toEqual({ passed: true, total: 5, failedCheck: null });
    expect(completed).toEqual([true, false]);
    expect(notes).toEqual([]);
  });

  it("a fail, or a pass the server did not record as completed, completes nothing", async () => {
    const { request } = fakeFetch([
      { status: 200, body: { status: "completed" } },
      { status: 200, body: { status: "attempted" } },
    ]);
    const { tell, completed } = teller();
    const sync = createLessonSync(BASE, 0, request);
    await sync.report(checks(5, false), 0, tell);
    await sync.report(checks(5, true), 0, tell);
    expect(completed).toEqual([]);
  });

  it("tells why a report was not saved: no answer, unreachable, refused", async () => {
    const { request } = fakeFetch([
      "reject",
      "hang",
      { status: 429, body: { error: "rate_limited" } },
    ]);
    const { tell, notes, completed } = teller();
    const sync = createLessonSync(BASE, 0, request);
    await sync.report(checks(5, true), 0, tell);
    const second = sync.report(checks(5, true), 0, tell);
    await settle(WAIT_MS);
    await second;
    await sync.report(checks(5, true), 0, tell);
    expect(notes).toEqual(["lesson.unreached", "lesson.unanswered", "refusal.rate_limited"]);
    expect(completed).toEqual([]);
  });

  it("nothing is told or completed after the page has gone", async () => {
    const { request } = fakeFetch([{ status: 200, body: { status: "completed" } }, "reject"]);
    const { tell, notes, completed } = teller();
    const sync = createLessonSync(BASE, 0, request);
    sync.setGone(true);
    await sync.report(checks(5, true), 0, tell);
    await sync.report(checks(5, true), 0, tell);
    expect(notes).toEqual([]);
    expect(completed).toEqual([]);
  });
});

// Issue #157 and qa's M1 on #154: a page kept by the router's cache (the browser's Back)
// would show what this page's server render showed before a save or a pass. `stored` tells
// the page that the server now holds more than that render, so the page drops the cache: once
// after a Run's save and report (`refresh`), never per save after a pause, and again when the
// page goes (`leave`), since a navigation discards a refresh on its way (Next 15.5,
// `app-router-instance.js`, `dispatchAction`).
describe("stored: once per Run when the server stored anything, again on leaving, and after the page has gone", () => {
  it("a confirmed save, and a save confirmed after adopting its own unanswered one; one refresh for both", async () => {
    const { request } = fakeFetch([
      { status: 200, body: { version: 1 } },
      "reject",
      { status: 409, body: { error: "conflict", version: 3, code: "b" } },
      { status: 200, body: { version: 4 } },
    ]);
    const { tell, stored } = teller();
    const sync = createLessonSync(BASE, 0, request);
    await sync.save(0, "a", tell);
    expect(stored()).toBe(0);
    sync.refresh(tell);
    expect(stored()).toBe(1);
    sync.refresh(tell);
    expect(stored()).toBe(1);
    await sync.save(0, "b", tell);
    sync.refresh(tell);
    expect(stored()).toBe(1);
    await sync.save(0, "c", tell);
    await sync.report(checks(5, true), 0, tell);
    sync.refresh(tell);
    expect(stored()).toBe(2);
  });

  it("not for a refused or unanswered save", async () => {
    const { request } = fakeFetch([
      "reject",
      "hang",
      { status: 409, body: { error: "conflict", version: 3, code: "zzz" } },
      { status: 429, body: { error: "rate_limited" } },
    ]);
    const { tell, stored } = teller();
    const sync = createLessonSync(BASE, 0, request);
    await sync.save(0, "a", tell);
    const second = sync.save(0, "b", tell);
    await settle(WAIT_MS);
    await second;
    await sync.save(0, "c", tell);
    await sync.save(0, "d", tell);
    sync.refresh(tell);
    sync.leave(tell);
    expect(stored()).toBe(0);
  });

  it("a recorded pass, not a fail, a pass not recorded as completed, or a refused report", async () => {
    const { request } = fakeFetch([
      { status: 200, body: { status: "completed" } },
      { status: 200, body: { status: "attempted" } },
      { status: 429, body: { error: "rate_limited" } },
      { status: 200, body: { status: "completed" } },
    ]);
    const { tell, stored } = teller();
    const sync = createLessonSync(BASE, 0, request);
    await sync.report(checks(5, false), 0, tell);
    await sync.report(checks(5, true), 0, tell);
    await sync.report(checks(5, true), 0, tell);
    sync.refresh(tell);
    expect(stored()).toBe(0);
    expect(sync.draft(0).passed).toBe(false);
    await sync.report(checks(5, true), 0, tell);
    sync.refresh(tell);
    expect(stored()).toBe(1);
    expect(sync.draft(0).passed).toBe(true);
  });

  it("leaving marks the store again when anything was stored on the page; a store after it, at once; neither fetches a page again (L3b-2b-1, item 4)", async () => {
    const { request } = fakeFetch([
      { status: 200, body: { version: 1 } },
      { status: 200, body: { status: "completed" } },
    ]);
    const { tell, stored, refreshed, notes, completed } = teller();
    const sync = createLessonSync(BASE, 0, request);
    await sync.save(0, "a", tell);
    sync.refresh(tell);
    sync.leave(tell);
    expect(stored()).toBe(2);
    expect(sync.gone).toBe(true);
    await sync.report(checks(5, true), 0, tell);
    expect(stored()).toBe(3);
    sync.refresh(tell);
    expect(stored()).toBe(3);
    // Only the Run's refresh on the page fetches it again: the navigation already fetches the
    // page opened, and a refresh after it would fetch that page a second time.
    expect(refreshed).toEqual([true, false, false]);
    expect(notes).toEqual([]);
    expect(completed).toEqual([]);
  });

  it("a pass recorded after the page has gone is kept on the device, so Back shows it (reviewer M1 on #174)", async () => {
    let answer: (response: Response) => void = () => {};
    const request = vi.fn(() => new Promise<Response>((done) => (answer = done)));
    const { tell, changed, refreshed, completed } = teller();
    const sync = createLessonSync(BASE, 0, request);
    const reported = sync.report(checks(5, true), 0, tell);
    sync.leave(tell);
    const before = changed();
    answer(new Response(JSON.stringify({ status: "completed" }), { status: 200 }));
    await reported;
    expect(sync.draft(0).passed).toBe(true);
    expect(changed()).toBe(before + 1);
    expect(refreshed).toEqual([false]);
    expect(completed).toEqual([]);
  });

  it("not after a halt: a page stopped before the pass's answer keeps nothing more", async () => {
    let answer: (response: Response) => void = () => {};
    const request = vi.fn(() => new Promise<Response>((done) => (answer = done)));
    const { tell, changed } = teller();
    const sync = createLessonSync(BASE, 0, request);
    const reported = sync.report(checks(5, true), 0, tell);
    sync.stop(tell);
    sync.leave(tell);
    const before = changed();
    answer(new Response(JSON.stringify({ status: "completed" }), { status: 200 }));
    await reported;
    expect(changed()).toBe(before);
  });

  it("a save waiting when the page goes, stored after it: marked, with no second fetch (L3b-2b-1, item 4)", async () => {
    const { request } = fakeFetch([{ status: 200, body: { version: 1 } }]);
    const { tell, refreshed } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    sync.edit("a", tell);
    sync.leave(tell);
    await settle();
    expect(refreshed).toEqual([false]);
  });
});

describe("drafts: the text, the save after a pause, on hiding and on leaving (L3)", () => {
  it("starts from the page's code: not dirty until it changes", () => {
    const sync = createLessonSync(BASE, 2, fakeFetch([]).request, "start");
    expect(sync.draft(4)).toEqual({
      code: "start",
      baseVersion: 2,
      dirty: false,
      cursor: 4,
      mine: [],
      passed: false,
    });
    expect(sync.now.text).toBe("start");
  });

  it("a change is kept on the device at once and saved SAVE_AFTER_MS after the last change", async () => {
    const { request, calls } = fakeFetch([{ status: 200, body: { version: 3 } }]);
    const { tell, changed, stored } = teller();
    const sync = createLessonSync(BASE, 2, request, "start");
    sync.edit("a", tell);
    expect(changed()).toBe(1);
    await settle(SAVE_AFTER_MS - 1);
    sync.edit("ab", tell);
    await settle(SAVE_AFTER_MS - 1);
    expect(calls).toHaveLength(0);
    await settle(1);
    expect(calls.map((call) => call.payload)).toEqual([{ code: "ab", baseVersion: 2 }]);
    expect(sync.draft(0)).toMatchObject({ code: "ab", baseVersion: 3, dirty: false, mine: [] });
    expect(stored()).toBe(0);
    sync.edit("start", tell);
    sync.edit("ab", tell);
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(1);
  });

  it("a change back to the saved text leaves no save waiting, so leaving sends nothing (reviewer S3 on #165)", async () => {
    const { request, calls } = fakeFetch([]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 2, request, "start");
    sync.edit("a", tell);
    sync.edit("start", tell);
    sync.leave(tell);
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(0);
  });

  it("a Run's save takes the place of the one waiting", async () => {
    const { request, calls } = fakeFetch([{ status: 200, body: { version: 3 } }]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 2, request, "start");
    sync.edit("a", tell);
    await sync.save(1, "a", tell);
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(1);
  });

  it("hidden: unsaved text goes now with keepalive; saved text sends nothing", async () => {
    const { request, calls } = fakeFetch([{ status: 200, body: { version: 3 } }]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 2, request, "start");
    sync.hide(tell);
    await settle();
    expect(calls).toHaveLength(0);
    sync.edit("a", tell);
    sync.hide(tell);
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init.keepalive).toBe(true);
  });

  it("leaving with a save waiting sends it now, and nothing is kept after", async () => {
    const { request, calls } = fakeFetch([{ status: 200, body: { version: 3 } }]);
    const { tell, stored, changed } = teller();
    const sync = createLessonSync(BASE, 2, request, "start");
    sync.edit("a", tell);
    const before = changed();
    sync.leave(tell);
    await settle();
    expect(calls.map((call) => call.payload)).toEqual([{ code: "a", baseVersion: 2 }]);
    expect(calls[0]?.init.keepalive).toBe(false);
    expect(stored()).toBe(1);
    expect(changed()).toBe(before);
    sync.leave(tell);
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(1);
  });

  it("opens with the device's record: version, text, the texts sent and a waiting conflict", async () => {
    const { request, calls } = fakeFetch([]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 0, request, "starter");
    sync.open(
      reconcile(
        { code: "mine", baseVersion: 1, dirty: true, cursor: 3, mine: [], passed: true },
        { code: "theirs", version: 4 },
      ),
    );
    expect(sync.now.conflict).toEqual({ code: "theirs", version: 4 });
    expect(sync.draft(3)).toEqual({
      code: "mine",
      baseVersion: 1,
      dirty: true,
      cursor: 3,
      mine: [],
      passed: true,
    });
    sync.edit("mine2", tell);
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(0);
  });

  it("L3b-2b-1, item 4: the page left within the pause, its save stored after it had gone, shown again by Back as rendered before: the device's draft is saved again, and the 409 with that very text is taken as stored, with no conflict", async () => {
    // The page left: its draft was last written dirty at the render's version, and its save
    // was stored (version 1) after the page had gone, so the draft was not written again.
    const left = createLessonSync(
      BASE,
      0,
      fakeFetch([{ status: 200, body: { version: 1 } }]).request,
      "starter",
    );
    const { tell: leftTell } = teller();
    left.edit("typed", leftTell);
    const kept = left.draft(5);
    left.leave(leftTell);
    await settle();
    expect(kept).toMatchObject({ code: "typed", baseVersion: 0, dirty: true });
    // Back: the render from before the save (version 0, the starter) and that draft.
    const { request, calls } = fakeFetch([
      { status: 409, body: { error: "conflict", code: "typed", version: 1 } },
      { status: 200, body: { version: 2 } },
    ]);
    const { tell } = teller();
    const back = createLessonSync(BASE, 0, request, "starter");
    const opening = reconcile(kept, { code: "starter", version: 0 });
    expect(opening).toMatchObject({ code: "typed", save: true, conflict: null });
    back.open(opening);
    await back.save(-1, back.now.text, tell);
    expect(calls.map((call) => call.payload)).toEqual([{ code: "typed", baseVersion: 0 }]);
    expect(back.now.conflict).toBeNull();
    expect(back.draft(0)).toMatchObject({ code: "typed", baseVersion: 1, dirty: false });
    // The next change is saved from that version: no conflict line follows.
    back.edit("typed more", tell);
    await settle(SAVE_AFTER_MS);
    expect(calls[1]?.payload).toEqual({ code: "typed more", baseVersion: 1 });
    expect(back.now.conflict).toBeNull();
  });

  it("Use it: the newer code and its version, nothing saved", async () => {
    const { request, calls } = fakeFetch([
      { status: 409, body: { error: "conflict", code: "theirs", version: 4 } },
    ]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 1, request, "start");
    await sync.save(0, "mine", tell);
    sync.resolve(false, tell);
    expect(sync.now.conflict).toBeNull();
    expect(sync.now.text).toBe("theirs");
    expect(sync.draft(0)).toMatchObject({ code: "theirs", baseVersion: 4, dirty: false });
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(1);
    sync.resolve(false, tell);
    expect(sync.now.text).toBe("theirs");
  });

  it("Keep mine: the learner's text saved from the newer version", async () => {
    const { request, calls } = fakeFetch([
      { status: 409, body: { error: "conflict", code: "theirs", version: 4 } },
      { status: 200, body: { version: 5 } },
    ]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 1, request, "start");
    sync.edit("mine", tell);
    await sync.save(0, "mine", tell);
    sync.resolve(true, tell);
    await settle();
    expect(calls.at(-1)?.payload).toEqual({ code: "mine", baseVersion: 4 });
    expect(sync.draft(0)).toMatchObject({ code: "mine", baseVersion: 5, dirty: false });
  });

  it("Keep mine with the same text as the newer code saves nothing", async () => {
    const { request, calls } = fakeFetch([]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 1, request, "same");
    sync.open(
      reconcile(
        { code: "same2", baseVersion: 1, dirty: true, cursor: 0, mine: [], passed: false },
        { code: "x", version: 3 },
      ),
    );
    sync.edit("x", tell);
    sync.resolve(true, tell);
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(0);
  });

  it("stopped (the device was cleared under the page): said at once, nothing kept or sent, a Run's report included (L3b-2a items 2 and 4)", async () => {
    const { request, calls } = fakeFetch([]);
    const { tell, changed } = teller();
    const sync = createLessonSync(BASE, 1, request, "start");
    sync.edit("a", tell);
    expect(changed()).toBe(1);
    sync.stop(tell);
    // The page is told at the moment it stops, so its line shows then, not at the next Run.
    expect(sync.now.halted).toBe("stopped");
    expect(changed()).toBe(2);
    sync.edit("ab", tell);
    sync.hide(tell);
    await sync.save(0, "ab", tell);
    // The same account signed in again elsewhere would record this pass without its code.
    await sync.report(checks(5, true), 0, tell);
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(0);
    expect(changed()).toBe(2);
    // Stopped once: a second clearing says nothing more.
    sync.stop(tell);
    expect(changed()).toBe(2);
  });

  it("signed out (a 401): no note of its own; the page says it once, keeps the draft and sends nothing more (L3b-2a item 3)", async () => {
    const { request, calls } = fakeFetch([{ status: 401, body: { error: "signed_out" } }]);
    const { tell, changed, notes, completed } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    await sync.save(1, "a", tell);
    expect(sync.now.halted).toBe("signed_out");
    expect(notes).toEqual([]);
    const told = changed();
    // The draft is still kept on the device: signing in again and reloading brings it back.
    sync.edit("ab", tell);
    expect(changed()).toBe(told + 1);
    sync.hide(tell);
    await sync.save(2, "ab", tell);
    await sync.report(checks(5, true), 2, tell);
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(1);
    expect(completed).toEqual([]);
  });

  it("a 401 on a report stops the saves too", async () => {
    const { request, calls } = fakeFetch([{ status: 401, body: { error: "signed_out" } }]);
    const { tell, notes } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    await sync.report(checks(5, true), 0, tell);
    expect([sync.now.halted, notes]).toEqual(["signed_out", []]);
    await sync.save(1, "x", tell);
    expect(calls).toHaveLength(1);
  });

  it("ours: told once, at the first answer that proves the session is this page's user", async () => {
    const { request } = fakeFetch([
      { status: 403, body: { error: "forbidden_origin" } },
      { status: 200, body: { version: 1 } },
      { status: 200, body: { status: "attempted" } },
      { status: 200, body: { version: 2 } },
    ]);
    const { tell, ours } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    await sync.save(1, "a", tell);
    expect(ours()).toBe(0);
    await sync.save(1, "b", tell);
    expect(ours()).toBe(1);
    await sync.report(checks(5, false), 1, tell);
    await sync.save(2, "c", tell);
    expect(ours()).toBe(1);
  });

  it("a report's 200 is ours too", async () => {
    const { request } = fakeFetch([{ status: 200, body: { status: "attempted" } }]);
    const { tell, ours } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    await sync.report(checks(5, false), 1, tell);
    expect(ours()).toBe(1);
  });
});

describe("this page's draft removed by another page (security SF5 on #171)", () => {
  const otherUser = { status: 403, body: { error: "other_user" } };

  it("with unsaved text: written back at once and saved at once, so the server says whose session it is", async () => {
    const { request, calls } = fakeFetch([{ status: 200, body: { version: 1 } }]);
    const { tell, changed } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    sync.edit("typed", tell);
    const told = changed();
    await sync.heard(tell);
    expect(changed()).toBeGreaterThan(told);
    expect(calls.map((call) => call.payload.code)).toEqual(["typed"]);
    expect(sync.now.halted).toBeNull();
  });

  it("with nothing unsaved: nothing to write back, nothing sent", async () => {
    const { request, calls } = fakeFetch([]);
    const { tell, changed } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    await sync.heard(tell);
    await settle(SAVE_AFTER_MS);
    expect([calls.length, changed()]).toEqual([0, 0]);
  });

  it("no loop: once its save is refused as another user's, the page stops, and a later removal is neither written back nor answered", async () => {
    const { request, calls } = fakeFetch([otherUser]);
    const { tell, changed } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    sync.edit("typed", tell);
    await sync.heard(tell);
    expect(sync.now.halted).toBe("other_user");
    const told = changed();
    for (let i = 0; i < 3; i += 1) await sync.heard(tell);
    await settle(SAVE_AFTER_MS);
    expect([calls.length, changed()]).toEqual([1, told]);
  });

  it("a stopped page writes nothing back", async () => {
    const { request, calls } = fakeFetch([]);
    const { tell, changed } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    sync.edit("typed", tell);
    sync.stop(tell);
    const told = changed();
    await sync.heard(tell);
    expect([calls.length, changed()]).toEqual([0, told]);
  });

  it("signed out, then the device cleared: the page stops keeping its draft (reviewer M1 on #173)", async () => {
    const { request } = fakeFetch([{ status: 401, body: { error: "signed_out" } }]);
    const { tell, changed } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    await sync.save(1, "a", tell);
    expect(sync.now.halted).toBe("signed_out");
    sync.stop(tell);
    expect(sync.now.halted).toBe("stopped");
    const told = changed();
    sync.edit("ab", tell);
    expect(changed()).toBe(told);
  });

  it("the removal heard before the clearing: written back, its save answered 401, so the page stops and keeps nothing (reviewer M1 on #173; security SF7)", async () => {
    const { request, calls } = fakeFetch([{ status: 401, body: { error: "signed_out" } }]);
    const { tell, changed } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    sync.edit("typed", tell);
    await sync.heard(tell);
    expect(calls).toHaveLength(1);
    // Without an announced clearing (or with it lost), the 401 itself says a sign-out did it.
    expect(sync.now.halted).toBe("stopped");
    const told = changed();
    sync.stop(tell);
    sync.edit("more", tell);
    expect(changed()).toBe(told);
  });

  it("a later 401, after a written-back draft's save could not be sent, stops the page too", async () => {
    const { request } = fakeFetch(["reject", { status: 401, body: { error: "signed_out" } }]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    sync.edit("typed", tell);
    await sync.heard(tell);
    expect(sync.now.halted).toBeNull();
    sync.edit("typed more", tell);
    await settle(SAVE_AFTER_MS);
    expect(sync.now.halted).toBe("stopped");
  });

  it("after a written-back draft's save is accepted, a later 401 is a session that ended, not a sign-out elsewhere (#166, from the reviews of #173)", async () => {
    const { request } = fakeFetch([
      { status: 200, body: { version: 1 } },
      { status: 401, body: { error: "signed_out" } },
    ]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    sync.edit("typed", tell);
    await sync.heard(tell);
    expect(sync.now.halted).toBeNull();
    sync.edit("typed more", tell);
    await settle(SAVE_AFTER_MS);
    expect(sync.now.halted).toBe("signed_out");
  });

  it("a 401 with no removal heard is a signed-out page, which keeps its draft", async () => {
    const { request } = fakeFetch([{ status: 401, body: { error: "signed_out" } }]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    sync.edit("typed", tell);
    await settle(SAVE_AFTER_MS);
    expect(sync.now.halted).toBe("signed_out");
  });

  for (const [state, setUp] of [
    [
      "signed out",
      async (sync: ReturnType<typeof createLessonSync>, tell: Tell) => {
        await sync.save(1, "a", tell);
        sync.edit("ab", tell);
      },
    ],
    [
      "holding a conflict",
      async (sync: ReturnType<typeof createLessonSync>, tell: Tell) => {
        await sync.save(1, "a", tell);
        sync.edit("ab", tell);
      },
    ],
  ] as const) {
    it(`${state}: no save can follow, so nothing is written back, and the page stops keeping its draft (security SF8)`, async () => {
      const first =
        state === "signed out"
          ? { status: 401, body: { error: "signed_out" } }
          : { status: 409, body: { error: "conflict", code: "theirs", version: 4 } };
      const { request, calls } = fakeFetch([first]);
      const { tell, changed } = teller();
      const sync = createLessonSync(BASE, 0, request, "start");
      await setUp(sync, tell);
      // What the page is told while it hears the removal: once, already stopped, so the page
      // removes its draft and never writes it back (qa on #173: a tab held by a conflict wrote
      // it back, sent nothing and said nothing).
      const seen: unknown[] = [];
      await sync.heard({ ...tell, changed: () => seen.push(sync.now.halted) });
      // A removal with no clearing announced: the account changed in another tab (designer,
      // L3b-2b-1; "you signed out" would usually be false).
      expect(seen).toEqual(["changed"]);
      expect(calls).toHaveLength(1);
      expect(sync.now.halted).toBe("changed");
      // An announced clearing heard after it says more: a sign-out.
      sync.stop(tell);
      expect(sync.now.halted).toBe("stopped");
      const told = changed();
      sync.edit("abc", tell);
      expect(changed()).toBe(told);
    });
  }
});

describe("the page's user tag and another user's session (issue #166)", () => {
  const TAG = "A1b2C3d4E5f6G7h-";
  const otherUser = { status: 403, body: { error: "other_user" } };

  it("every save and report carries the tag", async () => {
    const { request, calls } = fakeFetch([
      { status: 200, body: { version: 1 } },
      { status: 200, body: { status: "attempted" } },
    ]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 0, request, "start", TAG);
    await sync.save(1, "a", tell);
    await sync.report(checks(5, false), 1, tell);
    expect(calls.map((call) => call.payload.user)).toEqual([TAG, TAG]);
  });

  it("other_user on a save: the page stops, says so once, and sends nothing more", async () => {
    const { request, calls } = fakeFetch([otherUser]);
    const { tell, notes, changed } = teller();
    const sync = createLessonSync(BASE, 0, request, "start", TAG);
    sync.edit("a", tell);
    await settle(SAVE_AFTER_MS);
    expect(sync.now.halted).toBe("other_user");
    expect(notes).toEqual([]);
    const told = changed();
    sync.edit("ab", tell);
    sync.hide(tell);
    await sync.save(1, "ab", tell);
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(1);
    expect(changed()).toBe(told);
  });

  it("other_user on a report: nothing completes, no note of its own, and saves stop too", async () => {
    const { request, calls } = fakeFetch([otherUser]);
    const { tell, notes, completed } = teller();
    const sync = createLessonSync(BASE, 0, request, "start", TAG);
    await sync.start(
      async () => {},
      () => {},
    );
    await sync.report(checks(5, true), 1, tell);
    expect([completed, notes, sync.now.halted]).toEqual([[], [], "other_user"]);
    await sync.save(1, "x", tell);
    expect(calls).toHaveLength(1);
  });

  it("after other_user the page sends nothing more, its reports included (security SF1 on #171)", async () => {
    const { request, calls } = fakeFetch([otherUser]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 0, request, "start", TAG);
    sync.edit("a", tell);
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(1);
    await sync.report(checks(5, true), 0, tell);
    expect(calls).toHaveLength(1);
  });

  for (const [first, second] of [
    [{ status: 401, body: { error: "signed_out" } }, otherUser],
    [otherUser, { status: 401, body: { error: "signed_out" } }],
  ]) {
    it(`a save and a report on their way, answered ${first!.status} then ${second!.status}: one line, other_user's (they never stack)`, async () => {
      const { request, calls } = fakeFetch([first!, second!]);
      const { tell } = teller();
      const sync = createLessonSync(BASE, 0, request, "start", TAG);
      const saved = sync.save(1, "a", tell);
      const reported = sync.report(checks(5, true), 1, tell);
      await Promise.all([saved, reported]);
      expect(calls).toHaveLength(2);
      expect(sync.now.halted).toBe("other_user");
    });
  }

  it("the texts sent without an answer are capped at MINE, the newest kept", async () => {
    const { request } = fakeFetch(Array.from({ length: MINE + 5 }, () => "reject" as const));
    const { tell } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    for (let i = 0; i < MINE + 5; i += 1) await sync.save(-1, `t${i}`, tell);
    const mine = sync.draft(0).mine;
    expect(mine).toHaveLength(MINE);
    expect(mine.at(-1)).toBe(`t${MINE + 4}`);
    expect(mine[0]).toBe("t5");
  });
});

describe("the tests route's answer about the session's user (L3b-2b-1; security on the plan)", () => {
  it("same: true confirms the page once, as a first accepted save would", async () => {
    const { request } = fakeFetch([{ status: 200, body: { version: 1 } }]);
    const { tell, ours } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    sync.confirm(true, tell);
    expect(ours()).toBe(1);
    sync.confirm(true, tell);
    await sync.save(1, "a", tell);
    expect(ours()).toBe(1);
    expect(sync.now.halted).toBeNull();
  });

  it("same: false stops the page as another user's at once: nothing is sent after it", async () => {
    const { request, calls } = fakeFetch([]);
    const { tell, ours, changed } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    sync.confirm(false, tell);
    expect([sync.now.halted, ours(), changed()]).toEqual(["other_user", 0, 1]);
    sync.edit("a", tell);
    await sync.save(1, "a", tell);
    await sync.report(checks(5, true), 1, tell);
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(0);
  });

  it("anything else (an older server, a malformed answer, no answer) neither confirms nor stops", () => {
    const { tell, ours, changed } = teller();
    const sync = createLessonSync(BASE, 0, vi.fn(), "start");
    for (const odd of [undefined, null, "true", 1, {}, []]) sync.confirm(odd, tell);
    expect([sync.now.halted, ours(), changed()]).toEqual([null, 0, 0]);
  });
});

describe("a save after a pause that fails (L3b-2b-1, state 1)", () => {
  type Pause = { lines: (string | null)[] };
  const pauser = () => {
    const seen: Pause = { lines: [] };
    const base = teller();
    const tell: Tell = { ...base.tell, pause: (text) => seen.lines.push(text) };
    return { ...base, tell, seen };
  };

  for (const [answer, line] of [
    ["reject", "lesson.pauseUnreached"],
    ["hang", "lesson.pauseUnanswered"],
    [{ status: 429, body: { error: "rate_limited" } }, "refusal.rate_limited"],
    [{ status: 413, body: { error: "too_large" } }, "refusal.too_large"],
  ] as const) {
    it(`${typeof answer === "string" ? answer : answer.status}: one line in the slot under Run, not a note under the console`, async () => {
      const { request } = fakeFetch([answer]);
      const { tell, seen, notes } = pauser();
      const sync = createLessonSync(BASE, 0, request, "start");
      sync.edit("a", tell);
      await settle(SAVE_AFTER_MS + WAIT_MS);
      expect(seen.lines).toEqual([line]);
      expect(notes).toEqual([]);
    });
  }

  it("the line's promise holds: the next change schedules a save, and its acceptance clears the line", async () => {
    const { request, calls } = fakeFetch(["reject", { status: 200, body: { version: 1 } }]);
    const { tell, seen } = pauser();
    const sync = createLessonSync(BASE, 0, request, "start");
    sync.edit("a", tell);
    await settle(SAVE_AFTER_MS);
    sync.edit("ab", tell);
    await settle(SAVE_AFTER_MS);
    expect(calls.map((call) => call.payload.code)).toEqual(["a", "ab"]);
    expect(seen.lines).toEqual(["lesson.pauseUnreached", null]);
  });

  it("the line's promise holds: a Run's save is sent after it, and its own failure is a note, not the line", async () => {
    const { request, calls } = fakeFetch(["reject", "reject"]);
    const { tell, seen, notes } = pauser();
    const sync = createLessonSync(BASE, 0, request, "start");
    sync.edit("a", tell);
    await settle(SAVE_AFTER_MS);
    await sync.start(
      async (id) => sync.save(id, "a", tell),
      () => {},
    );
    expect(calls).toHaveLength(2);
    expect(seen.lines).toEqual(["lesson.pauseUnreached"]);
    expect(notes).toEqual(["lesson.codeUnreached"]);
  });

  it("signed_out, other_user and a conflict go where they went: no line", async () => {
    for (const answer of [
      { status: 401, body: { error: "signed_out" } },
      { status: 403, body: { error: "other_user" } },
      { status: 409, body: { error: "conflict", code: "theirs", version: 3 } },
    ]) {
      const { request } = fakeFetch([answer]);
      const { tell, seen } = pauser();
      const sync = createLessonSync(BASE, 0, request, "start");
      sync.edit("a", tell);
      await settle(SAVE_AFTER_MS);
      expect(seen.lines, String(answer.status)).toEqual([]);
    }
  });
});

describe("a stopped page holding a conflict (architect's ruling D5, L3b-2b-1)", () => {
  const conflict = { status: 409, body: { error: "conflict", code: "theirs", version: 3 } };
  for (const [why, stopIt] of [
    ["stopped", (sync: ReturnType<typeof createLessonSync>, tell: Tell) => sync.stop(tell)],
    ["changed", (sync: ReturnType<typeof createLessonSync>, tell: Tell) => void sync.heard(tell)],
    [
      "other_user",
      (sync: ReturnType<typeof createLessonSync>, tell: Tell) => sync.confirm(false, tell),
    ],
  ] as const) {
    it(`${why}: resolve does nothing, sends nothing and changes no text`, async () => {
      const { request, calls } = fakeFetch([conflict]);
      const { tell, changed } = teller();
      const sync = createLessonSync(BASE, 0, request, "start");
      sync.edit("mine", tell);
      await sync.save(1, "mine", tell);
      expect(sync.now.conflict).not.toBeNull();
      stopIt(sync, tell);
      await settle();
      expect(sync.now.halted).toBe(why);
      const told = changed();
      for (const keep of [true, false]) sync.resolve(keep, tell);
      await settle(SAVE_AFTER_MS);
      expect([calls.length, changed(), sync.now.text]).toEqual([1, told, "mine"]);
    });
  }

  it("signed_out: resolve does nothing either", async () => {
    const { request, calls } = fakeFetch([
      conflict,
      { status: 401, body: { error: "signed_out" } },
    ]);
    const { tell } = teller();
    const sync = createLessonSync(BASE, 0, request, "start");
    sync.edit("mine", tell);
    await sync.save(1, "mine", tell);
    await sync.report(checks(5, false), 1, tell);
    expect(sync.now.halted).toBe("signed_out");
    sync.resolve(false, tell);
    await settle(SAVE_AFTER_MS);
    expect([calls.length, sync.now.text]).toEqual([2, "mine"]);
  });
});

// The architect's Q2 (L3b-2b-2): a pass whose report got no answer is kept as `queued` in the
// lesson's draft, and only this lesson's page sends it: when it opens and at each `online`.
describe("a queued pass (L3b-2b-2)", () => {
  // Queued only while the browser says it is offline (the architect's addendum, point 1).
  beforeEach(() => vi.stubGlobal("navigator", { onLine: false }));
  afterEach(() => vi.unstubAllGlobals());

  it("online, a pass that gets no answer or is not reached is not queued, and the note is told", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    const { request } = fakeFetch(["reject", "hang"]);
    const { tell, notes, queuedTold } = teller({ keeps: true });
    const sync = createLessonSync(BASE, 0, request);
    await sync.report(checks(5, true), 0, tell);
    const second = sync.report(checks(5, true), 0, tell);
    await settle(WAIT_MS);
    await second;
    expect(queuedTold).toEqual([]);
    expect(sync.draft(0)).not.toHaveProperty("queued");
    expect(notes).toEqual(["lesson.unreached", "lesson.unanswered"]);
  });

  const PASS = { passed: true, total: 5, failedCheck: null };
  const queuedOpening = (queued: object | undefined = PASS) =>
    reconcile(
      {
        code: "mine",
        baseVersion: 1,
        dirty: false,
        cursor: 0,
        mine: [],
        passed: false,
        ...(queued ? { queued } : {}),
      } as Parameters<typeof reconcile>[0],
      { code: "mine", version: 1 },
    );

  it("a pass that gets no answer, or is not reached, is queued and told; a fail never is", async () => {
    const { request } = fakeFetch(["reject", "hang", "reject"]);
    const { tell, notes, queuedTold } = teller({ keeps: true });
    const sync = createLessonSync(BASE, 0, request, "", "tag");
    await sync.report(checks(5, true), 0, tell);
    expect(sync.draft(0).queued).toEqual(PASS);
    expect(sync.now.queued).toBe(true);
    const second = sync.report(checks(5, true), 0, tell);
    await settle(WAIT_MS);
    await second;
    expect(queuedTold).toEqual([true, true]);
    expect(notes).toEqual([]);
    const failing = createLessonSync(BASE, 0, request, "", "tag");
    await failing.report(checks(5, false), 0, tell);
    expect(failing.draft(0)).not.toHaveProperty("queued");
    // Offline, a fail's unsent report gives no note: the offline line says why.
    expect(notes).toEqual([]);
  });

  it("where the device keeps nothing, the learner is told as before", async () => {
    const { request } = fakeFetch(["reject"]);
    const { tell, notes, queuedTold } = teller({ keeps: false });
    const sync = createLessonSync(BASE, 0, request);
    await sync.report(checks(5, true), 0, tell);
    expect(queuedTold).toEqual([true]);
    expect(notes).toEqual(["lesson.unreached"]);
    expect(sync.draft(0)).not.toHaveProperty("queued");
    await sync.online(tell);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("nothing is queued by a stopped page, and a refused report is not queued", async () => {
    const { request, calls } = fakeFetch([{ status: 429, body: { error: "rate_limited" } }]);
    const { tell } = teller({ keeps: true });
    const sync = createLessonSync(BASE, 0, request);
    await sync.report(checks(5, true), 0, tell);
    expect(sync.draft(0)).not.toHaveProperty("queued");
    sync.stop(tell);
    await sync.report(checks(5, true), 0, tell);
    expect(calls).toHaveLength(1);
    expect(sync.draft(0)).not.toHaveProperty("queued");
  });

  it("sent with the page's user tag; recorded, it is cleared, the pass kept and the done card told", async () => {
    const { request, calls } = fakeFetch([{ status: 200, body: { status: "completed" } }]);
    const { tell, completed, stored } = teller({ keeps: true });
    const sync = createLessonSync(BASE, 1, request, "mine", "tag");
    sync.open(queuedOpening());
    await sync.sendQueued(tell);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${BASE}/run`);
    expect(calls[0]?.payload).toEqual({ ...PASS, user: "tag" });
    expect(completed).toEqual([true]);
    expect(sync.draft(0)).not.toHaveProperty("queued");
    expect(sync.draft(0).passed).toBe(true);
    sync.refresh(tell);
    expect(stored()).toBe(1);
    // Nothing left to send.
    await sync.sendQueued(tell);
    expect(calls).toHaveLength(1);
  });

  it("recorded after a newer Run, it is not that Run's: no done card for it", async () => {
    const { request } = fakeFetch([
      { status: 200, body: { status: "completed" } },
      { status: 200, body: { status: "completed" } },
    ]);
    const { tell, completed } = teller({ keeps: true });
    const sync = createLessonSync(BASE, 1, request);
    sync.open(queuedOpening());
    await sync.start(
      async () => {},
      () => {},
    );
    await sync.sendQueued(tell);
    expect(completed).toEqual([false]);
  });

  it("one send at a time: a second call while one is on its way sends nothing more", async () => {
    const { request, calls } = fakeFetch(["hang"]);
    const { tell } = teller({ keeps: true });
    const sync = createLessonSync(BASE, 1, request);
    sync.open(queuedOpening());
    const first = sync.sendQueued(tell);
    const again = sync.sendQueued(tell);
    await settle(WAIT_MS);
    await Promise.all([first, again]);
    expect(calls).toHaveLength(1);
    // Unanswered: still queued, for the next open or `online`.
    expect(sync.draft(0).queued).toEqual(PASS);
  });

  it("no answer, not reached, rate limited or failed: it stays queued, and nothing is told", async () => {
    const { request, calls } = fakeFetch([
      "reject",
      { status: 429, body: { error: "rate_limited" } },
      { status: 500, body: { error: "failed" } },
    ]);
    const { tell, notes, completed } = teller({ keeps: true });
    const sync = createLessonSync(BASE, 1, request);
    sync.open(queuedOpening());
    for (let i = 0; i < 3; i += 1) await sync.sendQueued(tell);
    expect(calls).toHaveLength(3);
    expect(sync.draft(0).queued).toEqual(PASS);
    expect(notes).toEqual([]);
    expect(completed).toEqual([]);
  });

  it("the lesson or its exercise gone (not found, invalid): it is dropped and the refusal told", async () => {
    for (const error of ["not_found", "invalid"]) {
      const { request } = fakeFetch([{ status: error === "invalid" ? 400 : 404, body: { error } }]);
      const { tell, notes } = teller({ keeps: true });
      const sync = createLessonSync(BASE, 1, request);
      sync.open(queuedOpening());
      await sync.sendQueued(tell);
      expect(sync.draft(0)).not.toHaveProperty("queued");
      expect(notes).toEqual([`refusal.${error}`]);
    }
  });

  it("a 401: kept, and the page stops as signed out; another user's session: the page stops", async () => {
    const signedOut = fakeFetch([{ status: 401, body: { error: "signed_out" } }]);
    const one = teller({ keeps: true });
    const sync = createLessonSync(BASE, 1, signedOut.request);
    sync.open(queuedOpening());
    await sync.sendQueued(one.tell);
    expect(sync.now.halted).toBe("signed_out");
    expect(sync.draft(0).queued).toEqual(PASS);
    expect(sync.now.queued).toBe(true);
    const other = fakeFetch([{ status: 403, body: { error: "other_user" } }]);
    const two = teller({ keeps: true });
    const theirs = createLessonSync(BASE, 1, other.request);
    theirs.open(queuedOpening());
    await theirs.sendQueued(two.tell);
    expect(theirs.now.halted).toBe("other_user");
    // A stopped page sends no more.
    await theirs.sendQueued(two.tell);
    expect(other.calls).toHaveLength(1);
  });

  it("is sent before the report of a new Run from the page, never after it", async () => {
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    const order: string[] = [];
    const request = vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { total: number };
      order.push(`start ${body.total}`);
      if (body.total === 5) await held;
      order.push(`end ${body.total}`);
      return new Response(JSON.stringify({ status: "completed" }), { status: 200 });
    });
    const { tell } = teller({ keeps: true });
    const sync = createLessonSync(BASE, 1, request);
    sync.open(queuedOpening());
    const queued = sync.sendQueued(tell);
    const report = sync.report(checks(3, true), 0, tell);
    await settle();
    expect(order).toEqual(["start 5"]);
    release();
    await Promise.all([queued, report]);
    expect(order).toEqual(["start 5", "end 5", "start 3", "end 3"]);
  });

  it("a Run sends a queued pass first, then its own report; a pass recorded ends the queue (second addendum)", async () => {
    const { request, calls } = fakeFetch([
      "reject",
      { status: 200, body: { status: "completed" } },
    ]);
    const { tell } = teller({ keeps: true });
    const sync = createLessonSync(BASE, 1, request);
    sync.open(queuedOpening());
    await sync.report(checks(3, true), 0, tell);
    expect(calls.map((c) => c.payload.total)).toEqual([5, 3]);
    expect(sync.draft(0)).not.toHaveProperty("queued");
    await sync.sendQueued(tell);
    expect(calls).toHaveLength(2);
    // With nothing queued, a Run sends only its own report.
    await sync.report(checks(3, true), 0, tell);
    expect(calls.map((c) => c.payload.total)).toEqual([5, 3, 3]);
  });

  it("after the page has gone, a pass with no answer is still queued and the device told", async () => {
    const { request } = fakeFetch(["reject"]);
    const { tell, changed, queuedTold } = teller({ keeps: true });
    const sync = createLessonSync(BASE, 0, request);
    sync.setGone(true);
    await sync.report(checks(5, true), 0, tell);
    expect(sync.draft(0).queued).toEqual(PASS);
    expect(changed()).toBe(1);
    expect(queuedTold).toEqual([]);
  });

  it("after the page has gone, a page stopped while its report was on its way tells the device nothing (security)", async () => {
    let fail = () => {};
    const request = vi.fn(
      () => new Promise<Response>((_, no) => (fail = () => no(new TypeError("offline")))),
    );
    const { tell, changed } = teller({ keeps: true });
    const sync = createLessonSync(BASE, 0, request);
    const report = sync.report(checks(5, true), 0, tell);
    await settle();
    sync.setGone(true);
    sync.stop(tell);
    fail();
    await report;
    expect(changed()).toBe(0);
  });

  it("a queued send answered after the page has gone is written to the device: recorded, the pass; another answer, the queue as it stands (reviewer)", async () => {
    for (const [answer, draft] of [
      [{ status: 200, body: { status: "completed" } }, { passed: true }],
      [{ status: 404, body: { error: "not_found" } }, { passed: false }],
    ] as const) {
      let release = () => {};
      const held = new Promise<void>((done) => (release = done));
      const { request } = fakeFetch([answer]);
      const slow = vi.fn(async (url: string, init: RequestInit) => {
        await held;
        return request(url, init);
      });
      const { tell, changed } = teller({ keeps: true });
      const sync = createLessonSync(BASE, 1, slow);
      sync.open(queuedOpening());
      const queue = sync.sendQueued(tell);
      sync.setGone(true);
      release();
      await queue;
      expect(changed()).toBe(1);
      expect(sync.draft(0)).toMatchObject(draft);
      expect(sync.draft(0)).not.toHaveProperty("queued");
    }
  });

  it("a halt that removes the draft ends the queue; a sign-out keeps it (reviewer M1)", async () => {
    const halts: [string, (sync: LessonSync, tell: Tell) => unknown][] = [
      ["stopped", (sync, tell) => sync.stop(tell)],
      ["other_user", (sync, tell) => sync.confirm(false, tell)],
      ["changed", (sync, tell) => sync.heard(tell)],
    ];
    for (const [why, stop] of halts) {
      const { request } = fakeFetch([{ status: 401, body: { error: "signed_out" } }]);
      const { tell } = teller({ keeps: true });
      const sync = createLessonSync(BASE, 1, request);
      sync.open(queuedOpening());
      await sync.sendQueued(tell);
      expect(sync.now).toMatchObject({ halted: "signed_out", queued: true });
      await stop(sync, tell);
      expect(sync.now, why).toMatchObject({ halted: why, queued: false });
      expect(sync.draft(0), why).not.toHaveProperty("queued");
    }
  });

  it("a page stopped while its queued pass was on its way sends no report of its own (reviewer)", async () => {
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    const request = vi.fn(async () => {
      await held;
      return new Response("{}", { status: 503 });
    });
    const { tell } = teller({ keeps: true });
    const sync = createLessonSync(BASE, 1, request);
    sync.open(queuedOpening());
    const queue = sync.sendQueued(tell);
    const report = sync.report(checks(3, true), 0, tell);
    sync.stop(tell);
    release();
    await Promise.all([queue, report]);
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("back online (L3b-2b-2): the queued pass, and text not yet saved", () => {
  it("offline, a failed Run's report that cannot be sent gives no note; a pass the device cannot queue still does", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    try {
      const { request } = fakeFetch(["reject", "reject"]);
      const { tell, notes } = teller({ keeps: false });
      const sync = createLessonSync(BASE, 0, request);
      await sync.report(checks(5, false), 0, tell);
      expect(notes).toEqual([]);
      await sync.report(checks(5, true), 0, tell);
      expect(notes).toEqual(["lesson.unreached"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("online, a failed Run's report that cannot be sent is told as before", async () => {
    const { request } = fakeFetch(["reject"]);
    const { tell, notes } = teller();
    const sync = createLessonSync(BASE, 0, request);
    await sync.report(checks(5, false), 0, tell);
    expect(notes).toEqual(["lesson.unreached"]);
  });

  it("offline, a Run's save that fails gives the pause line, which the offline line stands in for, not a note", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    try {
      const { request } = fakeFetch(["reject"]);
      const paused: (string | null)[] = [];
      const { tell, notes } = teller();
      const sync = createLessonSync(BASE, 1, request, "mine");
      await sync.start(
        (id) => sync.save(id, "typed", { ...tell, pause: (text) => paused.push(text) }),
        () => {},
      );
      expect(sync.latest).toBe(1);
      expect(notes).toEqual([]);
      expect(paused).toEqual(["lesson.pauseUnreached"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("sends the queue and saves the text typed since the last confirmed save", async () => {
    const { request, calls } = fakeFetch(["reject", { status: 200, body: { version: 2 } }]);
    const { tell } = teller({ keeps: true });
    const sync = createLessonSync(BASE, 1, request, "mine");
    sync.edit("mine, typed offline", tell);
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(1);
    await sync.online(tell);
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.url).toBe(`${BASE}/code`);
    expect(calls[1]?.payload).toMatchObject({ code: "mine, typed offline", baseVersion: 1 });
    expect(sync.draft(0).dirty).toBe(false);
  });

  it("saves nothing when all is saved, or on a stopped page", async () => {
    const { request, calls } = fakeFetch([]);
    const { tell } = teller({ keeps: true });
    const sync = createLessonSync(BASE, 1, request, "mine");
    await sync.online(tell);
    sync.edit("typed", tell);
    sync.stop(tell);
    await sync.online(tell);
    await settle(SAVE_AFTER_MS);
    expect(calls).toHaveLength(0);
  });
});

// The architect's second addendum: a browser can say it is online before requests get
// through, so after `online` only, at most two more attempts, 2 and then 4 s after the
// previous one answered, while a pass is queued or text unsaved.
describe("after online: at most two more attempts (L3b-2b-2, second addendum)", () => {
  beforeEach(() => vi.stubGlobal("navigator", { onLine: true }));
  afterEach(() => vi.unstubAllGlobals());
  const PASS = { passed: true, total: 5, failedCheck: null };
  /** A page whose device holds a queued pass and, unless `saved`, text not yet saved. */
  function page(answers: Parameters<typeof fakeFetch>[0], { saved = false, newer = false } = {}) {
    const { request, calls } = fakeFetch(answers);
    const paused: (string | null)[] = [];
    const told = teller({ keeps: true });
    const tell = { ...told.tell, pause: (text: string | null) => paused.push(text) };
    const sync = createLessonSync(BASE, 1, request, "mine");
    const draft = { code: saved ? "mine" : "typed offline", baseVersion: 1, dirty: !saved };
    sync.open(
      reconcile(
        { ...draft, cursor: 0, mine: [], passed: false, queued: PASS } as Parameters<
          typeof reconcile
        >[0],
        { code: newer ? "theirs" : "mine", version: newer ? 2 : 1 },
      ),
    );
    const kinds = () => calls.map((c) => (c.url.endsWith("/run") ? "run" : "code"));
    return { sync, tell, told, calls, kinds, paused };
  }

  it("the first retry succeeds: recorded once, the text saved, and no further attempt", async () => {
    const p = page([
      "reject",
      "reject",
      { status: 200, body: { status: "completed" } },
      { status: 200, body: { version: 2 } },
    ]);
    const done = p.sync.online(p.tell);
    await settle();
    expect(p.kinds()).toEqual(["run", "code"]);
    await settle(1_999);
    expect(p.calls).toHaveLength(2);
    await settle(1);
    await done;
    expect(p.kinds()).toEqual(["run", "code", "run", "code"]);
    expect(p.told.completed).toEqual([true]);
    expect(p.sync.draft(0)).not.toHaveProperty("queued");
    expect(p.sync.draft(0).dirty).toBe(false);
    await settle(20_000);
    expect(p.calls).toHaveLength(4);
  });

  it("both retries fail: three attempts of each, 2 and then 4 s apart, then nothing; the pause line told, the pass still queued", async () => {
    const p = page(Array(6).fill("reject"));
    const done = p.sync.online(p.tell);
    await settle();
    expect(p.calls).toHaveLength(2);
    await settle(2_000);
    expect(p.calls).toHaveLength(4);
    await settle(3_999);
    expect(p.calls).toHaveLength(4);
    await settle(1);
    await done;
    expect(p.kinds()).toEqual(["run", "code", "run", "code", "run", "code"]);
    await settle(60_000);
    expect(p.calls).toHaveLength(6);
    expect(p.paused).toContain("lesson.pauseUnreached");
    expect(p.sync.draft(0).queued).toEqual(PASS);
    expect(p.told.notes).toEqual([]);
  });

  it.each([
    ["the browser is offline again", () => vi.stubGlobal("navigator", { onLine: false })],
    ["the page stopped (cleared elsewhere)", (p: ReturnType<typeof page>) => p.sync.stop(p.tell)],
    ["the page has gone", (p: ReturnType<typeof page>) => p.sync.setGone(true)],
  ])("cancelled before it fires when %s", async (_, cancel) => {
    const p = page(Array(6).fill("reject"));
    const done = p.sync.online(p.tell);
    await settle();
    cancel(p);
    await settle(10_000);
    await done;
    expect(p.calls).toHaveLength(2);
  });

  it.each([
    ["signed_out", 401],
    ["other_user", 403],
  ] as const)("cancelled when an answer halts the page (%s)", async (error, status) => {
    const p = page([
      { status, body: { error } },
      { status, body: { error } },
    ]);
    const done = p.sync.online(p.tell);
    await settle(10_000);
    await done;
    expect(p.sync.now.halted).toBe(error);
    expect(p.calls).toHaveLength(2);
  });

  it("cancelled when nothing is pending any more: a Run recorded the queued pass meanwhile", async () => {
    const p = page(
      ["reject", { status: 200, body: { status: "completed" } }, { status: 200, body: {} }],
      { saved: true },
    );
    const done = p.sync.online(p.tell);
    await settle();
    expect(p.kinds()).toEqual(["run"]);
    // The Run's report sends the queued pass first: recorded.
    await p.sync.report(checks(3, true), 0, p.tell);
    await settle(10_000);
    await done;
    expect(p.calls).toHaveLength(3);
  });

  it("a later online starts its own sequence; the earlier one's retry does not fire", async () => {
    const p = page(Array(8).fill("reject"));
    const first = p.sync.online(p.tell);
    await settle(1_000);
    expect(p.calls).toHaveLength(2);
    const second = p.sync.online(p.tell);
    await settle();
    expect(p.calls).toHaveLength(4);
    // 2 s after the first answered: cancelled.
    await settle(1_500);
    expect(p.calls).toHaveLength(4);
    // 2 s after the second answered: its retry.
    await settle(500);
    expect(p.calls).toHaveLength(6);
    await settle(60_000);
    await Promise.all([first, second]);
    expect(p.calls).toHaveLength(8);
  });

  it("with a conflict waiting, the pass is retried and the save is not", async () => {
    const p = page(Array(3).fill("reject"), { newer: true });
    expect(p.sync.now.conflict).not.toBeNull();
    const done = p.sync.online(p.tell);
    await settle(10_000);
    await done;
    expect(p.kinds()).toEqual(["run", "run", "run"]);
  });

  it("no retry after the send made when the page opens", async () => {
    const p = page(["reject"], { saved: true });
    await p.sync.sendQueued(p.tell);
    await settle(20_000);
    expect(p.calls).toHaveLength(1);
  });
});
