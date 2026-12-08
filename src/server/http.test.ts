import { describe, expect, it } from "vitest";
import type { GuardError } from "./guard";
import { json, readJson, refusal } from "./http";

// Plan item A1: how the route handlers answer, and how a JSON body is read.
const post = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Request("https://app.example.test/api/x", {
    method: "POST",
    body,
    headers: { "content-type": "application/json", ...headers },
  });
/** A body sent in pieces, with no declared length. */
const streamed = (pieces: string[], headers: Record<string, string> = {}) => {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent < pieces.length) controller.enqueue(new TextEncoder().encode(pieces[sent++]));
      else controller.close();
    },
  });
  const init = { method: "POST", body, duplex: "half", headers } as RequestInit;
  return { request: new Request("https://app.example.test/api/x", init), sent: () => sent };
};
const JSON_TYPE = { "content-type": "application/json" };

describe("json and refusal", () => {
  it("every answer is JSON, never cached, and carries no CORS header", async () => {
    const response = json(200, { version: 3 });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: 3 });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toMatch(/^application\/json/);
    expect(
      [...response.headers.keys()].filter((name) => name.startsWith("access-control")),
    ).toEqual([]);
  });

  it("each code has its status, and the body is the code alone", async () => {
    const statuses: Record<GuardError, number> = {
      forbidden_origin: 403,
      signed_out: 401,
      invalid: 400,
      rate_limited: 429,
      not_found: 404,
      failed: 500,
      other_user: 403,
      no_fetch_metadata: 403,
    };
    for (const [error, status] of Object.entries(statuses) as [GuardError, number][]) {
      const response = refusal({ error });
      expect(response.status, error).toBe(status);
      expect(await response.json()).toEqual({ error });
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  it("the instant to try again goes with rate_limited and with nothing else", async () => {
    const retryAt = "2026-11-22T10:01:00.000Z";
    expect(await refusal({ error: "rate_limited", retryAt }).json()).toEqual({
      error: "rate_limited",
      retryAt,
    });
    expect(await refusal({ error: "not_found", retryAt }).json()).toEqual({ error: "not_found" });
    expect(await refusal({ error: "signed_out", retryAt }, { hide: true }).json()).toEqual({
      error: "not_found",
    });
  });

  it("a route that hides what exists answers four reasons with one 404, byte for byte", async () => {
    const snapshot = async (response: Response) =>
      JSON.stringify([
        response.status,
        [...response.headers.entries()].sort(),
        await response.text(),
      ]);
    const same = await snapshot(refusal({ error: "not_found" }, { hide: true }));
    for (const error of ["forbidden_origin", "signed_out", "invalid"] as const) {
      expect(await snapshot(refusal({ error }, { hide: true })), error).toBe(same);
    }
    expect(same).toContain("404");
    // The limit, a fault and an unsupported browser stay what they are.
    expect(refusal({ error: "rate_limited" }, { hide: true }).status).toBe(429);
    expect(refusal({ error: "failed" }, { hide: true }).status).toBe(500);
    const old = refusal({ error: "no_fetch_metadata" }, { hide: true });
    expect([old.status, await old.json()]).toEqual([403, { error: "no_fetch_metadata" }]);
  });
});

describe("readJson", () => {
  it("reads a JSON object, with or without a charset", async () => {
    expect(await readJson(post('{"code":"x","baseVersion":1}'), 100)).toEqual({
      ok: true,
      value: { code: "x", baseVersion: 1 },
    });
    for (const type of [
      "application/json; charset=utf-8",
      "APPLICATION/JSON",
      "application/json;x=1",
    ]) {
      expect((await readJson(post("{}", { "content-type": type }), 100)).ok, type).toBe(true);
    }
  });

  it("refuses anything that does not say it is JSON, without reading it", async () => {
    const types = [
      "text/plain",
      "application/x-www-form-urlencoded",
      "application/jsonp",
      "application/json5",
      "multipart/form-data",
      "text/json",
      "",
    ];
    for (const type of types) {
      const { request } = streamed(['{"code":"x"}'], { "content-type": type });
      expect(await readJson(request, 100), type).toEqual({
        ok: false,
        status: 415,
        error: "invalid",
      });
      expect(request.bodyUsed, type).toBe(false);
    }
    const none = new Request("https://app.example.test/api/x", { method: "POST" });
    expect(await readJson(none, 100)).toEqual({ ok: false, status: 415, error: "invalid" });
  });

  it("refuses a body over the limit by its declared length, before reading or parsing it", async () => {
    const tooLarge = { ok: false, status: 413, error: "too_large" };
    for (const length of ["101", "999999999999", "abc", "-", "1e9"]) {
      const { request } = streamed(["{}"], { ...JSON_TYPE, "content-length": length });
      expect(await readJson(request, 100), length).toEqual(tooLarge);
      expect(request.bodyUsed, length).toBe(false);
    }
    expect((await readJson(post(JSON.stringify({ code: "x".repeat(89) })), 100)).ok).toBe(true);
    expect(await readJson(post(JSON.stringify({ code: "x".repeat(90) })), 100)).toEqual(tooLarge);
  });

  it("counts what really arrives: a body with no declared length, or a false one, stops at the limit", async () => {
    const tooLarge = { ok: false, status: 413, error: "too_large" };
    const pieces = ['{"code":"', ...Array.from({ length: 50 }, () => "x".repeat(10)), '"}'];
    for (const headers of [JSON_TYPE, { ...JSON_TYPE, "content-length": "5" }]) {
      const { request, sent } = streamed(pieces, headers);
      expect(await readJson(request, 100)).toEqual(tooLarge);
      // Stopped as soon as the count passed the limit: the rest was never pulled.
      expect(sent()).toBeLessThan(15);
    }
    // Bytes, not characters: 40 two-byte letters are 80 bytes.
    const cyrillic = JSON.stringify({ c: "я".repeat(40) });
    expect((await readJson(post(cyrillic), 100)).ok).toBe(true);
    expect(await readJson(post(JSON.stringify({ c: "я".repeat(50) })), 100)).toEqual(tooLarge);
  });

  it("what is not a JSON object is invalid, and nothing of it is thrown or echoed", async () => {
    const invalid = { ok: false, status: 400, error: "invalid" };
    const bodies: BodyInit[] = [
      "",
      "{",
      "learner-code-marker",
      "null",
      "42",
      '"text"',
      "[1]",
      "{}{}",
      new Uint8Array([0x7b, 0xff, 0x7d]),
    ];
    for (const body of bodies) {
      const answer = await readJson(post(body), 100);
      expect(answer, String(body)).toEqual(invalid);
      expect(JSON.stringify(answer)).not.toContain("learner-code-marker");
    }
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error("connection reset: learner-code-marker"));
      },
    });
    const init = {
      method: "POST",
      body: broken,
      duplex: "half",
      headers: JSON_TYPE,
    } as RequestInit;
    expect(await readJson(new Request("https://app.example.test/api/x", init), 100)).toEqual(
      invalid,
    );
  });
});
