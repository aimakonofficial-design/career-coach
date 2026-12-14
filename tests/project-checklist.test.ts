import { afterEach, describe, expect, it, vi } from "vitest";
import {
  outcomeOf,
  SAVE_WAIT_MS,
  sendTick,
  settle,
  start,
  tick,
  type Checklist,
} from "@/lib/project-checklist";

// Plan item J1b-1b (row J1b-1b; the designer's strings, section D): what the project page shows
// of each tick, apart from the page. A refused or failed tick puts its box back to the last
// saved state, with the item's line; every other item keeps what it had; `other_user` stops
// the page, and nothing more is sent.
const two = () =>
  start([
    { key: "d01", done: false },
    { key: "d02", done: true },
  ]);
const answer = (d01: boolean, d02: boolean) => ({
  items: [
    { key: "d01", done: d01 },
    { key: "d02", done: d02 },
  ],
});
const must = (c: Checklist | null): Checklist => {
  if (!c) throw new Error("expected a change to send");
  return c;
};

describe("outcomeOf: what an answer of the project route, or the lack of one, comes to", () => {
  it("the whole checklist on success", () => {
    const data = [{ key: "d01", done: true, href: null }];
    expect(outcomeOf({ ok: true, data })).toEqual({ items: data });
  });

  it("each refusal its own line; other_user stops the page; anything else is failed", () => {
    expect(outcomeOf({ ok: false, error: "rate_limited", retryAt: "x" })).toBe("rateLimited");
    expect(outcomeOf({ ok: false, error: "signed_out" })).toBe("signedOut");
    expect(outcomeOf({ ok: false, error: "not_found" })).toBe("notFound");
    expect(outcomeOf({ ok: false, error: "invalid" })).toBe("invalid");
    expect(outcomeOf({ ok: false, error: "failed" })).toBe("failed");
    expect(outcomeOf({ ok: false, error: "other_user" })).toBe("stopped");
    expect(outcomeOf({ ok: false, error: "forbidden_origin" })).toBe("failed");
    expect(outcomeOf({ ok: false, error: "toString" })).toBe("failed");
    expect(outcomeOf({ ok: true, data: "not a list" })).toBe("failed");
    expect(outcomeOf(null)).toBe("failed");
    expect(outcomeOf(undefined)).toBe("failed");
  });

  it("no answer: unreached when the request could not go, unanswered when none came in time", () => {
    expect(outcomeOf("unreached")).toBe("unreached");
    expect(outcomeOf("unanswered")).toBe("unanswered");
  });
});

describe("tick and settle", () => {
  it("a tick shows the new state at once, and the change to send is that state", () => {
    const c = must(tick(two(), "d01"));
    expect(c.shown).toEqual({ d01: true, d02: true });
    expect(c.saved).toEqual({ d01: false, d02: true });
    expect(c.sending).toEqual({ d01: 1 });
    expect(must(tick(two(), "d02")).shown.d02).toBe(false);
  });

  it("a saved tick takes the server's checklist for every item not being sent", () => {
    let c = must(tick(two(), "d01"));
    c = settle(c, "d01", answer(true, false));
    expect(c.saved).toEqual({ d01: true, d02: false });
    expect(c.shown).toEqual({ d01: true, d02: false });
    expect(c.sending).toEqual({ d01: 0 });
  });

  it("an item with a change still on its way keeps what it shows when another's answer comes", () => {
    let c = must(tick(two(), "d01"));
    c = must(tick(c, "d02"));
    c = settle(c, "d01", answer(true, true));
    expect(c.shown).toEqual({ d01: true, d02: false });
    c = settle(c, "d02", answer(true, false));
    expect(c.shown).toEqual({ d01: true, d02: false });
  });

  it("a refused or failed tick puts the box back to its last saved state with its line; the other item keeps its own", () => {
    for (const line of [
      "rateLimited",
      "unreached",
      "unanswered",
      "signedOut",
      "notFound",
      "invalid",
      "failed",
    ] as const) {
      let c = must(tick(two(), "d01"));
      c = must(tick(c, "d02"));
      c = settle(c, "d01", line);
      expect(c.shown).toEqual({ d01: false, d02: false });
      expect(c.lines).toEqual({ d01: line });
      expect(c.stopped).toBe(false);
    }
  });

  it("the line goes at the item's next change, saved or not, and only that item's", () => {
    let c = settle(must(tick(two(), "d01")), "d01", "failed");
    c = settle(must(tick(c, "d02")), "d02", "unreached");
    expect(c.lines).toEqual({ d01: "failed", d02: "unreached" });
    c = must(tick(c, "d01"));
    expect(c.lines).toEqual({ d02: "unreached" });
  });

  it("a failure of an earlier change while a later one of the same item is on its way changes nothing shown", () => {
    let c = must(tick(two(), "d01"));
    c = must(tick(c, "d01"));
    c = settle(c, "d01", "unanswered");
    expect(c.shown.d01).toBe(false);
    expect(c.lines).toEqual({});
    c = settle(c, "d01", answer(false, true));
    expect(c.shown).toEqual({ d01: false, d02: true });
  });

  it("other_user stops the page: every box back to its saved state, and no tick is sent after", () => {
    let c = must(tick(two(), "d01"));
    c = must(tick(c, "d02"));
    c = settle(c, "d02", "stopped");
    expect(c.stopped).toBe(true);
    expect(c.shown).toEqual({ d01: false, d02: true });
    expect(tick(c, "d01")).toBeNull();
    // An answer that arrives after the stop changes nothing.
    expect(settle(c, "d01", answer(true, true))).toEqual(c);
  });

  it("a key the checklist does not have is never sent", () => {
    expect(tick(two(), "d99")).toBeNull();
    expect(tick(two(), "__proto__")).toBeNull();
  });
});

describe("sendTick: one tick sent to the project route, and what it came to", () => {
  afterEach(() => vi.useRealTimers());
  const TICK = { key: "d02", done: true, user: "AAAAAAAAAAAAAAAA" };
  const reply = (status: number, body: unknown) =>
    vi.fn<typeof fetch>(async () =>
      typeof body === "string" ? new Response(body, { status }) : Response.json(body, { status }),
    );

  it("posts the tick as JSON to the course's route, with the signal that aborts it", async () => {
    const data = [{ key: "d02", done: true, href: null }];
    const fetcher = reply(200, data);
    expect(await sendTick("w01-a", TICK, fetcher)).toEqual({ items: data });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("/api/courses/w01-a/project");
    expect(init).toMatchObject({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(TICK),
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("a refusal is its line from the answer's code, whatever the status; a body that is not JSON is failed", async () => {
    expect(await sendTick("w01-a", TICK, reply(401, { error: "signed_out" }))).toBe("signedOut");
    expect(await sendTick("w01-a", TICK, reply(403, { error: "other_user" }))).toBe("stopped");
    expect(await sendTick("w01-a", TICK, reply(429, { error: "rate_limited", retryAt: "x" }))).toBe(
      "rateLimited",
    );
    expect(await sendTick("w01-a", TICK, reply(404, { error: "not_found" }))).toBe("notFound");
    expect(await sendTick("w01-a", TICK, reply(400, { error: "invalid" }))).toBe("invalid");
    expect(await sendTick("w01-a", TICK, reply(500, { error: "failed" }))).toBe("failed");
    expect(await sendTick("w01-a", TICK, reply(413, { error: "too_large" }))).toBe("failed");
    expect(await sendTick("w01-a", TICK, reply(502, "<html>Bad gateway</html>"))).toBe("failed");
    expect(await sendTick("w01-a", TICK, reply(200, { not: "a list" }))).toBe("failed");
    expect(await sendTick("w01-a", TICK, reply(500, { ok: true, data: [] }))).toBe("failed");
  });

  it("a request that could not go is unreached", async () => {
    const offline = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await sendTick("w01-a", TICK, offline)).toBe("unreached");
  });

  it("no answer in 8 seconds: the request is aborted and the tick is unanswered", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const held = vi.fn(
      (_url: Parameters<typeof fetch>[0], init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          signal = init?.signal ?? undefined;
          signal?.addEventListener("abort", () => reject(signal?.reason));
        }),
    );
    const sent = sendTick("w01-a", TICK, held);
    await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS - 1);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    expect(await sent).toBe("unanswered");
  });

  it("an answer whose body is held past the 8 seconds is unanswered too, and the timer ends with the answer", async () => {
    vi.useFakeTimers();
    const slowBody = vi.fn(async (_url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const body = new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
        },
      });
      return new Response(body, { status: 200 });
    });
    const sent = sendTick("w01-a", TICK, slowBody);
    await vi.advanceTimersByTimeAsync(SAVE_WAIT_MS);
    expect(await sent).toBe("unanswered");
    await sendTick("w01-a", TICK, reply(200, []));
    expect(vi.getTimerCount()).toBe(0);
  });
});
